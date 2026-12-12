"""Procesa un ``change`` de Meta ya guardado en el inbox.

Orden: resolver el negocio por ``phone_number_id`` (o la WABA, en eventos de
plantillas), abrir su contexto y aplicar un handler por ``field``. Dentro de
``messages`` cada raíz se guarda con su tipo y subtipo literales; lo que la UI
no sabe mostrar todavía se guarda igual y deja una métrica.

Es un adaptador de entrada: traduce el JSON de Meta y llama a los comandos de
``conversations``. Avisar a los paneles, disparar automatizaciones y completar
tareas lo hacen los suscriptores de los eventos que esos comandos publican.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from typing import Any

from app.core.config import settings
from app.integrations.meta import client as meta_service
from app.modules.leads.ports.ad_referral_service import (
    QUALIFYING_MEDIA_TYPES,
    queue_media_qualified_lead,
    record_ad_click,
    rehost_referral_image,
)
from app.modules.appointments.ports.notice_delivery import notice_account_template_changed, record_notice_delivery
from app.modules.conversations.ports.inbound import (
    attach_media,
    receive_provider_message,
    record_provider_edit,
    record_provider_reaction,
    record_provider_revoke,
    record_provider_status,
    record_thread_handover,
    set_message_payload,
)
from app.modules.conversations.ports.message_queries import chat_id_for_wa_message, chat_wa_message_ids
from app.integrations.meta.calls import parse_call, without_sdp
from app.integrations.meta import standby
from app.integrations.meta.wamid import message_key
from app.modules.conversations.ports.calls_inbound import (
    is_known_meta_code,
    receive_call,
    record_call_end,
    record_outbound_end,
    record_outbound_progress,
)
from app.modules.media.ports.media_upload import (save_decoded_media)
from app.integrations.meta.contract import contract, is_known_inbound, message_subtype
from app.integrations.meta_webhook import metrics
from app.integrations.meta_webhook.inbox import INSTAGRAM_FIELD_PREFIX, INSTAGRAM_MESSAGING, InboxEvent, replace_payload
from app.integrations.meta_webhook.instagram import instagram_messaging_change
from app.integrations.meta_webhook.projection import project, quoted_wa_message_id
from app.modules.catalogs.ports.template_service import (replace_official_template_from_meta)
from app.modules.contacts.public import (
    apply_whatsapp_app_contacts,
    apply_whatsapp_history,
    without_history_threads,
)
from app.modules.platform.ports.settings_service import get_effective_many
from app.integrations.whatsapp.identity import (
    WA_ID,
    ContactIdentity,
    InvalidWhatsAppIdentityError,
    add_identity_alias,
    identity_from_echo,
    identity_from_inbound,
    resolve_whatsapp_identity,
)
from app.tenancy.context import TenantContext, tenant_context
from app.tenancy.resolver import (
    resolve_tenant_by_instagram_account_id,
    resolve_tenant_by_phone_number_id,
    resolve_tenant_by_waba_id,
)

logger = logging.getLogger(__name__)

TEMPLATE_FIELDS = frozenset({
    "message_template_status_update",
    "template_category_update",
    "message_template_components_update",
})
ACCOUNT_FIELD = "account_update"
# Eventos de ``account_update`` con los que la WABA deja de estar vinculada a
# esta app. Son los dos que mandó Meta el 20-11-2026 cuando DermicaPro
# desconectó su número desde WhatsApp; el resto (términos firmados, webhook
# reconfigurado, app instalada) no cambia nada acá.
ACCOUNT_DISCONNECTION_EVENTS = frozenset({"PARTNER_REMOVED", "PARTNER_APP_UNINSTALLED"})
# Raíces que cambian un mensaje ya enviado en vez de ser uno nuevo.
MESSAGE_CHANGES = frozenset({"edit", "revoke"})
# Número compartido con otra aplicación (Conversation Routing). ``standby``
# trae copias de las conversaciones que atiende la otra; ``messaging_handovers``
# avisa cuando el control de una conversación cambia de manos.
STANDBY_FIELD = "standby"
HANDOVER_FIELD = "messaging_handovers"
# A quién le llega cada aviso: ``control_passed`` al que recibe el control,
# ``control_taken`` al que lo pierde.
HANDOVER_OTHER_APP = {"control_passed": False, "control_taken": True}


class UnroutableChange(RuntimeError):
    """El número o la WABA del evento no pertenece a ningún negocio activo."""


class MediaImportError(RuntimeError):
    """El mensaje quedó guardado pero su adjunto no se pudo bajar de Meta."""


def _timestamp(value: Any) -> datetime | None:
    try:
        return datetime.fromtimestamp(int(value), tz=timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def _phone_number_id(value: dict) -> str | None:
    metadata = value.get("metadata") if isinstance(value.get("metadata"), dict) else {}
    phone_number_id = metadata.get("phone_number_id")
    return phone_number_id if isinstance(phone_number_id, str) and phone_number_id else None


async def _tenant_for(change: dict) -> TenantContext | None:
    if not settings.multitenancy_enabled:
        return None
    field = change["field"]
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    if field.startswith(INSTAGRAM_FIELD_PREFIX):
        # Instagram rutea todo por la cuenta profesional del negocio.
        account_id = change.get("entry_id")
        context = await resolve_tenant_by_instagram_account_id(str(account_id)) if account_id else None
    elif field in TEMPLATE_FIELDS:
        waba_id = change.get("entry_id")
        context = await resolve_tenant_by_waba_id(str(waba_id)) if waba_id else None
    elif field == ACCOUNT_FIELD:
        # ``entry_id`` acá es el portfolio del negocio, no la WABA.
        waba_id = _account_waba_id(value)
        context = await resolve_tenant_by_waba_id(waba_id) if waba_id else None
    else:
        phone_number_id = _phone_number_id(value)
        if phone_number_id is None and field == HANDOVER_FIELD:
            # Este aviso no trae ``metadata``: el número del negocio viene
            # como destinatario.
            recipient = value.get("recipient") if isinstance(value.get("recipient"), dict) else {}
            phone_number_id = recipient.get("phone_number_id") if isinstance(recipient.get("phone_number_id"), str) else None
        context = await resolve_tenant_by_phone_number_id(phone_number_id) if phone_number_id else None
    if context is None:
        metrics.webhook_unrouted_changes.labels(field=field).inc()
        raise UnroutableChange(f"Evento {field} sin negocio activo para su número o WABA")
    return context


async def _import_media(stored: dict, message: dict) -> None:
    projection = project(message)
    if not projection.media_id or stored.get("media_url"):
        return
    try:
        content, content_type = await meta_service.download_media(projection.media_id)
        media_url = await asyncio.to_thread(
            save_decoded_media, content_type, content, projection.media_filename
        )
    except Exception as exc:
        metrics.media_download_failures.labels(message_type=stored["message_type"] or "").inc()
        raise MediaImportError(
            f"No se pudo bajar el adjunto {projection.media_id} de {stored['wa_message_id']}: {exc}"
        ) from exc
    await attach_media(stored["chat_id"], stored["id"], media_url)


async def _rehost_referral(stored: dict, message: dict) -> None:
    media_url = await rehost_referral_image(message.get("referral"))
    if media_url:
        await set_message_payload(stored["id"], {**(stored.get("payload") or {}), "referral_thumbnail_url": media_url})


async def _record_ad_click(message: dict, chat_id: str) -> None:
    """El ``ctwa_clid`` del anuncio: la atribución del lead (sus eventos para
    Meta salen después: al registrarlo, con la foto o con la cita). Es un
    extra: si falla, el mensaje ya quedó guardado."""
    phone = message.get("from") if isinstance(message.get("from"), str) else None
    try:
        await record_ad_click(
            chat_id, message.get("referral"), phone=phone, occurred_at=_timestamp(message.get("timestamp")),
        )
    except Exception:
        logger.exception("No se pudo registrar el clic de anuncio del mensaje %s", message.get("id"))


async def _record_qualifying_media(message: dict, chat_id: str) -> None:
    """La primera imagen o video del cliente es su ``QualifiedLead`` para Meta
    (leads/attribution/events.py). Un extra, como el clic: si falla, el
    mensaje ya quedó guardado."""
    try:
        await queue_media_qualified_lead(chat_id, occurred_at=_timestamp(message.get("timestamp")))
    except Exception:
        logger.exception("No se pudo encolar el lead calificado del mensaje %s", message.get("id"))


async def _store_message(
    message: dict,
    chat_id: str,
    *,
    sender: str,
    webhook_event_id: str,
    in_standby: bool = False,
    content: str | None = None,
    payload: dict | None = None,
) -> tuple[dict, bool]:
    raw_type = message.get("type")
    message_type = raw_type if isinstance(raw_type, str) else None
    subtype = message_subtype(message)
    # Lo que envió otra aplicación tiene forma de envío (plantillas, botones):
    # lo pintan los mismos renderers que lo que envía el CRM, no los de entrada.
    outbound_copy = in_standby and sender == "vendedor"
    if not outbound_copy and not is_known_inbound(message_type, subtype):
        # Se guarda con su nombre literal: la alerta avisa que falta un
        # renderer, no que se perdió un mensaje.
        metrics.unrendered_messages.labels(
            message_type=message_type or "", message_subtype=subtype or ""
        ).inc()
        logger.warning("Mensaje de Meta con tipo sin renderer: %s/%s", message_type, subtype)
    return await receive_provider_message(
        chat_id=chat_id,
        sender=sender,
        wa_message_id=message["id"],
        message_type=message_type,
        message_subtype=subtype,
        provider_payload=message,
        content=content or project(message).content,
        sent_at=_timestamp(message.get("timestamp")),
        quoted_wa_message_id=quoted_wa_message_id(message),
        webhook_event_id=webhook_event_id,
        payload=payload,
        human_outbound=True if sender == "vendedor" else None,
        standby=in_standby,
    )


async def _reaction(message: dict, chat_id: str | None, *, actor: str, webhook_event_id: str) -> None:
    reaction = message.get("reaction") if isinstance(message.get("reaction"), dict) else {}
    target = reaction.get("message_id")
    if not isinstance(target, str) or not target:
        return
    emoji = reaction.get("emoji") if isinstance(reaction.get("emoji"), str) else ""
    target_chat_id = await chat_id_for_wa_message(target) or chat_id
    await record_provider_reaction(
        event_wa_id=message.get("id"),
        target_wa_message_id=target,
        chat_id=target_chat_id,
        emoji=emoji,
        actor=actor,
        provider_payload=message,
        occurred_at=_timestamp(message.get("timestamp")),
        webhook_event_id=webhook_event_id,
    )
    if target_chat_id is None:
        metrics.unmatched_messages.labels(kind="reaction").inc()


async def _original_message_id(chat_id: str, original_wa_message_id: str) -> int | None:
    """El mensaje del chat que nombra ``original_wa_message_id``.

    Si lo mandó el CRM, el eco del celular lo nombra con otro ``wamid`` (con el
    BSUID del contacto en vez de su número) que no coincide literal con el
    guardado; ahí se reconoce por la clave del mensaje.
    """
    rows = await chat_wa_message_ids(chat_id)
    for message_id, wa_message_id in rows:
        if wa_message_id == original_wa_message_id:
            return message_id
    key = message_key(original_wa_message_id)
    if key is None:
        return None
    matches = [message_id for message_id, wa_message_id in rows if message_key(wa_message_id) == key]
    return matches[0] if len(matches) == 1 else None


async def _edit_or_revoke(message: dict, chat_id: str) -> None:
    """Edición o borrado hecho en WhatsApp: cambia el mensaje original en vez
    de sumar uno nuevo al hilo."""
    kind = message["type"]
    change = message.get(kind) if isinstance(message.get(kind), dict) else {}
    original = change.get("original_message_id")
    if not isinstance(original, str) or not original:
        logger.warning("%s de Meta sin original_message_id", kind)
        return
    target_chat_id = await chat_id_for_wa_message(original) or chat_id
    message_id = await _original_message_id(target_chat_id, original)
    if message_id is None:
        # Un mensaje anterior a la integración: no hay nada que cambiar.
        metrics.unmatched_messages.labels(kind=kind).inc()
        logger.info("%s de Meta para un mensaje que el CRM no tiene: %s", kind, original)
        return
    occurred_at = _timestamp(message.get("timestamp"))
    if kind == "edit":
        edited = change.get("message") if isinstance(change.get("message"), dict) else {}
        await record_provider_edit(
            target_chat_id, message_id, content=project(edited).content, edited_at=occurred_at,
        )
    else:
        await record_provider_revoke(target_chat_id, message_id, deleted_at=occurred_at)


async def _learn_changed_number(message: dict, chat_id: str, phone_number_id: str) -> None:
    system = message.get("system") if isinstance(message.get("system"), dict) else {}
    if system.get("type") == "user_changed_number" and isinstance(system.get("new_wa_id"), str):
        await add_identity_alias(chat_id, phone_number_id, WA_ID, system["new_wa_id"])


async def _conversation_message(
    message: dict,
    identity: ContactIdentity,
    *,
    inbound: bool,
    webhook_event_id: str,
    in_standby: bool = False,
    content: str | None = None,
    payload: dict | None = None,
) -> None:
    # El eco de lo que mandó otra aplicación no abre un lead: una campaña
    # suya a contactos que el CRM no conoce llenaría el embudo de leads que
    # nadie pidió. Si el cliente contesta, ese mensaje sí lo crea.
    resolved = await resolve_whatsapp_identity(identity, create=inbound or not in_standby)
    if resolved is None:
        metrics.unmatched_messages.labels(kind="standby_echo").inc()
        return
    if message.get("type") == "reaction":
        await _reaction(
            message, resolved.chat_id, actor="customer" if inbound else "business",
            webhook_event_id=webhook_event_id,
        )
        return
    if message.get("type") in MESSAGE_CHANGES:
        await _edit_or_revoke(message, resolved.chat_id)
        return
    if not isinstance(message.get("id"), str):
        logger.warning("Mensaje de Meta sin id: se descarta la proyección, el evento queda en el inbox")
        return
    stored, created = await _store_message(
        message,
        resolved.chat_id,
        sender="cliente" if inbound else "vendedor",
        webhook_event_id=webhook_event_id,
        in_standby=in_standby,
        content=content,
        payload=payload,
    )
    if created:
        if message.get("type") == "system":
            await _learn_changed_number(message, resolved.chat_id, identity.phone_number_id)
        if message.get("referral"):
            await _rehost_referral(stored, message)
            if inbound:
                await _record_ad_click(message, resolved.chat_id)
        # Después del clic: si la foto llega con el referral, primero existe
        # el clic al que atribuir el QualifiedLead.
        if inbound and message.get("type") in QUALIFYING_MEDIA_TYPES:
            await _record_qualifying_media(message, resolved.chat_id)
    # Fuera del ``if created``: en un reintento el mensaje ya existe pero el
    # adjunto puede seguir pendiente.
    try:
        await _import_media(stored, message)
    except MediaImportError:
        if inbound or not in_standby:
            raise
        # El adjunto lo subió la otra aplicación con su cuenta: Meta puede no
        # dejar bajarlo con la del CRM, y reintentar no cambia eso. El mensaje
        # queda en el hilo sin la imagen.
        logger.info("No se pudo bajar el adjunto del mensaje %s, enviado por otra aplicación", stored["wa_message_id"])


async def _status(status: dict, webhook_event_id: str) -> None:
    value = status.get("status")
    if value not in contract().statuses:
        metrics.unknown_statuses.labels(status=str(value)).inc()
        logger.warning("Estado de Meta sin proyección: %s", value)
    for error in status.get("errors") or []:
        if isinstance(error, dict):
            metrics.outbound_meta_errors.labels(code=str(error.get("code"))).inc()
    occurred_at = _timestamp(status.get("timestamp"))
    update = await record_provider_status(status, occurred_at=occurred_at, webhook_event_id=webhook_event_id)
    try:
        # Un aviso de cita al equipo no está en ningún chat: solo así se sabe
        # si llegó. El del cliente se reconoce por su mensaje del CRM.
        await record_notice_delivery(
            provider_message_id=status.get("id") if isinstance(status.get("id"), str) else None,
            wsp_message_id=update["id"] if update else None,
            status=str(value), at=occurred_at,
        )
    except Exception:
        logger.exception("No se pudo registrar el estado %s en los avisos de cita", value)


async def _is_notice_number(phone_number_id: str) -> bool:
    """Se compara con el número de avisos y no con el del CRM: el del CRM
    puede venir de una variable de entorno vieja, y una diferencia ahí
    dejaría de abrir los chats de verdad."""
    key = "appointment_notice_phone_number_id"
    return (await get_effective_many((key,)))[key] == phone_number_id


async def _messages_change(change: dict, webhook_event_id: str) -> None:
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    phone_number_id = _phone_number_id(value)
    if phone_number_id is None:
        raise UnroutableChange("Evento de mensajes sin metadata.phone_number_id")
    contacts = value.get("contacts") if isinstance(value.get("contacts"), list) else []

    for status in value.get("statuses") or []:
        if isinstance(status, dict):
            await _status(status, webhook_event_id)
    if await _is_notice_number(phone_number_id):
        # El número de avisos de cita: de él solo interesan los estados de
        # entrega de los avisos. Lo que le escriban no abre un chat: el CRM
        # responde siempre desde su propio número.
        ignored = len(value.get("messages") or []) + len(value.get("message_echoes") or [])
        if ignored:
            metrics.webhook_ignored_extra_number_messages.labels(field=change["field"]).inc(ignored)
            logger.info("Se ignoraron %s mensajes del número %s, que no es el del CRM", ignored, phone_number_id)
        return
    for message in value.get("messages") or []:
        if isinstance(message, dict):
            await _conversation_message(
                message,
                identity_from_inbound(phone_number_id, message, contacts),
                inbound=True,
                webhook_event_id=webhook_event_id,
            )
    for echo in value.get("message_echoes") or []:
        if isinstance(echo, dict):
            await _conversation_message(
                echo,
                identity_from_echo(phone_number_id, echo),
                inbound=False,
                webhook_event_id=webhook_event_id,
            )
    for error in value.get("errors") or []:
        logger.warning("Meta informó un error en el webhook: %s", error)


def _standby_echo_identity(phone_number_id: str, message: dict) -> ContactIdentity:
    """Destinatario de un eco en espera: ``to`` es el teléfono tal como lo
    escribió la otra aplicación (puede traer ``+`` o espacios) y ``recipient``
    el identificador por negocio."""
    recipient = message.get("recipient")
    return ContactIdentity(
        phone_number_id=phone_number_id,
        wa_id=standby.digits(message.get("to")),
        user_id=recipient.strip() or None if isinstance(recipient, str) else None,
    )


async def _standby_change(change: dict, webhook_event_id: str) -> None:
    """Copias de una conversación que atiende otra aplicación conectada al
    mismo número: lo que escribe el cliente, lo que ella le manda y los
    acuses de entrega. Se guardan para que el hilo del CRM no quede con
    huecos; contestar con texto libre no se puede hasta recuperar el control.
    """
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    phone_number_id = _phone_number_id(value)
    if phone_number_id is None:
        raise UnroutableChange("Evento standby sin metadata.phone_number_id")
    copies = value.get("standby") if isinstance(value.get("standby"), dict) else {}
    for status in copies.get("statuses") or []:
        if isinstance(status, dict):
            await _status(status, webhook_event_id)
    if await _is_notice_number(phone_number_id):
        ignored = len(copies.get("messages") or []) + len(copies.get("message_echoes") or [])
        if ignored:
            metrics.webhook_ignored_extra_number_messages.labels(field=STANDBY_FIELD).inc(ignored)
        return
    contacts = copies.get("contacts") if isinstance(copies.get("contacts"), list) else []
    for message in copies.get("messages") or []:
        if isinstance(message, dict):
            await _conversation_message(
                message,
                identity_from_inbound(phone_number_id, message, contacts),
                inbound=True,
                webhook_event_id=webhook_event_id,
                in_standby=True,
            )
    for echo in copies.get("message_echoes") or []:
        message = standby.echo_message(echo) if isinstance(echo, dict) else None
        if message is None:
            logger.warning("Eco en espera de Meta sin id o sin cuerpo: se deja en el inbox")
            continue
        try:
            identity = _standby_echo_identity(phone_number_id, message)
        except InvalidWhatsAppIdentityError:
            metrics.unmatched_messages.labels(kind="standby_echo").inc()
            continue
        content, payload = standby.template_projection(echo) if message.get("type") == "template" else (None, None)
        await _conversation_message(
            message, identity, inbound=False, webhook_event_id=webhook_event_id, in_standby=True,
            content=content, payload=payload,
        )


async def _handover_change(change: dict, _webhook_event_id: str) -> None:
    """El control de una conversación cambió de manos entre las aplicaciones
    conectadas al número. Quien no lo tiene no puede mandar texto libre."""
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    kind = value.get("type")
    if kind not in HANDOVER_OTHER_APP:
        metrics.unmatched_messages.labels(kind="handover").inc()
        logger.warning("Aviso de control de Meta sin tratamiento: %s", kind)
        return
    recipient = value.get("recipient") if isinstance(value.get("recipient"), dict) else {}
    sender = value.get("sender") if isinstance(value.get("sender"), dict) else {}
    user_id = sender.get("user_id") if isinstance(sender.get("user_id"), str) else None
    try:
        identity = ContactIdentity(
            phone_number_id=str(recipient.get("phone_number_id") or ""),
            wa_id=standby.digits(sender.get("phone_number")),
            user_id=user_id or None,
        )
    except InvalidWhatsAppIdentityError:
        metrics.unmatched_messages.labels(kind="handover").inc()
        logger.warning("Aviso de control de Meta sin el contacto: %s", kind)
        return
    resolved = await resolve_whatsapp_identity(identity, create=False)
    if resolved is None:
        # Una conversación que el CRM nunca vio: no hay chat que marcar.
        metrics.unmatched_messages.labels(kind="handover").inc()
        return
    detail = value.get(kind) if isinstance(value.get(kind), dict) else {}
    role = detail.get("new_owner_role")
    await record_thread_handover(
        resolved.chat_id,
        other_app=HANDOVER_OTHER_APP[kind],
        role=role if isinstance(role, str) and role else None,
        occurred_at=_timestamp(value.get("timestamp")),
    )


async def _template_change(change: dict, _webhook_event_id: str) -> None:
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    template_id = value.get("message_template_id") or value.get("template_id") or value.get("id")
    if not template_id:
        raise ValueError(f"Evento {change['field']} sin id de plantilla")
    remote = await meta_service.get_whatsapp_template(str(template_id))
    updated = await replace_official_template_from_meta(str(template_id), remote, source="meta_webhook")
    if not updated:
        # Las copias de la WABA propia del número de avisos no están en el
        # CRM: su tarjeta las vuelve a leer de Meta.
        await notice_account_template_changed(str(change.get("entry_id") or ""))


def _account_waba_id(value: dict) -> str | None:
    info = value.get("waba_info") if isinstance(value.get("waba_info"), dict) else {}
    waba_id = info.get("waba_id")
    return str(waba_id) if waba_id else None


def _is_account_disconnection(change: dict) -> bool:
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    return value.get("event") in ACCOUNT_DISCONNECTION_EVENTS


async def _account_change(change: dict, _webhook_event_id: str) -> None:
    """El negocio desvinculó su cuenta de WhatsApp de esta app. Meta deja de
    mandar mensajes en ese instante, así que este aviso es lo último que se
    recibe: si se pierde, el CRM se queda mostrando "conectado"."""
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    waba_id = _account_waba_id(value)
    crm_waba = (await get_effective_many(("meta_waba_id",)))["meta_waba_id"]
    if waba_id != crm_waba:
        # La WABA propia del número de avisos: los chats siguen funcionando.
        logger.warning("Meta desvinculó la WABA %s, que no es la del CRM (%s)", waba_id, value.get("event"))
        return
    if await meta_service.mark_disconnected():
        logger.warning("Meta desvinculó la WABA del CRM %s (%s)", waba_id, value.get("event"))


async def _app_data_change(change: dict, _webhook_event_id: str) -> None:
    """Coexistencia: la agenda (``smb_app_state_sync``) y el historial
    (``history``) de la app WhatsApp Business del celular. Los del número de
    avisos no son del CRM y se ignoran."""
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    phone_number_id = _phone_number_id(value)
    if phone_number_id is None:
        raise UnroutableChange(f"Evento {change['field']} sin metadata.phone_number_id")
    if await _is_notice_number(phone_number_id):
        metrics.webhook_ignored_extra_number_messages.labels(field=change["field"]).inc()
        return
    if change["field"] == "history":
        await apply_whatsapp_history(phone_number_id, value)
    else:
        await apply_whatsapp_app_contacts(phone_number_id, value)


async def _calls_change(change: dict, _webhook_event_id: str, *, received_at: datetime | None = None) -> None:
    """Llamadas de voz: las que hace el cliente al número del negocio y los
    avisos de las que hace el negocio (sonando, contestó, rechazó, terminó)."""
    value = change.get("value") if isinstance(change.get("value"), dict) else {}
    phone_number_id = _phone_number_id(value)
    if phone_number_id is None:
        raise UnroutableChange("Evento de llamadas sin metadata.phone_number_id")
    if await _is_notice_number(phone_number_id):
        metrics.webhook_ignored_extra_number_messages.labels(field=change["field"]).inc(len(value.get("calls") or []))
        return
    contacts = value.get("contacts") if isinstance(value.get("contacts"), list) else []
    for raw in value.get("calls") or []:
        call = parse_call(raw, value.get("errors")) if isinstance(raw, dict) else None
        if call is None:
            continue
        metrics.call_events.labels(event=call.event).inc()
        if not call.user_initiated:
            await _outbound_call_event(call, raw)
            continue
        if call.error_code and not is_known_meta_code(call.error_code):
            metrics.call_unknown_error_codes.labels(code=call.error_code).inc()
        identity = identity_from_inbound(phone_number_id, raw, contacts)
        resolved = await resolve_whatsapp_identity(identity)
        if call.event == "connect":
            if received_at is not None:
                metrics.call_notice_delay_seconds.observe(
                    max(0.0, (datetime.now(timezone.utc) - received_at).total_seconds())
                )
            await receive_call(
                chat_id=resolved.chat_id, wa_call_id=call.wa_call_id, phone_number_id=phone_number_id,
                sdp=call.sdp, occurred_at=call.occurred_at, received_at=received_at, event=raw,
                caller_name=identity.profile_name,
            )
        elif call.event == "terminate":
            await record_call_end(
                chat_id=resolved.chat_id, wa_call_id=call.wa_call_id, phone_number_id=phone_number_id,
                duration_seconds=call.duration_seconds, started_at=call.started_at, ended_at=call.ended_at,
                error_code=call.error_code, occurred_at=call.occurred_at, event=raw,
                caller_name=identity.profile_name,
            )
        else:
            logger.info("Evento de llamada de Meta sin tratamiento: %s", call.event)
    for status in value.get("statuses") or []:
        if isinstance(status, dict) and status.get("type") == "call" and isinstance(status.get("id"), str):
            await record_outbound_progress(
                wa_call_id=status["id"], opaque=_opaque(status), status=str(status.get("status") or ""),
                sdp=None, event=status,
            )


def _opaque(raw: dict) -> str | None:
    value = raw.get("biz_opaque_callback_data")
    return value if isinstance(value, str) and value else None


async def _outbound_call_event(call, raw: dict) -> None:
    if call.event == "connect":
        # La respuesta de audio del cliente a la oferta del navegador.
        await record_outbound_progress(
            wa_call_id=call.wa_call_id, opaque=_opaque(raw), status=None, sdp=call.sdp, event=raw,
        )
    elif call.event == "terminate":
        await record_outbound_end(
            wa_call_id=call.wa_call_id, opaque=_opaque(raw), duration_seconds=call.duration_seconds,
            started_at=call.started_at, ended_at=call.ended_at, error_code=call.error_code, event=raw,
        )


ChangeHandler = Callable[[dict, str], Awaitable[None]]

FIELD_HANDLERS: dict[str, ChangeHandler] = {
    "messages": _messages_change,
    # Coexistencia: lo que el negocio manda desde la app de WhatsApp Business.
    "smb_message_echoes": _messages_change,
    STANDBY_FIELD: _standby_change,
    HANDOVER_FIELD: _handover_change,
    "smb_app_state_sync": _app_data_change,
    "history": _app_data_change,
    **{field: _template_change for field in TEMPLATE_FIELDS},
    "calls": _calls_change,
    ACCOUNT_FIELD: _account_change,
    # DM de Instagram (docs/analisis/21-plan-canal-instagram.md).
    INSTAGRAM_MESSAGING: instagram_messaging_change,
}


async def process_change(event: InboxEvent) -> None:
    change = event.payload
    handler = FIELD_HANDLERS.get(change.get("field"))
    if handler is None:
        metrics.webhook_ignored_fields.labels(field=str(change.get("field"))).inc()
        logger.info("Field de Meta sin handler: %s", change.get("field"))
        return
    if handler is _account_change and not _is_account_disconnection(change):
        # Antes de buscar el negocio: el alta de una cuenta avisa por acá
        # cuando su WABA todavía no pertenece a ninguno.
        metrics.webhook_ignored_fields.labels(field=ACCOUNT_FIELD).inc()
        return
    try:
        context = await _tenant_for(change)
    except UnroutableChange:
        if handler is not _account_change:
            raise
        # Una cuenta que no llegó a quedar conectada a un negocio: no hay a
        # quién avisarle, y reintentar el evento no la va a encontrar.
        logger.info("Meta desvinculó una WABA que no es de ningún negocio activo")
        return
    scope = tenant_context(context) if context is not None else contextlib.nullcontext()
    with scope:
        if handler is _calls_change:
            await _calls_change(change, event.id, received_at=event.received_at)
            # Ya procesada: la oferta SDP no se queda en el inbox.
            await replace_payload(event.id, without_sdp(change))
        elif change.get("field") == "history":
            await _app_data_change(change, event.id)
            # Ya procesado: los chats de pacientes no se quedan en el inbox.
            await replace_payload(event.id, without_history_threads(change))
        else:
            await handler(change, event.id)
