"""Reacciones de ``appointments`` a sus propios eventos, después del commit."""

from __future__ import annotations

import logging

from app.core.events import Phase, subscribe
from app.modules.appointments.application.notice import record_notice_delivery, send_client_notice, send_staff_notice
from app.modules.appointments.domain.events import AppointmentCreated, NoticeTemplatesChanged
from app.modules.conversations.public import MessageFailed
from app.realtime.ws_manager import manager

logger = logging.getLogger(__name__)


@subscribe(AppointmentCreated, phase=Phase.AFTER_COMMIT)
async def notify_the_client(event: AppointmentCreated) -> None:
    """La cita ya está guardada: un aviso que falla no la deshace."""
    try:
        outcome = await send_client_notice(event.appointment_id)
    except Exception:
        logger.exception("No se pudo avisar al cliente de la cita %s", event.appointment_id)
        return
    logger.info("Aviso al cliente de la cita %s: %s", event.appointment_id, outcome)


@subscribe(AppointmentCreated, phase=Phase.AFTER_COMMIT)
async def notify_the_team(event: AppointmentCreated) -> None:
    try:
        outcome = await send_staff_notice(event.appointment_id)
    except Exception:
        logger.exception("No se pudo avisar al equipo de la cita %s", event.appointment_id)
        return
    logger.info("Aviso al equipo de la cita %s: %s", event.appointment_id, outcome)


@subscribe(MessageFailed, phase=Phase.AFTER_COMMIT)
async def mark_the_client_notice_failed(event: MessageFailed) -> None:
    """El aviso al cliente que sale por el chat (sin número de avisos) va por
    el outbox: si agotó los intentos, Meta nunca manda un estado y el aviso
    quedaba como enviado para siempre (auditoría 19, M4)."""
    try:
        await record_notice_delivery(provider_message_id=None, wsp_message_id=event.message_id, status="failed", at=None)
    except Exception:
        logger.exception("No se pudo marcar como fallido el aviso del mensaje %s", event.message_id)


@subscribe(NoticeTemplatesChanged, phase=Phase.AFTER_COMMIT)
async def announce_notice_templates(_event: NoticeTemplatesChanged) -> None:
    await manager.broadcast({"type": "notice_sender_updated"})
