"""Procesa un ``messaging[]`` de Instagram ya guardado en el inbox.

Es el par de ``processor._messages_change`` para los DM de Instagram
(docs/analisis/21-plan-canal-instagram.md §3.4 y §3.5). Traduce el JSON de
Meta y llama a los mismos comandos de ``conversations`` con
``channel="instagram"``; el hilo, el último mensaje del lead y los avisos a los
paneles salen de ahí igual que con WhatsApp.

Forma del evento (webhooks/examples, objeto ``instagram``)::

    {"sender": {"id": IGSID}, "recipient": {"id": IG_ID}, "timestamp": ms,
     "message": {"mid": ..., "text": ..., "attachments": [...], "is_echo": true,
                 "is_deleted": true, "reply_to": {"mid": ...}}}
    {"sender": ..., "recipient": ..., "reaction": {"mid", "action", "emoji"}}

Un eco (``is_echo``) es lo que el negocio respondió desde la app de Instagram:
ahí el remitente es la cuenta y el contacto es ``recipient``.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from app.integrations.meta import instagram as instagram_service
from app.integrations.meta_webhook import metrics
from app.integrations.whatsapp.identity import (
    IGSID,
    ContactIdentity,
    lead_id_for_identifier,
    resolve_whatsapp_identity,
)
from app.modules.conversations.ports.inbound import (
    attach_media,
    receive_provider_message,
    record_provider_reaction,
    record_provider_revoke,
    record_provider_status,
)
from app.modules.conversations.ports.message_queries import chat_id_for_wa_message, chat_wa_message_ids
from app.modules.media.ports.media_upload import save_decoded_media

logger = logging.getLogger(__name__)

CHANNEL = "instagram"

# Adjuntos con el mismo contenido que en WhatsApp: se guardan con el nombre de
# WhatsApp para reutilizar sus burbujas. El resto (``share``, ``story_mention``,
# ``ig_reel``…) va con su nombre literal y la burbuja genérica con su enlace.
MEDIA_TYPES = {"image": "image", "video": "video", "audio": "audio", "file": "document"}


class InstagramMediaImportError(RuntimeError):
    """El mensaje quedó guardado pero su adjunto no se pudo bajar."""


def _clean(value: Any) -> str | None:
    return value.strip() or None if isinstance(value, str) else None


# Por debajo de esto un número no puede ser una fecha en milisegundos (sería
# de 1973): viene en segundos.
_SECONDS_BELOW = 10**11


def _timestamp_ms(value: Any) -> datetime | None:
    """``messaging[]`` trae milisegundos; el mismo evento dentro de un
    ``change`` puede venir en segundos (así lo manda el botón de prueba del
    App Dashboard). Leído como milisegundos, el mensaje quedaría en 1970 y al
    fondo del hilo."""
    try:
        number = int(value)
        return datetime.fromtimestamp(number if number < _SECONDS_BELOW else number / 1000, tz=timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


@dataclass(frozen=True)
class Participants:
    account_id: str
    contact_id: str
    # Lo escribió la persona (y no la cuenta del negocio).
    inbound: bool


def participants(account_id: str, event: dict) -> Participants | None:
    sender = _clean((event.get("sender") or {}).get("id")) if isinstance(event.get("sender"), dict) else None
    recipient = _clean((event.get("recipient") or {}).get("id")) if isinstance(event.get("recipient"), dict) else None
    message = event.get("message") if isinstance(event.get("message"), dict) else {}
    # ``is_echo`` es la señal documentada; comparar con la cuenta cubre los
    # eventos que no son mensajes (una reacción del negocio).
    outbound = bool(message.get("is_echo")) or (sender is not None and sender == account_id)
    contact = recipient if outbound else sender
    if not contact or contact == account_id:
        return None
    return Participants(account_id=account_id, contact_id=contact, inbound=not outbound)


@dataclass(frozen=True)
class StoredPart:
    """Una fila de ``wsp_messages``. Un DM con varias fotos trae un solo
    ``mid``: la primera va con él y las demás con ``mid:n``, para que el hilo
    las muestre como álbum y un reintento no las duplique."""

    wa_message_id: str
    message_type: str
    content: str | None
    attachment_url: str | None
    filename: str | None


def message_parts(message: dict) -> list[StoredPart]:
    mid = _clean(message.get("mid"))
    if mid is None:
        return []
    text = _clean(message.get("text"))
    attachments = [item for item in message.get("attachments") or [] if isinstance(item, dict)]
    if message.get("is_unsupported"):
        return [StoredPart(mid, "unsupported", text, None, None)]
    if not attachments:
        return [StoredPart(mid, "text", text, None, None)]
    parts: list[StoredPart] = []
    for index, attachment in enumerate(attachments):
        raw_type = _clean(attachment.get("type")) or "unknown"
        payload = attachment.get("payload") if isinstance(attachment.get("payload"), dict) else {}
        url = _clean(payload.get("url"))
        media_type = MEDIA_TYPES.get(raw_type)
        part_id = mid if index == 0 else f"{mid}:{index}"
        # El texto acompaña a la primera parte, como el caption de WhatsApp.
        caption = text if index == 0 else None
        if media_type is not None:
            parts.append(StoredPart(part_id, media_type, caption, url, _clean(payload.get("title"))))
        else:
            # Publicación, reel o historia compartida: el enlace es el contenido.
            parts.append(StoredPart(part_id, raw_type, caption or url, None, None))
    return parts


async def _identity(people: Participants) -> ContactIdentity:
    name = username = None
    if people.inbound and await lead_id_for_identifier(people.contact_id, kind=IGSID) is None:
        # Solo la primera vez: sin esto el lead nace sin nombre. Si Meta no lo
        # da, el mensaje entra igual.
        profile = await instagram_service.fetch_instagram_profile(people.contact_id)
        name, username = profile.get("name"), profile.get("username")
    return ContactIdentity(
        phone_number_id=people.account_id,
        wa_id=None,
        user_id=None,
        igsid=people.contact_id,
        profile_name=name,
        username=username,
    )


async def _import_media(stored: dict, part: StoredPart) -> None:
    if not part.attachment_url or stored.get("media_url"):
        return
    try:
        content, content_type = await instagram_service.download_attachment(part.attachment_url)
        media_url = await asyncio.to_thread(save_decoded_media, content_type, content, part.filename)
    except Exception as exc:
        metrics.media_download_failures.labels(message_type=part.message_type).inc()
        raise InstagramMediaImportError(
            f"No se pudo bajar el adjunto de Instagram de {part.wa_message_id}: {exc}"
        ) from exc
    await attach_media(stored["chat_id"], stored["id"], media_url)


async def _revoke(chat_id: str, mid: str, occurred_at: datetime | None) -> None:
    target_chat_id = await chat_id_for_wa_message(mid) or chat_id
    targets = [
        message_id for message_id, wa_message_id in await chat_wa_message_ids(target_chat_id)
        if wa_message_id == mid or (wa_message_id or "").startswith(f"{mid}:")
    ]
    if not targets:
        metrics.unmatched_messages.labels(kind="instagram_revoke").inc()
        return
    for message_id in targets:
        await record_provider_revoke(target_chat_id, message_id, deleted_at=occurred_at)


async def _reaction(event: dict, chat_id: str, people: Participants, webhook_event_id: str) -> None:
    reaction = event["reaction"] if isinstance(event.get("reaction"), dict) else {}
    target = _clean(reaction.get("mid"))
    if target is None:
        return
    emoji = _clean(reaction.get("emoji")) if reaction.get("action") != "unreact" else None
    await record_provider_reaction(
        event_wa_id=None,
        target_wa_message_id=target,
        chat_id=await chat_id_for_wa_message(target) or chat_id,
        emoji=emoji or "",
        actor="customer" if people.inbound else "business",
        provider_payload=event,
        occurred_at=_timestamp_ms(event.get("timestamp")),
        webhook_event_id=webhook_event_id,
    )


async def _seen(event: dict, webhook_event_id: str) -> None:
    """``messaging_seen``: la persona vio el mensaje ``read.mid``. Es el único
    estado que Instagram informa (no hay "enviado" ni "entregado" por
    webhook): se guarda como el ``read`` de WhatsApp."""
    mid = _clean(event["read"].get("mid"))
    if mid is None:
        return
    await record_provider_status(
        {"id": mid, "status": "read", "timestamp": event.get("timestamp")},
        occurred_at=_timestamp_ms(event.get("timestamp")),
        webhook_event_id=webhook_event_id,
    )


async def instagram_messaging_change(change: dict, webhook_event_id: str) -> None:
    event = change.get("value") if isinstance(change.get("value"), dict) else {}
    account_id = _clean(str(change.get("entry_id") or ""))
    people = participants(account_id, event) if account_id else None
    if people is None:
        logger.warning("Evento de Instagram sin remitente o destinatario reconocible")
        return
    message = event.get("message") if isinstance(event.get("message"), dict) else None
    if message is None and isinstance(event.get("read"), dict) and people.inbound:
        await _seen(event, webhook_event_id)
        return
    if message is None and not isinstance(event.get("reaction"), dict):
        # ``postback`` y ``referral`` sin mensaje: fuera de la fase 2.
        kind = next((key for key in ("read", "postback", "referral", "optin") if key in event), "other")
        metrics.webhook_ignored_fields.labels(field=f"instagram_{kind}").inc()
        return

    resolved = await resolve_whatsapp_identity(await _identity(people))
    occurred_at = _timestamp_ms(event.get("timestamp"))
    if message is None:
        await _reaction(event, resolved.chat_id, people, webhook_event_id)
        return
    if message.get("is_deleted"):
        mid = _clean(message.get("mid"))
        if mid is not None:
            await _revoke(resolved.chat_id, mid, occurred_at)
        return

    reply_to = message.get("reply_to") if isinstance(message.get("reply_to"), dict) else {}
    for part in message_parts(message):
        if part.message_type not in {"text", *MEDIA_TYPES.values()}:
            metrics.unrendered_messages.labels(message_type=part.message_type, message_subtype="instagram").inc()
        stored, _created = await receive_provider_message(
            chat_id=resolved.chat_id,
            sender="cliente" if people.inbound else "vendedor",
            wa_message_id=part.wa_message_id,
            message_type=part.message_type,
            message_subtype=None,
            provider_payload=event,
            content=part.content,
            sent_at=occurred_at,
            quoted_wa_message_id=_clean(reply_to.get("mid")),
            webhook_event_id=webhook_event_id,
            # Un eco es una respuesta escrita en la app de Instagram.
            human_outbound=True if not people.inbound else None,
            channel=CHANNEL,
        )
        # Fuera de ``created``: en un reintento el adjunto puede seguir pendiente.
        await _import_media(stored, part)
