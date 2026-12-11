"""Casos de uso de la entrada: lo que Meta informa por el webhook.

El procesador del webhook (``app.integrations.meta_webhook.processor``) es el
adaptador: traduce el JSON de Meta y llama a estos comandos. Cada uno guarda
en una transacción y publica un evento; avisar a los paneles, disparar
automatizaciones o completar tareas lo hacen los suscriptores.
"""

from __future__ import annotations

from datetime import datetime, timezone

from app.db.uow import collect, unit_of_work
from app.modules.conversations.application.ports import conversation_ports
from app.modules.conversations.domain.calls import accepted_call_permission
from app.modules.conversations.domain.delivery import blocks_recipient_country
from app.modules.conversations.domain.events import (
    CallPermissionGranted,
    MessageMediaReady,
    MessageStatusChanged,
    ProviderMessageChanged,
    ProviderMessageStored,
    ReactionChanged,
    ThreadControlChanged,
)

# Raíces de Meta que no son mensajes del cliente ni del negocio.
NON_CONVERSATIONAL_TYPES = frozenset({"system"})

# 131060: en coexistencia Meta avisa primero "mensaje no disponible" y, casi
# siempre segundos después, manda el mismo id con el contenido real.
UNAVAILABLE_ERROR_CODE = 131060


def _is_unavailable_notice(message: dict) -> bool:
    if message.get("message_type") != "unsupported":
        return False
    errors = (message.get("provider_payload") or {}).get("errors") or []
    return any(isinstance(error, dict) and error.get("code") == UNAVAILABLE_ERROR_CODE for error in errors)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def receive_provider_message(
    *,
    chat_id: str,
    sender: str,
    wa_message_id: str,
    message_type: str | None,
    message_subtype: str | None,
    provider_payload: dict,
    content: str | None,
    sent_at: datetime | None,
    quoted_wa_message_id: str | None,
    webhook_event_id: str | None,
    payload: dict | None = None,
    human_outbound: bool | None = None,
    channel: str = "whatsapp",
    standby: bool = False,
) -> tuple[dict, bool]:
    """Guarda el mensaje si no existe. Devuelve ``(mensaje, creado)``.

    ``standby``: Meta lo mandó como copia porque la conversación la atiende
    otra aplicación conectada al mismo número (ver ``record_thread_handover``).

    ``wa_message_id`` es único: un reintento de Meta encuentra la fila ya
    guardada y no la duplica ni la modifica. La excepción es el aviso de
    "mensaje no disponible" (131060): cuando llega el contenido con el mismo
    id, reemplaza al aviso y cuenta como creado para quien llama (es la
    primera vez que se conoce el mensaje: su anuncio, su adjunto). No vuelve a
    disparar automatizaciones, que ya corrieron con el aviso. Antes se
    descartaba y el texto quedaba solo en el celular: pasó con el primer
    mensaje de un anuncio en DermicaPro.
    """
    ports = conversation_ports()
    async with unit_of_work():
        stored, created = await ports.messages.insert_provider_message(
            chat_id=chat_id, sender=sender, wa_message_id=wa_message_id,
            message_type=message_type, message_subtype=message_subtype,
            provider_payload=provider_payload, content=content, sent_at=sent_at,
            quoted_wa_message_id=quoted_wa_message_id, webhook_event_id=webhook_event_id,
            payload=payload, channel=channel,
        )
        if not created and message_type != "unsupported" and _is_unavailable_notice(stored):
            filled = await ports.messages.fill_unavailable(
                stored["id"], message_type=message_type, message_subtype=message_subtype,
                provider_payload=provider_payload, content=content,
                quoted_wa_message_id=quoted_wa_message_id, webhook_event_id=webhook_event_id,
                payload=payload,
            )
            if filled is not None:
                collect(ProviderMessageChanged(chat_id=filled["chat_id"], message_id=filled["id"], change="filled"))
                return filled, True
        if created:
            now = _now()
            if sender == "vendedor":
                # Un eco desde el teléfono del vendedor cuenta como que un
                # humano atendió; uno marcado como automático, no.
                if human_outbound is False:
                    await ports.inbox.touch_automated_reply(chat_id, now)
                else:
                    await ports.inbox.touch_human_reply(chat_id, now)
            if sender == "cliente" and sent_at is not None and channel == "whatsapp":
                # Con el número compartido, Meta entrega cada mensaje del
                # cliente solo a quien controla la conversación; a los demás
                # les llega una copia. Por dónde llegó dice de quién es. Un DM
                # de Instagram no dice nada del control del número de WhatsApp.
                await ports.inbox.set_thread_control(chat_id, other_app=standby, at=sent_at)
            await ports.inbox.touch_last_message(chat_id, now)
            collect(ProviderMessageStored(
                chat_id=chat_id, message_id=stored["id"], wa_message_id=wa_message_id,
                inbound=sender == "cliente",
                conversational=message_type not in NON_CONVERSATIONAL_TYPES,
                channel=channel,
                standby=standby,
            ))
            permission = accepted_call_permission(message_subtype, provider_payload) if sender == "cliente" else None
            if permission is not None:
                collect(CallPermissionGranted(
                    chat_id=chat_id, message_id=stored["id"], permanent=bool(permission.get("is_permanent")),
                ))
    return stored, created


async def record_thread_handover(
    chat_id: str, *, other_app: bool, role: str | None, occurred_at: datetime | None,
) -> bool:
    """Meta avisó que el control de la conversación cambió de manos
    (``messaging_handovers``): lo tomó otra aplicación conectada al número, o
    se lo pasaron al CRM. True si se aplicó el evento."""
    if occurred_at is None:
        return False
    async with unit_of_work():
        changed = await conversation_ports().inbox.set_thread_control(
            chat_id, other_app=other_app, at=occurred_at, explicit_handover=True, role=role,
        )
        if changed:
            collect(ThreadControlChanged(chat_id=chat_id, other_app=other_app))
    return changed


async def record_provider_status(
    status: dict,
    *,
    occurred_at: datetime | None,
    webhook_event_id: str | None,
) -> dict | None:
    """Guarda un ``statuses[]`` de Meta y recalcula el estado del mensaje."""
    async with unit_of_work():
        update = await conversation_ports().messages.record_status_event(
            status, occurred_at=occurred_at, webhook_event_id=webhook_event_id,
        )
        if update is not None:
            collect(MessageStatusChanged(
                chat_id=update["chat_id"], message_id=update["id"], meta_status=update["meta_status"],
                country_restricted=update["meta_status"] == "failed" and blocks_recipient_country(status),
            ))
    return update


async def record_provider_reaction(
    *,
    event_wa_id: str | None,
    target_wa_message_id: str,
    chat_id: str | None,
    emoji: str,
    actor: str,
    provider_payload: dict,
    occurred_at: datetime | None,
    webhook_event_id: str | None,
) -> bool:
    """Guarda la reacción como evento y actualiza el badge del mensaje. False
    si ya estaba (reintento de Meta)."""
    messages = conversation_ports().messages
    async with unit_of_work():
        recorded = await messages.record_reaction_event(
            event_wa_id=event_wa_id, target_wa_message_id=target_wa_message_id, chat_id=chat_id,
            emoji=emoji, actor=actor, provider_payload=provider_payload,
            occurred_at=occurred_at, webhook_event_id=webhook_event_id,
        )
        if not recorded or chat_id is None:
            return recorded
        updated = await messages.apply_reaction(
            chat_id, target_wa_message_id, emoji, from_me=actor == "business",
        )
        if updated is not None:
            collect(ReactionChanged(chat_id=chat_id))
    return recorded


async def record_provider_edit(
    chat_id: str, message_id: int, *, content: str | None, edited_at: datetime | None,
) -> bool:
    """Reescribe el texto de un mensaje que se editó en WhatsApp. Lo vigente
    queda en ``content`` y ``edited_at`` habilita el "Editado" de la burbuja."""
    async with unit_of_work():
        changed = await conversation_ports().messages.apply_edit(
            chat_id, message_id, content, edited_at or _now(),
        )
        if changed:
            collect(ProviderMessageChanged(chat_id=chat_id, message_id=message_id, change="edited"))
    return changed


async def record_provider_revoke(chat_id: str, message_id: int, *, deleted_at: datetime | None) -> bool:
    """Marca como eliminado para todos un mensaje borrado en WhatsApp."""
    async with unit_of_work():
        changed = await conversation_ports().messages.apply_revoke(chat_id, message_id, deleted_at or _now())
        if changed:
            collect(ProviderMessageChanged(chat_id=chat_id, message_id=message_id, change="deleted"))
    return changed


async def attach_media(chat_id: str, message_id: int, media_url: str) -> None:
    """El adjunto de un mensaje entrante ya está en el almacenamiento propio."""
    async with unit_of_work():
        await conversation_ports().messages.set_media_url(message_id, media_url)
        collect(MessageMediaReady(chat_id=chat_id, message_id=message_id))


async def set_message_payload(message_id: int, payload: dict | None) -> None:
    async with unit_of_work():
        await conversation_ports().messages.set_payload(message_id, payload)
