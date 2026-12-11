"""Consulta de la ventana de 24 h de un chat. La regla vive en
``domain/service_window.py``; acá solo se lee el último mensaje del cliente."""

from app.modules.conversations.chat_queries import get_customer_service_window
from app.modules.conversations.domain.service_window import (
    AD_REFERRAL_MISSING,
    SERVICE_WINDOW_CLOSED_DETAIL,
    SERVICE_WINDOW_CLOSED_ERROR,
    SERVICE_WINDOW_ERROR_CODE,
    window_is_open,
    window_is_open_for_person,
)

__all__ = [
    "AD_REFERRAL_MISSING",
    "SERVICE_WINDOW_CLOSED_DETAIL",
    "SERVICE_WINDOW_CLOSED_ERROR",
    "SERVICE_WINDOW_ERROR_CODE",
    "service_window_is_open",
    "window_is_open",
]


async def service_window_is_open(chat_id: str) -> bool:
    """La ventana para lo que manda una persona desde el chat: en Instagram
    incluye los 7 días de Human Agent."""
    return window_is_open_for_person(await get_customer_service_window(chat_id))
