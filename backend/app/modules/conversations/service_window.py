"""Consulta de la ventana de 24 h de un chat. La regla vive en
``domain/service_window.py``; acá solo se lee el último mensaje del cliente."""

from app.modules.conversations.chat_queries import get_customer_service_window
from app.modules.conversations.domain.service_window import (
    AD_REFERRAL_MISSING,
    SERVICE_WINDOW_CLOSED_DETAIL,
    SERVICE_WINDOW_CLOSED_ERROR,
    SERVICE_WINDOW_ERROR_CODE,
    THREAD_CONTROL_ERROR,
    other_app_in_control,
    window_is_open,
    window_is_open_for_person,
)

__all__ = [
    "AD_REFERRAL_MISSING",
    "SERVICE_WINDOW_CLOSED_DETAIL",
    "SERVICE_WINDOW_CLOSED_ERROR",
    "SERVICE_WINDOW_ERROR_CODE",
    "THREAD_CONTROL_ERROR",
    "free_text_window",
    "other_app_in_control",
    "window_is_open",
    "window_is_open_for_person",
]


async def free_text_window(chat_id: str) -> dict | None:
    """La ventana del chat para decidir un envío libre. Devuelve la ventana y
    no solo sí o no: cuando está cerrada hay que poder decir por qué (venció
    el plazo, o la conversación la atiende otra aplicación)."""
    return await get_customer_service_window(chat_id)
