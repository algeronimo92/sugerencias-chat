from fastapi import APIRouter, Depends

from app.modules.conversations.chat_queries import lead_exists
from app.modules.conversations.domain.errors import ChatNotFound, ServiceWindowClosed, ThreadControlledByOtherApp
from app.modules.conversations.service_window import free_text_window, other_app_in_control, window_is_open_for_person
from app.modules.leads.ports.visibility import require_visible_lead


ROUTER_PREFIX = "/api/chats"
ROUTER_TAGS = ["chats"]


def chats_router(*dependencies) -> APIRouter:
    """Router de las rutas ``/api/chats/{chat_id}/...``: un vendedor que solo
    ve sus leads no lee ni escribe en el chat de otro. ``dependencies`` suma
    las del router (el permiso que piden todas sus rutas)."""
    return APIRouter(
        prefix=ROUTER_PREFIX, tags=ROUTER_TAGS, dependencies=[Depends(require_visible_lead), *dependencies],
    )


async def _require_existing_lead(chat_id: str) -> None:
    if not await lead_exists(chat_id):
        raise ChatNotFound()


async def _require_open_service_window(chat_id: str) -> None:
    """Corta el envío libre antes de encolarlo.

    Sin esto el mensaje se encola, se pinta la burbuja y recién falla cuando
    Meta lo rechaza: al vendedor le queda un "no enviado" con un botón de
    reintento que no puede funcionar nunca hasta que el cliente escriba.
    """
    window = await free_text_window(chat_id)
    # Lo manda una persona: en Instagram vale también la ventana de Human Agent.
    if window_is_open_for_person(window):
        return
    if other_app_in_control(window):
        # No es un vencimiento: esperar al cliente no lo arregla, y decirle
        # al vendedor que "venció el plazo" con el contador en verde confunde.
        raise ThreadControlledByOtherApp()
    raise ServiceWindowClosed()
