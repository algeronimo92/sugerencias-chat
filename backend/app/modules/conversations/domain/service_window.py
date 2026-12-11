"""La ventana de atención de 24 h de WhatsApp, en un solo lugar.

Meta solo deja mandar mensajes libres dentro de las 24 h posteriores al último
mensaje del cliente; pasado ese plazo únicamente una plantilla oficial aprobada
puede reabrir la conversación. La consultan tres caminos: las automatizaciones,
los mensajes programados y el envío manual del vendedor desde el chat.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timedelta, timezone

CUSTOMER_SERVICE_WINDOW = timedelta(hours=24)

SERVICE_WINDOW_CLOSED_ERROR = "No se envió WhatsApp porque la ventana de 24 horas está cerrada"
SERVICE_WINDOW_ERROR_CODE = "service_window_closed"

# Lo que ve una persona, con la salida: el error de arriba es el que queda
# registrado en la ejecución y el que el frontend mapea al botón de autorizar.
SERVICE_WINDOW_CLOSED_DETAIL = (
    "No se envió porque la ventana de atención de 24 horas está cerrada. "
    "Espera un nuevo mensaje del cliente o usa una plantilla oficial."
)


# El número está conectado a más de una aplicación y Meta le dio esta
# conversación a otra (Conversation Routing): rechaza el texto libre del CRM
# con el código 131070 aunque las 24 h sigan corriendo. Las plantillas sí salen.
THREAD_CONTROL_ERROR_CODE = "thread_controlled_by_other_app"
THREAD_CONTROL_DETAIL = (
    "No se envió porque esta conversación la está atendiendo otra aplicación "
    "conectada al mismo número de WhatsApp. Usa una plantilla oficial, o espera "
    "a que la conversación vuelva al CRM."
)


# El mismo motivo, como queda registrado en la ejecución de una automatización.
THREAD_CONTROL_ERROR = (
    "No se envió WhatsApp porque la conversación la atiende otra aplicación "
    "conectada al mismo número"
)


def other_app_in_control(window: dict | None) -> bool:
    """Si la conversación la tiene otra aplicación conectada al número."""
    return bool(window and window.get("other_app_in_control"))


def closed_window_detail(window: dict | None) -> str:
    """El motivo, en palabras para una persona, de que no salga texto libre."""
    if other_app_in_control(window):
        return THREAD_CONTROL_DETAIL
    return SERVICE_WINDOW_CLOSED_DETAIL


def window_is_open(window: dict | None) -> bool:
    """Decide sobre una ventana ya consultada (las automatizaciones la reciben
    por inyección y no la buscan ellas mismas)."""
    return bool(window and window["is_open"])


# --- Ventana gratis por anuncio (Free Entry Point) ------------------------
#
# Si el cliente escribió desde un anuncio Click-to-WhatsApp en el celular y el
# negocio responde dentro de las 24 h, Meta abre una ventana de hasta 7 días
# (72 h hasta el 2026-09-28) en la que no cobra marketing, utility,
# authentication ni service. NO extiende la ventana de atención: pasadas las
# 24 h del último mensaje del cliente, Meta sigue rechazando el texto libre
# (131047) y solo acepta plantillas, que en esta ventana salen gratis.
#
# La duración exacta no se calcula acá: Meta la informa en el webhook de
# estado ``sent`` de cada mensaje enviado dentro de esa ventana, en
# ``conversation.expiration_timestamp`` con ``origin.type ==
# "referral_conversion"`` (desde v24.0 el objeto ``conversation`` solo viaja
# en ese caso).
FREE_ENTRY_POINT_ORIGIN = "referral_conversion"
# Plazo para responder a un cliente que llegó por anuncio y abrir la ventana.
AD_REPLY_WINDOW = CUSTOMER_SERVICE_WINDOW


# Proyección en ``payload`` del mensaje del cliente que abrió una conversación
# de anuncio sin traer ``referral``. Desde el 2026-11-25 Meta manda así cerca
# de 1 de cada 9 saludos de anuncios Click-to-WhatsApp: el mensaje llega como
# texto suelto, pero el estado de la respuesta sí dice ``referral_conversion``.
# Se sabe que vino de un anuncio, no de cuál.
AD_REFERRAL_MISSING = "ad_referral_missing"


def ad_message_without_referral(customer_messages: Sequence[tuple[int, bool]]) -> int | None:
    """El mensaje del cliente que abrió la conversación de anuncio, si ninguno
    trajo ``referral``.

    Recibe ``(id, trae_referral)`` de los mensajes del cliente que la
    respuesta contestó, en orden de llegada. El primero es el que mandó el
    botón del anuncio; los demás ("Buen día", la consulta) los escribió
    después. Si alguno trae ``referral``, el anuncio ya está identificado y
    no hay nada que marcar."""
    if not customer_messages or any(has_referral for _id, has_referral in customer_messages):
        return None
    return customer_messages[0][0]


def opens_conversation(message_at: datetime, previous_message_at: datetime | None) -> bool:
    """Si el mensaje abrió la conversación: el chat no tenía ningún mensaje
    en las 24 h anteriores.

    Un clic en un anuncio abre la conversación. Si el chat venía activo, el
    ``referral_conversion`` guardado no es de la primera respuesta (en la
    coexistencia lo contestado desde el celular no dejaba estado) y lo que
    quedaría marcado es un "ok" a mitad de conversación: el relleno del
    2026-11-28 iba a marcar 49 así de 182."""
    return previous_message_at is None or message_at - previous_message_at > CUSTOMER_SERVICE_WINDOW


def free_entry_point_expiry(status: dict) -> datetime | None:
    """Vencimiento de la ventana gratis por anuncio que trae un ``statuses[]``
    de Meta, o None si el mensaje no se mandó dentro de una."""
    conversation = status.get("conversation")
    if not isinstance(conversation, dict):
        return None
    origin = conversation.get("origin")
    if not isinstance(origin, dict) or origin.get("type") != FREE_ENTRY_POINT_ORIGIN:
        return None
    raw = conversation.get("expiration_timestamp")
    try:
        seconds = int(raw)
    except (TypeError, ValueError):
        return None
    if seconds <= 0:
        return None
    return datetime.fromtimestamp(seconds, tz=timezone.utc)


# --- Instagram (plan 21 §4, fase 2) ---------------------------------------
#
# La misma regla de 24 h desde el último mensaje del cliente, con dos
# extensiones a 7 días que Meta documenta para Instagram:
# - Click-to-Direct: si la conversación empezó en un anuncio, cualquier
#   respuesta (también la de una automatización) vale hasta 7 días desde el
#   mensaje del anuncio. Ese mensaje trae ``referral`` dentro de ``message``.
# - Human Agent: una persona (no un bot) puede responder hasta 7 días después
#   del último mensaje del cliente, con la etiqueta ``HUMAN_AGENT``. Pide el
#   permiso Human Agent aprobado en la revisión de la app; sin él Meta rechaza
#   el envío y el mensaje queda fallido con el motivo.
INSTAGRAM_AD_WINDOW = timedelta(days=7)
HUMAN_AGENT_WINDOW = timedelta(days=7)


def instagram_window(
    last_customer_message_at: datetime | None,
    last_ad_message_at: datetime | None,
    now: datetime,
) -> tuple[datetime | None, datetime | None]:
    """``(vence_la_ventana, vence_human_agent)`` de un chat de Instagram."""
    if last_customer_message_at is None:
        return None, None
    expires = last_customer_message_at + CUSTOMER_SERVICE_WINDOW
    if last_ad_message_at is not None:
        expires = max(expires, last_ad_message_at + INSTAGRAM_AD_WINDOW)
    return expires, last_customer_message_at + HUMAN_AGENT_WINDOW


def human_agent_applies(window: dict | None) -> bool:
    """Una persona puede responder aunque la ventana normal esté cerrada:
    solo en Instagram, y solo dentro de los 7 días de Human Agent."""
    return bool(window and not window["is_open"] and window.get("human_agent_open"))


def window_is_open_for_person(window: dict | None) -> bool:
    """La ventana para un envío que hace una persona desde el chat."""
    return window_is_open(window) or human_agent_applies(window)
