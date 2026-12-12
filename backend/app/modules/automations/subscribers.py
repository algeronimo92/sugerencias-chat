"""Lo que el motor de automatizaciones hace cuando pasa algo, y cómo avisa
lo que hizo.

``leads`` no conoce a este módulo: publica sus eventos y acá se decide qué
flujos agendar. El agendado corre dentro de la transacción del cambio, así que
un lead nunca queda movido sin sus ejecuciones (ni al revés). Un error al
agendar se registra y no revierte el cambio de etapa: se aísla en un
savepoint.

Al revés, el motor publica sus propios eventos y los avisos (WebSocket,
notificaciones, despertar al worker) salen de acá, después del commit.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone

from sqlalchemy.exc import SQLAlchemyError

from app.core.events import Phase, subscribe
from app.db.uow import collect, current_session
from app.modules.automations.application.management import resume_lead_executions
from app.modules.automations.application.ports import automation_ports
from app.modules.automations.application.triggers import trigger_inbound_message
from app.modules.automations.domain.events import (
    AutomationMessagesQueued,
    AutomationNotificationCreated,
    AutomationsChanged,
    AutomationsScheduled,
    AutomationTaskCreated,
    ExecutionFailed,
)
from app.modules.automations.infrastructure import wakeup
from app.modules.catalogs.public import (
    ServiceDeletionRequested,
    ServiceRenamed,
    describe_usage,
    filters_by_service,
    rename_service_references,
    sets_service,
)
from app.modules.conversations.ports.message_queries import fetch_message_by_wa_id
from app.modules.conversations.ports.service_window import SERVICE_WINDOW_ERROR_CODE
from app.modules.conversations.public import (
    ExternalMessageDetected, MessageDiscarded, MessageFailed, MessageSent, MessageStatusChanged, ProviderMessageStored,
)
from app.modules.leads.public import Actor, LeadCreated, LeadStageChanged, LeadUpdated, update_lead
from app.modules.notifications.ports.push_service import send_push_to_user
from app.modules.notifications.ports.service import create_system_notification
from app.realtime.ws_manager import manager
from app.modules.automations.domain.delivery import MessageDeliveryState, is_delivery_state
from app.modules.automations.domain.types import AutomationTrigger, ExecutionErrorCode
from app.modules.notifications.ports.types import NotificationType
from app.modules.tasks.ports.repository import complete_reply_tasks

logger = logging.getLogger(__name__)


# --- Agendar a partir de los eventos del negocio ----------------------------

async def _schedule(trigger: AutomationTrigger, lead_id: str, event_key: str, payload: dict | None = None) -> None:
    try:
        async with current_session().begin_nested():
            created = await automation_ports().scheduling.schedule(trigger, lead_id, event_key, payload)
    except SQLAlchemyError:
        logger.exception("No se pudieron agendar las automatizaciones %s de %s", trigger, lead_id)
        return
    if created:
        collect(AutomationsScheduled(count=created))


@subscribe(LeadStageChanged, phase=Phase.TRANSACTION)
async def schedule_stage_changed(event: LeadStageChanged) -> None:
    if not event.triggers_automations:
        return
    await _schedule(
        AutomationTrigger.STAGE_CHANGED,
        event.lead_id,
        f"stage:{event.activity_id}",
        {"old_value": {"stage": event.old_stage}, "new_value": {"stage": event.new_stage}},
    )


@subscribe(LeadCreated, phase=Phase.TRANSACTION)
async def schedule_lead_created(event: LeadCreated) -> None:
    await _schedule(AutomationTrigger.LEAD_CREATED, event.lead_id, f"lead:{event.activity_id}")


@subscribe(ServiceRenamed, phase=Phase.TRANSACTION)
async def follow_service_rename(event: ServiceRenamed) -> None:
    """Las reglas referencian servicios por nombre en condiciones, acciones y
    en el flujo publicado: siguen el renombre en la misma transacción."""
    await automation_ports().rules.rename_service(event.old_name, event.new_name, rename_service_references)


@subscribe(ServiceDeletionRequested, phase=Phase.TRANSACTION)
async def report_service_usage(event: ServiceDeletionRequested) -> None:
    """Una regla que le pone el servicio a los leads impide borrarlo; una que
    solo filtra por su nombre ("Servicio de interés contiene") se avisa: es un
    texto, no un vínculo con el catálogo, y la regla sigue funcionando."""
    store = automation_ports().rules
    setting = await store.rules_referencing_service(event.name, sets_service)
    if setting:
        event.usages.append(describe_usage("automatizaciones", len(setting), "automatización", "automatizaciones", setting))
    blocking = {rule_id for rule_id, _ in setting}
    filtering = [rule for rule in await store.rules_referencing_service(event.name, filters_by_service) if rule[0] not in blocking]
    if filtering:
        event.notices.append(describe_usage(
            "filtros", len(filtering), "automatización filtra por este nombre", "automatizaciones filtran por este nombre", filtering,
        ))


@subscribe(LeadUpdated, phase=Phase.AFTER_COMMIT)
async def follow_lead_pause(event: LeadUpdated) -> None:
    """Pausar el bot del chat solo impide lanzamientos nuevos (lo mira
    schedule_in_session al crear ejecuciones): lo que ya está en marcha sigue
    y se detiene, si hace falta, desde su tarjeta. Hasta el 2026-11-09 la
    pausa congelaba las ejecuciones de sistema y el vendedor veía dos pausas
    que prometían lo mismo; al reactivar el bot todavía se descongela lo que
    aquella regla dejó pausado."""
    if "automatizacion_pausada" not in event.values:
        return
    if not event.values["automatizacion_pausada"]:
        await resume_lead_executions(event.lead_id)


@subscribe(ProviderMessageStored, phase=Phase.AFTER_COMMIT)
async def follow_provider_message(event: ProviderMessageStored) -> None:
    """Un mensaje nuevo (del cliente o eco del vendedor) puede abrir una
    conversación, cumplir una espera o vencer un plazo. Los avisos de sistema
    de Meta no son algo que dijo una persona."""
    if not event.conversational:
        return
    if event.channel != "whatsapp":
        # Las acciones de una regla salen por WhatsApp: con un DM de Instagram
        # le escribirían a un lead que no tiene WhatsApp (plan 21, fase 1).
        return
    message = await fetch_message_by_wa_id(event.wa_message_id)
    if message is not None:
        await trigger_inbound_message(message, handled_by_other_app=event.standby)


@subscribe(ExternalMessageDetected, phase=Phase.AFTER_COMMIT)
async def follow_external_message(event: ExternalMessageDetected) -> None:
    await trigger_inbound_message(event.message)


# --- Avisos de lo que hizo el motor ------------------------------------------

@subscribe(AutomationsChanged, phase=Phase.AFTER_COMMIT)
async def announce_automations_changed(event: AutomationsChanged) -> None:
    await manager.broadcast({"type": "automations_updated"})
    if event.wake:
        wakeup.wake()


@subscribe(AutomationMessagesQueued, phase=Phase.AFTER_COMMIT)
async def announce_messages_queued(event: AutomationMessagesQueued) -> None:
    await manager.broadcast({"type": "chats_updated", "chat_id": event.chat_id, "reason": "outbound_message"})


@subscribe(AutomationTaskCreated, phase=Phase.AFTER_COMMIT)
async def announce_task_created(event: AutomationTaskCreated) -> None:
    await manager.broadcast({"type": "tasks_updated"})


@subscribe(AutomationNotificationCreated, phase=Phase.AFTER_COMMIT)
async def deliver_notification(event: AutomationNotificationCreated) -> None:
    await manager.send_to_user(event.user_id, {"type": "notification_created", "notification": event.notification})


@subscribe(ExecutionFailed, phase=Phase.AFTER_COMMIT)
async def notify_execution_failure(event: ExecutionFailed) -> None:
    """Avisa al admin que creó la regla cuando una ejecución queda en failed —
    sin esto los fallos solo se descubren entrando al historial a mirar."""
    is_service_window_error = event.error_code == ExecutionErrorCode.SERVICE_WINDOW_CLOSED
    title = f"Automatización con error: {event.rule_name}"[:160]
    body = (event.error or "La ejecución falló")[:1000]
    try:
        notification = await create_system_notification(
            event.rule_owner_id,
            # Ventana de 24 h cerrada es su propio evento, no un AUTOMATION
            # genérico: así el frontend lo distingue por notification_type y
            # no por leer la metadata.
            NotificationType.SERVICE_WINDOW_CLOSED if is_service_window_error else NotificationType.AUTOMATION,
            title,
            body,
            event.lead_id,
            f"execution-failed:{event.execution_id}",
            {
                "automation_rule_id": event.rule_id,
                "automation_execution_id": event.execution_id,
                # Se conserva por compatibilidad con notificaciones ya creadas
                # antes de que este caso tuviera su propio notification_type.
                **({"error_code": SERVICE_WINDOW_ERROR_CODE} if is_service_window_error else {}),
            },
        )
        await manager.send_to_user(event.rule_owner_id, {"type": "notification_created", "notification": notification})
        # Va al lead si la ejecución tiene uno, y si no a la pantalla de
        # automatizaciones: si el admin no tenía el CRM abierto, se entera
        # igual.
        await send_push_to_user(
            event.rule_owner_id,
            title,
            body,
            f"/chat/{event.lead_id}" if event.lead_id else "/automations",
            tag=f"execution-failed-{event.execution_id}",
        )
    except Exception:
        logger.exception("No se pudo notificar el fallo de la ejecución %s", event.execution_id)


# --- Entrega de los mensajes de una ejecución -------------------------------
#
# Después del commit y nunca dentro de la transacción del envío: si anotar la
# entrega fallara ahí, revertiría un mensaje que WhatsApp ya aceptó y la cola
# lo mandaría otra vez. Un aviso perdido deja la proyección atrasada, que es
# lo que repara ``scripts.reconcile_delivery``.

async def _note_delivery(message_id: int, state: str, *, resent: bool = False) -> None:
    try:
        await automation_ports().executions.record_message_state(
            message_id, state, datetime.now(timezone.utc), resent=resent,
        )
    except SQLAlchemyError:
        logger.exception("No se pudo anotar la entrega del mensaje %s (%s)", message_id, state)


@subscribe(MessageSent, phase=Phase.AFTER_COMMIT)
async def note_message_sent(event: MessageSent) -> None:
    # Este aviso lo emite nuestra cola cuando WhatsApp acepta el mensaje. Si
    # ese mensaje figuraba como fallido es que alguien lo reenvió: deja de
    # estarlo. Un «enviado» de Meta que llega tarde va por otro aviso y no
    # tiene este permiso.
    await _note_delivery(event.message_id, MessageDeliveryState.SENT, resent=True)


@subscribe(MessageFailed, phase=Phase.AFTER_COMMIT)
async def note_message_failed(event: MessageFailed) -> None:
    await _note_delivery(event.message_id, MessageDeliveryState.FAILED)


@subscribe(MessageDiscarded, phase=Phase.AFTER_COMMIT)
async def note_message_discarded(event: MessageDiscarded) -> None:
    # Alguien descartó un mensaje que no había salido: tampoco se entregó.
    await _note_delivery(event.message_id, MessageDeliveryState.FAILED)


@subscribe(MessageStatusChanged, phase=Phase.AFTER_COMMIT)
async def note_message_status(event: MessageStatusChanged) -> None:
    # Los acuses de Meta: entregado, leído, o un rechazo tardío de un mensaje
    # que ya figuraba como enviado.
    if is_delivery_state(event.meta_status):
        await _note_delivery(event.message_id, event.meta_status)


@subscribe(MessageSent, phase=Phase.AFTER_COMMIT)
async def complete_follow_ups_of_a_flow_the_seller_started(event: MessageSent) -> None:
    """Un vendedor que lanza un flujo desde el chat le está respondiendo al
    cliente igual que si escribiera: sus seguimientos quedan cumplidos. El
    mensaje sale sin autor, así que cuenta quién lanzó la ejecución; las que
    disparó el sistema no cierran nada. Se espera al «enviado» y no al
    lanzamiento: un flujo que no llegó a mandar nada no hace desaparecer
    trabajo pendiente."""
    if event.actor_user_id is not None:
        return  # Lo escribió una persona: lo resuelve el módulo de tareas.
    try:
        started = await automation_ports().executions.manual_start_of_message(event.message_id)
        if started is None:
            return
        user_id, started_at = started
        completed = await complete_reply_tasks(event.chat_id, user_id, created_before=started_at)
    except SQLAlchemyError:
        logger.exception("No se pudieron completar los seguimientos del chat %s", event.chat_id)
        return
    if completed:
        await manager.broadcast({"type": "tasks_updated"})


@subscribe(MessageStatusChanged, phase=Phase.AFTER_COMMIT)
async def stop_writing_to_an_unreachable_country(event: MessageStatusChanged) -> None:
    """Meta no deja escribirle al país del cliente (Brasil, por ejemplo): se
    pausa el bot del chat para que no lance nada nuevo y se corta lo que
    estaba pendiente. Cada rechazo vuelve a pasar por acá y no cambia nada:
    la pausa solo se audita si cambia. Reactivar el bot queda en manos del
    equipo, por si Meta levanta la restricción."""
    if not event.country_restricted:
        return
    try:
        stopped = await automation_ports().scheduling.stop_for_unreachable_lead(
            event.chat_id, datetime.now(timezone.utc),
        )
        await update_lead(event.chat_id, {"automatizacion_pausada": True}, actor=Actor.system())
    except Exception:
        logger.exception("No se pudieron frenar las automatizaciones del chat %s", event.chat_id)
        return
    if stopped:
        await announce_automations_changed(AutomationsChanged())


@subscribe(MessageSent, phase=Phase.AFTER_COMMIT)
async def stop_follow_ups_when_the_team_replies(event: MessageSent) -> None:
    """Sin autor es un mensaje de una automatización o uno programado: solo
    cuenta el que alguien escribió y mandó ahora."""
    if event.actor_user_id is None or event.scheduled:
        return
    try:
        stopped = await automation_ports().scheduling.stop_for_team_reply(event.chat_id, datetime.now(timezone.utc))
    except SQLAlchemyError:
        logger.exception("No se pudo cortar el seguimiento del chat %s", event.chat_id)
        return
    if stopped:
        # Ya después del commit: se avisa directo, sin pasar otra vez por el bus.
        await announce_automations_changed(AutomationsChanged())

