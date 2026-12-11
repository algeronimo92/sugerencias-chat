import asyncio
import base64

"""Adaptador HTTP de la salida: arma el cuerpo de cada tipo de mensaje y lo
encola con ``queue_messages``. Los avisos por WebSocket salen del suscriptor de
``OutboundQueued`` y los rechazos del proveedor los traduce el handler de
``DomainError`` (``OutboundRejected`` es 422)."""

from collections.abc import Awaitable, Callable

from fastapi import Depends, File, Form, HTTPException, UploadFile
from app.modules.auth.public import User
from app.modules.catalogs.schemas import SendTemplateRequest
from app.modules.conversations.schemas import ForwardMessagesRequest, ForwardMessagesResponse, Message, SendInteractiveRequest, StickerRequest, SendLocationRequest, SendContactsRequest, SendMediaRequest, SendMessageRequest
from app.modules.media.ports.media_upload import (max_upload_bytes, save_decoded_media)
from app.integrations.storage.media_storage import (AudioTranscodeError, MediaStorageError, transcode_audio_to_ogg_opus)
from app.modules.media.ports.media_library_service import (get_media_asset)
from app.core.phone_utils import PhoneValidationError, normalize_phone
from app.modules.platform.public import effective_country_code
from app.modules.conversations.message_history import fetch_messages_to_forward, filter_existing_leads, fetch_reply_target
from app.modules.conversations.message_origin import attach_origin, with_user_origin
from app.modules.auth.public import Permission, get_current_user, require_permission
from app.modules.conversations.message_media import mediatype_from_content_type as _mediatype_from_content_type
from app.modules.conversations.application.outbound import (
    discard_failed_message,
    queue_messages,
    retry_failed_message,
)
from app.modules.conversations.domain.errors import MessageNotConfirmed, MessageNotFound
from app.integrations.meta.outbound import (
    contacts_item,
    interactive_item,
    location_item,
    media_item,
    sticker_item,
    text_item,
)
from app.modules.conversations import chat_messaging
from app.modules.conversations.chat_messaging import (
    ChatMessagingError,
    InvalidTemplateInputError,
    LeadNotFoundError,
    TemplateNotFoundError,
    TemplateNotSendableError,
    forward_item,
)
from app.modules.conversations.common import _require_existing_lead, _require_open_service_window, chats_router
from app.modules.leads.ports.visibility import visible_lead_ids


# Leer el chat lo exige bootstrap; escribir en él es otro permiso.
router = chats_router(Depends(require_permission(Permission.CONVERSATIONS_SEND)))


async def _resolve_reply_to(chat_id: str, message_id: int | None) -> dict | None:
    """Mensaje citado listo para la outbox, o None si no se pidió responder.

    Un mensaje propio que todavía está en la outbox existe en nuestra base
    pero aún no tiene id de WhatsApp, y sin ese id la cita no se puede armar.
    Se rechaza con un mensaje concreto en vez de mandarlo sin cita: quien
    respondió esperaba ver el recuadro, y perderlo en silencio cambia el
    sentido de lo que se envía.
    """
    if message_id is None:
        return None
    target = await fetch_reply_target(chat_id, message_id)
    if target is None:
        raise MessageNotFound("El mensaje al que quieres responder no existe en este chat")
    if not target["wa_message_id"]:
        raise MessageNotConfirmed(
            "Ese mensaje todavía no se terminó de enviar a WhatsApp. "
            "Espera a que salga para poder responderlo."
        )
    return target


async def _enqueue_one(chat_id: str, item: dict, user: User, reply_to: dict | None = None) -> dict:
    """Encola un envío del vendedor. Una salida que Meta no acepta (tipo,
    forma o capacidad de la cuenta) se rechaza antes de crear nada."""
    [message] = await queue_messages(chat_id, [{**item, "reply_to": reply_to}], actor_user_id=user.id)
    return with_user_origin(message, user)


@router.post("/{chat_id}/messages", response_model=Message)
async def send_message(
    chat_id: str,
    body: SendMessageRequest,
    user: User = Depends(get_current_user),
):
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="El mensaje no puede estar vacío")
    await _require_existing_lead(chat_id)
    await _require_open_service_window(chat_id)
    reply_to = await _resolve_reply_to(chat_id, body.reply_to_message_id)
    return await _enqueue_one(chat_id, text_item(text), user, reply_to)


@router.post("/{chat_id}/audio", response_model=Message)
async def send_audio(
    chat_id: str,
    body: SendMediaRequest,
    user: User = Depends(get_current_user),
):
    """Guarda y encola una nota de voz sin esperar a Meta."""
    await _require_existing_lead(chat_id)
    await _require_open_service_window(chat_id)
    reply_to = await _resolve_reply_to(chat_id, body.reply_to_message_id)
    content_type = body.content_type
    try:
        raw = base64.b64decode(body.data_base64, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="El audio no es un archivo válido")
    # Meta Cloud API solo reproduce notas de voz en Ogg/Opus: lo grabado en el
    # navegador viene en webm/opus o mp4/aac, así que se convierte acá antes
    # de guardar. Si ffmpeg falla, sigue el original — mejor eso que no
    # mandar nada (aunque probablemente el destinatario nunca vea el doble
    # check, como con el bug que motivó esto).
    if not content_type.split(";", 1)[0].strip().lower().startswith("audio/ogg"):
        try:
            raw = await asyncio.to_thread(transcode_audio_to_ogg_opus, raw)
            content_type = "audio/ogg"
        except (ValueError, AudioTranscodeError):
            pass
    try:
        media_url = await asyncio.to_thread(save_decoded_media, content_type, raw)
    except ValueError as e:
        status = 413 if "grande" in str(e) else 400
        raise HTTPException(status_code=status, detail=str(e))
    except MediaStorageError as e:
        raise HTTPException(status_code=503, detail=str(e))

    return await _enqueue_one(
        chat_id, media_item(media_url, "audio", content_type=content_type), user, reply_to,
    )


async def _enqueue_media(
    chat_id: str,
    user: User,
    *,
    content_type: str,
    read: Callable[[], Awaitable[bytes]],
    filename: str | None,
    caption: str | None,
    reply_to_message_id: int | None,
    album_id: str | None,
) -> dict:
    """Guarda y encola un adjunto sin esperar a Meta. ``read`` trae los bytes
    recién después de validar el chat: no se lee un video de 100 MB para un
    lead que no existe."""
    await _require_existing_lead(chat_id)
    await _require_open_service_window(chat_id)
    mediatype = _mediatype_from_content_type(content_type)
    if mediatype not in ("image", "video", "audio", "document"):
        raise HTTPException(status_code=400, detail="Tipo de archivo no soportado")
    reply_to = await _resolve_reply_to(chat_id, reply_to_message_id)

    try:
        raw = await read()
        media_url = await asyncio.to_thread(save_decoded_media, content_type, raw, filename)
    except ValueError as e:
        status = 413 if "grande" in str(e) else 400
        raise HTTPException(status_code=status, detail=str(e))
    except MediaStorageError as e:
        raise HTTPException(status_code=503, detail=str(e))

    # El caption (epígrafe) va dentro del objeto de Meta y como content del
    # mensaje, para la lista de chats y la búsqueda.
    return await _enqueue_one(
        chat_id,
        media_item(
            media_url,
            mediatype,
            filename=filename,
            caption=(caption or "").strip() or None,
            content_type=content_type,
            album_id=album_id,
        ),
        user,
        reply_to,
    )


@router.post("/{chat_id}/media", response_model=Message)
async def send_media(
    chat_id: str,
    body: SendMediaRequest,
    user: User = Depends(get_current_user),
):
    """Adjunto en base64 dentro del JSON. Lo siguen usando las versiones de la
    app anteriores a ``/media/upload`` (PWA sin actualizar, el color viejo
    durante un deploy)."""
    async def read() -> bytes:
        try:
            return base64.b64decode(body.data_base64, validate=True)
        except Exception:
            raise ValueError("base64 inválido")

    return await _enqueue_media(
        chat_id, user, content_type=body.content_type, read=read, filename=body.filename,
        caption=body.caption, reply_to_message_id=body.reply_to_message_id, album_id=body.album_id,
    )


@router.post("/{chat_id}/media/upload", response_model=Message)
async def upload_media(
    chat_id: str,
    file: UploadFile = File(...),
    caption: str | None = Form(None),
    reply_to_message_id: int | None = Form(None, ge=1),
    album_id: str | None = Form(None, max_length=64),
    user: User = Depends(get_current_user),
):
    """El mismo adjunto como multipart. En base64 dentro del JSON un video de
    25 MB eran ~33 MB de texto en memoria en el navegador y en el servidor,
    sin forma de mostrar el avance (auditoría 11, P4); así viaja en binario,
    Starlette lo vuelca a disco y la app puede mostrar el porcentaje."""
    content_type = file.content_type or "application/octet-stream"
    limit = max_upload_bytes(content_type)

    async def read() -> bytes:
        # Se lee un byte de más para saber si se pasó sin cargar el resto.
        raw = await file.read(limit + 1)
        if len(raw) > limit:
            raise ValueError(f"Archivo demasiado grande: máximo {limit // (1024 * 1024)} MB")
        return raw

    return await _enqueue_media(
        chat_id, user, content_type=content_type, read=read, filename=file.filename,
        caption=caption, reply_to_message_id=reply_to_message_id, album_id=album_id,
    )


@router.post("/{chat_id}/sticker", response_model=Message)
async def send_sticker(
    chat_id: str,
    body: StickerRequest,
    user: User = Depends(get_current_user),
):
    """Manda una imagen de la librería de medios como sticker."""
    await _require_existing_lead(chat_id)
    await _require_open_service_window(chat_id)

    asset = await get_media_asset(body.asset_id)
    if asset is None:
        raise HTTPException(404, "El sticker no existe en la librería")
    if not str(asset.get("content_type") or "").startswith("image/"):
        raise HTTPException(400, "Solo se puede mandar una imagen como sticker")

    return await _enqueue_one(chat_id, sticker_item(asset["media_url"]), user)


TEMPLATE_ERROR_STATUS: dict[type[ChatMessagingError], int] = {
    TemplateNotFoundError: 404,
    LeadNotFoundError: 404,
    TemplateNotSendableError: 409,
    InvalidTemplateInputError: 400,
}


@router.post("/{chat_id}/templates/{template_id}", response_model=list[Message])
async def send_template(
    chat_id: str,
    template_id: int,
    body: SendTemplateRequest,
    user: User = Depends(get_current_user),
):
    try:
        sent = await chat_messaging.send_template(chat_id, template_id, body.text, body.parameters, user.id)
        return [with_user_origin(message, user) for message in sent]
    except ChatMessagingError as exc:
        raise HTTPException(TEMPLATE_ERROR_STATUS[type(exc)], str(exc)) from exc


@router.post("/{chat_id}/location", response_model=Message)
async def send_location(
    chat_id: str,
    body: SendLocationRequest,
    user: User = Depends(get_current_user),
):
    await _require_existing_lead(chat_id)
    await _require_open_service_window(chat_id)
    reply_to = await _resolve_reply_to(chat_id, body.reply_to_message_id)
    return await _enqueue_one(chat_id, location_item(body.latitude, body.longitude), user, reply_to)


@router.post("/{chat_id}/contacts", response_model=Message)
async def send_contacts(
    chat_id: str,
    body: SendContactsRequest,
    user: User = Depends(get_current_user),
):
    """Comparte uno o varios leads como una sola lista de contactos nativa."""
    await _require_existing_lead(chat_id)
    await _require_open_service_window(chat_id)
    reply_to = await _resolve_reply_to(chat_id, body.reply_to_message_id)
    country_code = await effective_country_code()
    contacts = []
    try:
        for item in body.contacts:
            full_name = item.full_name.strip()
            if not full_name:
                raise HTTPException(400, "Cada contacto debe tener un nombre")
            contacts.append({"full_name": full_name, "phone": normalize_phone(item.phone_number, country_code)})
    except PhoneValidationError as exc:
        raise HTTPException(400, str(exc)) from exc
    return await _enqueue_one(chat_id, contacts_item(contacts), user, reply_to)


@router.post("/{chat_id}/interactive", response_model=Message)
async def send_interactive(
    chat_id: str,
    body: SendInteractiveRequest,
    user: User = Depends(get_current_user),
):
    """Envía un objeto ``interactive`` de Meta tal cual (botones, lista,
    productos, catálogo, Flow o pedido de permiso de llamada).

    El subtipo tiene que estar en la allowlist de salida y, si depende de la
    cuenta (catálogo, Flow publicado, llamadas), la cuenta tiene que tenerlo.
    """
    await _require_existing_lead(chat_id)
    await _require_open_service_window(chat_id)
    reply_to = await _resolve_reply_to(chat_id, body.reply_to_message_id)
    return await _enqueue_one(chat_id, interactive_item(body.interactive), user, reply_to)


@router.post("/{chat_id}/messages/forward", response_model=ForwardMessagesResponse)
async def forward_messages(
    chat_id: str,
    body: ForwardMessagesRequest,
    user: User = Depends(get_current_user),
):
    """Reenvía uno o varios mensajes de este chat a otros leads.

    Cada destino recibe los mensajes en el orden en que están en la
    conversación de origen, encolados por la outbox como cualquier otro envío
    (con reintentos y sin bloquear la respuesta).
    """
    # La ventana de 24 h no se comprueba acá: el envío no va a este chat sino a
    # los destinos, que tienen cada uno la suya. Reenviar desde una
    # conversación cerrada a una abierta es válido.
    await _require_existing_lead(chat_id)
    messages = await fetch_messages_to_forward(chat_id, body.message_ids)
    if not messages:
        raise HTTPException(404, "No se encontraron los mensajes a reenviar")

    items = [item for item in (forward_item(message) for message in messages) if item]
    skipped = len(messages) - len(items)
    if not items:
        raise HTTPException(409, "Ninguno de los mensajes seleccionados se puede reenviar")

    # Se validan todos los destinos de una vez: reenviar a un lead borrado no
    # debería tumbar el reenvío a los demás.
    targets = list(dict.fromkeys(body.target_chat_ids))
    # Un destino que el vendedor no puede ver cuenta como inexistente.
    existing = await filter_existing_leads(targets) & await visible_lead_ids(user, targets)
    targets = [target for target in targets if target in existing]
    if not targets:
        raise HTTPException(404, "Ninguno de los chats destino existe")

    for target in targets:
        await queue_messages(target, items, actor_user_id=user.id)

    return ForwardMessagesResponse(
        forwarded_chats=len(targets),
        forwarded_messages=len(items) * len(targets),
        skipped_messages=skipped,
    )


@router.post("/{chat_id}/messages/{message_id}/retry", response_model=Message)
async def retry_message(chat_id: str, message_id: int):
    return await attach_origin(await retry_failed_message(chat_id, message_id))


@router.post("/{chat_id}/messages/{message_id}/discard", response_model=Message)
async def discard_message(chat_id: str, message_id: int):
    return await attach_origin(await discard_failed_message(chat_id, message_id))
