"""Instagram API with Unified Login: conectar la cuenta del negocio y leer de Meta.

Plan y lo confirmado en la documentación de Meta:
docs/analisis/21-plan-canal-instagram.md §2.

La conexión es un Facebook Login for Business con un ``config_id`` propio
(marcado "Instagram Login Compatible"). El ``code`` se cambia igual que el de
WhatsApp y devuelve un token de *system user* del portfolio del negocio, sin
página de Facebook de por medio. Todo va a ``graph.facebook.com``: el host
``graph.instagram.com`` es del otro login (Instagram Login) y no acepta este token.

No pasa por ``client.py``: ese módulo es el de WhatsApp. Registra la
desconexión del número y avisa "WhatsApp necesita reconectarse" cuando Meta
rechaza un token, y traduce códigos de error que solo existen en WhatsApp. Un
rechazo del token de Instagram no dice nada del número.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from time import perf_counter
from typing import Any

import httpx

from app.core.request_metrics import record_external_duration
from app.integrations.whatsapp.channel import ChannelError, SendReceipt
from app.modules.platform.ports.platform_settings import platform_settings_many
from app.modules.platform.ports.settings_service import get_effective_many, update_settings
from app.tenancy.context import get_current_tenant

logger = logging.getLogger(__name__)

# La misma versión que WhatsApp (meta/client.py): una sola app de Meta.
GRAPH_API_VERSION = "v27.0"

TOKEN_KEY = "instagram_access_token"
ACCOUNT_KEY = "instagram_account_id"
USERNAME_KEY = "instagram_username"
CONNECTED_AT_KEY = "instagram_connected_at"
INSTAGRAM_KEYS = (TOKEN_KEY, ACCOUNT_KEY, USERNAME_KEY, CONNECTED_AT_KEY)

# Los campos de mensajería que la cuenta le pide a Meta que mande a esta app
# (webhooks/fields, tabla de Unified Login). Todos piden instagram_manage_messages.
SUBSCRIBED_FIELDS = (
    "messages",
    "messaging_seen",
    "messaging_postbacks",
    "messaging_referral",
    "message_reactions",
)

# Límite de Meta para audio, video y archivos (imágenes: 8 MB). Lo que lo
# supere no es un adjunto de Instagram: no se baja.
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024


class InstagramApiError(ChannelError):
    """Rechazo de la Graph API a un pedido de Instagram. ``error`` es el
    objeto ``error`` que devolvió Meta, si vino."""

    def __init__(self, message: str, *, error: dict | None = None, status_code: int | None = None):
        super().__init__(message, status_code=status_code)
        self.error = error or {}


def _graph_url(path: str) -> str:
    return f"https://graph.facebook.com/{GRAPH_API_VERSION}/{path}"


_http_client: httpx.AsyncClient | None = None


def _client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(limits=httpx.Limits(max_connections=20, max_keepalive_connections=5))
    return _http_client


async def close_instagram_client() -> None:
    global _http_client
    if _http_client is not None:
        await _http_client.aclose()
        _http_client = None


def _raise_error(response: httpx.Response) -> None:
    try:
        body = response.json()
    except ValueError:
        body = {}
    error = body.get("error") if isinstance(body, dict) else None
    error = error if isinstance(error, dict) else {}
    message = error.get("message") or response.text
    raise InstagramApiError(
        f"Meta respondió {response.status_code} a Instagram: {message} (código {error.get('code')})",
        error=error, status_code=response.status_code,
    )


async def _exchange_code(code: str) -> str:
    """El ``code`` de ``FB.login()`` por el token, con el App ID y el App
    Secret de la app de Meta: el mismo intercambio que el de WhatsApp
    (unified-login/authentication)."""
    values = await platform_settings_many(("meta_app_id", "meta_app_secret"))
    app_id, app_secret = values["meta_app_id"], values["meta_app_secret"]
    if not (app_id and app_secret):
        raise InstagramApiError("Faltan el App ID y el App Secret de Meta en la configuración de la plataforma")
    started_at = perf_counter()
    try:
        response = await _client().get(
            _graph_url("oauth/access_token"),
            params={"client_id": app_id, "client_secret": app_secret, "code": code},
            timeout=30.0,
        )
    finally:
        record_external_duration("meta_graph", (perf_counter() - started_at) * 1000)
    if response.is_error:
        _raise_error(response)
    token = response.json().get("access_token")
    if not token:
        raise InstagramApiError("Meta no devolvió un token para el código recibido")
    return token


async def _graph(
    method: str, path: str, token: str, *, params: dict | None = None, data: dict | None = None,
) -> Any:
    started_at = perf_counter()
    try:
        response = await _client().request(
            method, _graph_url(path), params=params, data=data,
            headers={"Authorization": f"Bearer {token}"}, timeout=20.0,
        )
    finally:
        record_external_duration("meta_graph", (perf_counter() - started_at) * 1000)
    if response.is_error:
        _raise_error(response)
    return response.json()


async def _assigned_account(token: str) -> dict[str, str]:
    """La cuenta de Instagram que el negocio eligió al conectar. ``/me`` con
    este token es el *system user*, no la cuenta."""
    body = await _graph("GET", "me/assigned_instagram_accounts", token, params={"fields": "id,username"})
    accounts = [
        item for item in (body or {}).get("data") or []
        if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"]
    ]
    if not accounts:
        raise InstagramApiError(
            "Meta no devolvió ninguna cuenta de Instagram. Vuelve a conectar y elige la cuenta "
            "profesional del negocio."
        )
    if len(accounts) > 1:
        # Un CRM atiende una sola cuenta: elegir una al azar mezclaría DM de
        # dos marcas en la misma bandeja.
        raise InstagramApiError(
            f"Se eligieron {len(accounts)} cuentas de Instagram. Vuelve a conectar y elige solo una."
        )
    account = accounts[0]
    return {"id": account["id"], "username": str(account.get("username") or "")}


async def complete_instagram_signup(code: str) -> dict[str, str]:
    """Cierra "Conectar Instagram": cambia el ``code`` por el token, averigua la
    cuenta, la suscribe a los webhooks de mensajes y guarda todo en el negocio.

    El orden importa: si Meta no deja suscribir la cuenta, el CRM no guarda
    una conexión por la que nunca entraría un mensaje."""
    token = await _exchange_code(code)
    account = await _assigned_account(token)
    # Sin esto Meta no manda los DM de la cuenta a esta app
    # (webhooks/setup, "Enable subscriptions").
    await _graph(
        "POST", f"{account['id']}/subscribed_apps", token,
        data={"subscribed_fields": ",".join(SUBSCRIBED_FIELDS)},
    )
    context = get_current_tenant()
    if context is not None:
        # Import local, como en client.complete_embedded_signup: provisioning
        # arrastra módulos que cargan este de vuelta.
        from app.tenancy.provisioning import sync_instagram_connection

        previous = (await get_effective_many((ACCOUNT_KEY,)))[ACCOUNT_KEY].strip()
        await sync_instagram_connection(
            context.organization_id, instagram_account_id=account["id"], username=account["username"] or None,
        )
        if previous and previous != account["id"]:
            # La cuenta anterior seguiría abriendo chats en este negocio.
            from app.tenancy.provisioning import disable_instagram_connection

            await disable_instagram_connection(context.organization_id, instagram_account_id=previous)
    await update_settings({
        TOKEN_KEY: token,
        ACCOUNT_KEY: account["id"],
        USERNAME_KEY: account["username"],
        CONNECTED_AT_KEY: datetime.now(timezone.utc).isoformat(),
    })
    return account


async def disconnect_instagram() -> None:
    """Deja de recibir los DM en el CRM y olvida el token. No le pide nada a
    Meta: el negocio quita la app desde Instagram o su portfolio si quiere."""
    account_id = (await get_effective_many((ACCOUNT_KEY,)))[ACCOUNT_KEY].strip()
    context = get_current_tenant()
    if context is not None and account_id:
        from app.tenancy.provisioning import disable_instagram_connection

        await disable_instagram_connection(context.organization_id, instagram_account_id=account_id)
    await update_settings({key: "" for key in INSTAGRAM_KEYS})


async def instagram_status() -> dict[str, Any]:
    values = await get_effective_many(INSTAGRAM_KEYS)
    connected = bool(values[TOKEN_KEY] and values[ACCOUNT_KEY])
    connected_at = None
    if connected and values[CONNECTED_AT_KEY]:
        try:
            connected_at = datetime.fromisoformat(values[CONNECTED_AT_KEY])
        except ValueError:
            connected_at = None
    return {
        "connected": connected,
        "account_id": values[ACCOUNT_KEY] or None if connected else None,
        "username": values[USERNAME_KEY] or None if connected else None,
        "connected_at": connected_at,
    }


async def fetch_instagram_profile(igsid: str) -> dict[str, str | None]:
    """Nombre y usuario de quien escribió, o vacío si Meta no los da.

    Con Unified Login la documentación no confirma host ni token para este
    pedido (plan §2): se intenta en ``graph.facebook.com`` y cualquier fallo
    deja al lead sin nombre en vez de perder su mensaje."""
    token = (await get_effective_many((TOKEN_KEY,)))[TOKEN_KEY]
    if not token:
        return {}
    try:
        body = await _graph("GET", igsid, token, params={"fields": "name,username"})
    except (InstagramApiError, httpx.HTTPError, ValueError) as exc:
        logger.info("Meta no devolvió el perfil de Instagram %s: %s", igsid, exc)
        return {}
    if not isinstance(body, dict):
        return {}
    return {
        "name": body.get("name") if isinstance(body.get("name"), str) else None,
        "username": body.get("username") if isinstance(body.get("username"), str) else None,
    }


async def download_attachment(url: str) -> tuple[bytes, str]:
    """Baja un adjunto de la URL de CDN que trae el webhook. La URL caduca: se
    baja al procesar el evento y queda en el almacenamiento propio."""
    if not url.lower().startswith("https://"):
        raise InstagramApiError("El adjunto de Instagram no trae una URL https")
    started_at = perf_counter()
    try:
        async with _client().stream("GET", url, timeout=60.0, follow_redirects=True) as response:
            if response.is_error:
                raise InstagramApiError(f"Meta respondió {response.status_code} al bajar un adjunto de Instagram")
            chunks: list[bytes] = []
            size = 0
            async for chunk in response.aiter_bytes():
                size += len(chunk)
                if size > MAX_ATTACHMENT_BYTES:
                    raise InstagramApiError("El adjunto de Instagram supera los 25 MB")
                chunks.append(chunk)
            content_type = response.headers.get("content-type", "application/octet-stream").split(";")[0].strip()
    finally:
        record_external_duration("meta_graph", (perf_counter() - started_at) * 1000)
    return b"".join(chunks), content_type or "application/octet-stream"


# --- Envío (fase 2, plan 21 §4) -------------------------------------------
#
# RIESGO A VERIFICAR EN LA PRIMERA PRUEBA REAL. La documentación de Meta no
# muestra un envío con el token de Unified Login (plan §2). Lo que sí está
# documentado es ``POST /{IG_ID}/messages`` con ``recipient.id`` = IGSID, tanto
# para el login de Facebook (con página) como para el de Instagram; con este
# token se usa el mismo cuerpo en ``graph.facebook.com``. Si Meta lo rechaza,
# el cambio queda acá: nadie más arma la petición.

# Meta corta el texto de un DM en 1000 bytes UTF-8 (messaging-api, "Text").
MAX_TEXT_BYTES = 1000

# Etiqueta que extiende a 7 días la respuesta de una persona (no de un bot).
# Para Instagram la documentación solo la nombra; el formato es el de Messenger.
HUMAN_AGENT_TAG = "HUMAN_AGENT"

# Códigos de la Graph API que valen como "reintentá más tarde": límites de
# velocidad (4, 17, 32, 613) y errores temporales del servicio (1, 2). Meta
# los responde con HTTP 400, que sin esto sería un rechazo definitivo.
_RATE_LIMIT_CODES = frozenset({4, 17, 32, 613})
_TEMPORARY_CODES = frozenset({1, 2})

# (código, subcódigo) → lo que lee el vendedor en el mensaje no enviado.
_SEND_ERROR_MESSAGES: dict[tuple[int, int | None], str] = {
    (10, 2534022): (
        "Instagram no dejó enviarlo: pasó la ventana para responder. Espera a que el cliente "
        "vuelva a escribir."
    ),
    (551, None): "Esta persona no está disponible en Instagram en este momento.",
    (200, 1545041): "Esta persona no está disponible en Instagram en este momento.",
    (100, 2534014): "Instagram no encontró a esta persona: puede haber borrado su cuenta.",
    (10, 2534037): "Otra app maneja esta conversación de Instagram y no deja responder desde el CRM.",
    (190, None): "La conexión con Instagram venció. Vuelve a conectarla en Integraciones.",
}


class InstagramSendError(InstagramApiError):
    """Rechazo de un envío, con el texto para el vendedor ya resuelto."""


class InstagramNotConnectedError(InstagramApiError):
    def __init__(self) -> None:
        super().__init__("Instagram no está conectado en este negocio")
        self.user_message = "Instagram no está conectado. Conéctalo en Integraciones para responder por ahí."


class InstagramUnsupportedMessageError(InstagramApiError):
    """Un cuerpo que este canal todavía no sabe mandar (adjuntos, plantillas…)."""

    def __init__(self, message_type: str) -> None:
        super().__init__(f"Instagram no admite enviar mensajes de tipo {message_type} desde el CRM")
        self.user_message = (
            "Por Instagram el CRM solo responde texto por ahora. Los adjuntos mándalos desde la app de Instagram."
        )


def _send_error(response: httpx.Response) -> InstagramSendError:
    try:
        body = response.json()
    except ValueError:
        body = {}
    error = body.get("error") if isinstance(body, dict) else None
    error = error if isinstance(error, dict) else {}
    code = error.get("code") if isinstance(error.get("code"), int) else None
    subcode = error.get("error_subcode") if isinstance(error.get("error_subcode"), int) else None
    status = response.status_code
    if code in _RATE_LIMIT_CODES:
        status = 429
    elif code in _TEMPORARY_CODES and status < 500:
        status = 503
    exc = InstagramSendError(
        f"Meta respondió {response.status_code} al enviar por Instagram: "
        f"{error.get('message') or response.text} (código {code}, subcódigo {subcode})",
        error=error, status_code=status,
    )
    if code is not None:
        exc.user_message = _SEND_ERROR_MESSAGES.get((code, subcode)) or _SEND_ERROR_MESSAGES.get((code, None))
    return exc


def instagram_message(message: dict) -> dict:
    """El ``message`` de Instagram para un cuerpo del outbox (formato de
    WhatsApp). Solo texto: un adjunto pide una URL pública que Meta pueda
    bajar, y el almacenamiento propio es privado (plan §4, pendiente)."""
    kind = message.get("type")
    if kind != "text":
        raise InstagramUnsupportedMessageError(str(kind))
    body = (message.get("text") or {}).get("body")
    if not isinstance(body, str) or not body.strip():
        raise InstagramUnsupportedMessageError("text vacío")
    if len(body.encode("utf-8")) > MAX_TEXT_BYTES:
        exc = InstagramUnsupportedMessageError("text largo")
        exc.user_message = "Instagram acepta hasta 1000 caracteres por mensaje: divídelo en dos."
        raise exc
    return {"text": body}


class InstagramMessageSender:
    """Manda un DM a un lead que escribió por Instagram. El destino es su
    IGSID; el remitente, la cuenta conectada del negocio."""

    async def send(self, chat_id: str, message: dict, *, human_agent: bool = False) -> SendReceipt:
        # Import local: identity arrastra la base y este módulo se carga en la
        # composición del webhook.
        from app.integrations.whatsapp.identity import resolve_whatsapp_destination

        values = await get_effective_many((TOKEN_KEY, ACCOUNT_KEY))
        token, account_id = values[TOKEN_KEY], values[ACCOUNT_KEY].strip()
        if not (token and account_id):
            raise InstagramNotConnectedError()
        destination = await resolve_whatsapp_destination(chat_id)
        if not destination.igsid:
            raise InstagramSendError("El lead no tiene un IGSID: nunca escribió por Instagram")
        body: dict[str, Any] = {"recipient": {"id": destination.igsid}, "message": instagram_message(message)}
        if human_agent:
            body["messaging_type"] = "MESSAGE_TAG"
            body["tag"] = HUMAN_AGENT_TAG
        started_at = perf_counter()
        try:
            response = await _client().post(
                _graph_url(f"{account_id}/messages"), json=body,
                headers={"Authorization": f"Bearer {token}"}, timeout=20.0,
            )
        finally:
            record_external_duration("meta_graph", (perf_counter() - started_at) * 1000)
        if response.is_error:
            raise _send_error(response)
        try:
            data = response.json()
        except ValueError:
            data = {}
        message_id = data.get("message_id") if isinstance(data, dict) else None
        return SendReceipt(provider_message_id=message_id if isinstance(message_id, str) else None, sent_body=body)


instagram_sender = InstagramMessageSender()
