"""Casos de uso de citas. La fila local se confirma antes de tocar el
calendario: un Google caído nunca hace perder una cita."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from app.core.phone_utils import PhoneValidationError, normalize_phone
from app.db.uow import collect, unit_of_work
from app.modules.appointments.application.ports import appointment_ports
from app.modules.appointments.domain.appointment import (
    PHONE_TAIL_DIGITS,
    SKIPPED_CALENDAR,
    AppointmentRequest,
    LeadLink,
    announcement,
    lead_note,
    outcome,
)
from app.modules.appointments.domain.errors import (
    AppointmentLeadNotFound,
    AppointmentNotFound,
    CalendarNotConfigured,
    CalendarSyncFailed,
    DismissedAppointmentNotSynced,
    TestAppointmentNotSynced,
)
from app.modules.appointments.domain.events import AppointmentCreated
from app.modules.appointments.application.calendar_changes import appointment_start
from app.modules.appointments.application import erp_sync
from app.modules.appointments.application.calendar_template import event_content
from app.modules.appointments.domain.erp_push import Receipt
from app.modules.platform.public import business_timezone, effective_country_code

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class PhoneMatch:
    """Qué leads podrían ser el dueño del teléfono de la cita. ``e164`` es
    None si el número no sirve (y entonces no hay candidatos)."""

    e164: str | None
    candidates: tuple[str, ...] = ()

    @property
    def lead_id(self) -> str | None:
        return self.candidates[0] if len(self.candidates) == 1 else None


async def match_phone(telefono: str) -> PhoneMatch:
    """Primero por la identidad de WhatsApp (el ``wa_id`` es el E.164 en
    dígitos), que es la identidad canónica del CRM; si el número nunca
    chateó, cae a comparar la cola del teléfono contra los leads, y por
    último busca un lead sin teléfono cuyo cliente lo escribió en el chat
    (contactos con usuario de WhatsApp, que Meta manda sin número)."""
    try:
        e164 = normalize_phone(telefono, await effective_country_code())
    except PhoneValidationError:
        return PhoneMatch(None)
    except Exception:
        # La resolución del lead es un extra sobre el registro de la cita; que
        # falle no puede impedir que la cita se guarde.
        logger.exception("No se pudo normalizar el teléfono de la cita")
        return PhoneMatch(None)

    leads = appointment_ports().leads
    lead_id = await leads.by_whatsapp_identity(e164)
    if lead_id is not None:
        return PhoneMatch(e164, (lead_id,))
    tail = e164[-PHONE_TAIL_DIGITS:]
    if len(tail) < PHONE_TAIL_DIGITS:
        return PhoneMatch(None)
    candidates = await leads.by_phone_tail(tail) or await leads.by_phone_in_chat(tail)
    return PhoneMatch(e164, tuple(candidates))


async def resolve_lead_for_phone(telefono: str) -> str | None:
    """El lead dueño de ese teléfono, o None si no se puede afirmar cuál es.
    Con dos candidatos devuelve None a propósito: una cita colgada del lead
    equivocado es peor que una cita sin vincular."""
    return (await match_phone(telefono)).lead_id


async def _new_lead(e164: str, request: AppointmentRequest, created_by_user_id: int) -> str | None:
    """El lead de una cita cargada fuera de una ficha (desde Citas) para un
    teléfono que nadie tiene en el CRM. Sin él la cita no tenía chat y el
    aviso al cliente se salteaba ("La cita no está vinculada a un lead"): así
    pasó con las citas 361 a 363. Que falle no impide guardar la cita."""
    try:
        return await appointment_ports().leads.create(
            phone=e164, name=request.nombre_completo.strip() or e164, actor_user_id=created_by_user_id,
            seller_name=request.vendedor,
        )
    except Exception:
        logger.exception("No se pudo crear el lead de la cita del teléfono terminado en %s", e164[-4:])
        return None


async def create_appointment(
    request: AppointmentRequest,
    *,
    created_by_user_id: int,
    lead: LeadLink | None = None,
    receipt: Receipt | None = None,
) -> dict:
    """Con ``lead`` la cita se agendó desde la ficha: va atada a ese lead y,
    salvo en modo prueba, el lead se entera en la misma transacción (próxima
    cita, actividad, nota interna, etapa y los datos que el vendedor corrigió). Sin él, el
    lead se adivina por teléfono; si ningún lead tiene ese teléfono se crea
    uno. En ambos casos se entera de la cita como si viniera de su ficha.
    Con dos candidatos no se vincula ni se crea: sería un duplicado.

    Un ``client_request_id`` ya visto es un reintento de la misma cita (la
    respuesta anterior se perdió): se devuelve la guardada sin repetir el
    calendario ni los avisos."""
    ports = appointment_ports()
    if request.client_request_id is not None:
        existing = await ports.repository.by_client_request(request.client_request_id)
        if existing is not None:
            return _already_registered(existing)

    # Antes de tocar nada: si al ERP le falta un dato, la cita no se guarda a
    # medias ni se crea un lead por una cita que se va a rechazar.
    erp_active = not request.test_mode and await ports.erp.active()
    if erp_active:
        request = await erp_sync.prepare(request, receipt)
    if lead is not None:
        if not await ports.leads.exists(lead.lead_id):
            raise AppointmentLeadNotFound()
        lead_id = lead.lead_id
    else:
        match = await match_phone(request.telefono)
        lead_id = match.lead_id
        if not match.candidates and match.e164 is not None and not request.test_mode:
            lead_id = await _new_lead(match.e164, request, created_by_user_id)
        # El lead encontrado por teléfono también se entera de la cita. Antes
        # se vinculaba sin tocarlo: quedaba sin próxima cita, sin actividad y
        # en su etapa, y no se mandaba la conversión a Meta (auditoría 19, A3).
        lead = LeadLink(lead_id) if lead_id is not None else None
    async with unit_of_work():
        appointment = await ports.repository.add(request.record(
            created_by_user_id=created_by_user_id, lead_id=lead_id, erp_active=erp_active,
        ))
        if appointment is None:
            # Otro pedido con el mismo identificador la guardó mientras
            # tanto (dos envíos a la vez): ese hace el resto.
            existing = await ports.repository.by_client_request(request.client_request_id)
            return _already_registered(existing)
        if lead is not None and not request.test_mode:
            await ports.leads.register(
                lead.lead_id, actor_user_id=created_by_user_id, appointment=appointment,
                starts_at=request.starts_at(await business_timezone()),
                updates=lead.updates, custom_fields=lead.custom_fields,
                note=lead_note(appointment),
            )
        if not request.test_mode:
            # En la misma transacción que la fila: antes se emitía después de
            # Google y, si el proceso moría mientras esperaba al calendario,
            # la cita quedaba guardada sin aviso al cliente ni al equipo.
            title, text = announcement(appointment)
            collect(AppointmentCreated(
                appointment_id=appointment["id"], created_by_user_id=created_by_user_id,
                seller_name=appointment["vendedor"], seller_user_id=appointment.get("vendedor_user_id"),
                title=title, text=text,
                lead_id=appointment["lead_id"],
            ))

    calendar = (
        SKIPPED_CALENDAR if request.test_mode
        else await ports.calendar.create_event(appointment, await event_content(appointment))
    )
    appointment = await ports.repository.record_integrations(
        appointment["id"], event_link=calendar["event_link"],
        calendar_event_id=calendar["event_id"],
        calendar_sync_status=calendar["status"],
        calendar_sync_error=calendar["error"],
    )
    erp = await erp_sync.push(appointment, receipt) if erp_active else None
    if erp is not None:
        appointment = await erp_sync.record(appointment["id"], erp)
    result = outcome(calendar, appointment.get("event_link"), erp)

    appointment = await ports.repository.record_integrations(
        appointment["id"], status=result.status, message=result.message,
    )
    return {
        "success": True, "message": result.message,
        "appointment": appointment, "eventLink": result.event_link,
        "calendarSyncStatus": appointment["calendar_sync_status"],
        "erpSyncStatus": appointment.get("erp_sync_status") or "not_configured",
        "integrationErrors": result.integration_errors,
    }


async def already_registered(client_request_id: str) -> bool:
    return await appointment_ports().repository.by_client_request(client_request_id) is not None


def _already_registered(appointment: dict) -> dict:
    """La respuesta para un reintento: la misma forma que un alta, con la cita
    tal como quedó. ``alreadyRegistered`` deja que el formulario lo diga."""
    return {
        "success": True, "alreadyRegistered": True,
        "message": appointment.get("message") or "La cita ya estaba guardada",
        "appointment": appointment, "eventLink": appointment.get("event_link"),
        "calendarSyncStatus": appointment["calendar_sync_status"],
        "erpSyncStatus": appointment.get("erp_sync_status") or "not_configured",
        "integrationErrors": [],
    }


async def sync_calendar(appointment_id: int) -> dict:
    """Manda al calendario una cita que no llegó (o que se cargó antes de
    activar la integración)."""
    ports = appointment_ports()
    appointment = await ports.repository.get(appointment_id)
    if appointment is None:
        raise AppointmentNotFound()
    if appointment["test_mode"]:
        raise TestAppointmentNotSynced()
    if appointment.get("dismissed_at"):
        raise DismissedAppointmentNotSynced()
    if (
        appointment["calendar_sync_status"] == "synced" and appointment["calendar_event_id"]
        and not appointment.get("calendar_event_missing_at")
    ):
        return appointment

    # Si Google ya lo había creado (la respuesta se perdió), se reusa. Uno
    # borrado del calendario no aparece en la búsqueda: se crea otro.
    result = await ports.calendar.create_event(appointment, await event_content(appointment), reuse_existing=True)
    updated = await ports.repository.record_integrations(
        appointment_id,
        event_link=result["event_link"],
        calendar_event_id=result["event_id"],
        calendar_sync_status=result["status"],
        calendar_sync_error=result["error"],
        clear_calendar_sync_error=result["status"] == "synced",
    )
    if result["status"] == "not_configured":
        raise CalendarNotConfigured()
    if result["status"] == "error":
        raise CalendarSyncFailed(result["error"])
    return updated


async def dismiss(appointment_id: int, *, user_id: int, reason: str | None) -> dict:
    """La cita deja de contar como cita y como ingreso, sin borrarse: los
    avisos que ya salieron y el evento del calendario quedan como estaban.

    El lead deja de tener esa próxima cita y su venta no sale a Meta si
    todavía estaba en cola. Antes quedaban las dos: la ficha mostraba una
    cita que no existía y la cita 374, desestimada, llegó a Meta como compra
    (auditoría 19, M5). Una compra ya enviada no se puede retirar."""
    reason = (reason or "").strip() or None
    ports = appointment_ports()
    async with unit_of_work():
        appointment = await ports.repository.set_dismissed(appointment_id, user_id=user_id, reason=reason)
        if appointment is None:
            raise AppointmentNotFound()
        if appointment.get("lead_id") and not appointment.get("test_mode"):
            await ports.leads.move_next_appointment(
                appointment["lead_id"], appointment_id=appointment_id,
                previous=appointment_start(appointment, await business_timezone()), starts_at=None,
            )
            await ports.leads.withdraw_conversion(appointment["lead_id"], appointment_id)
    return appointment


async def restore(appointment_id: int) -> dict:
    """Vuelve a contar la cita. La próxima cita del lead no se repone sola
    (pudo agendarse otra después) ni la compra se vuelve a encolar."""
    appointment = await appointment_ports().repository.set_dismissed(appointment_id, user_id=None, reason=None)
    if appointment is None:
        raise AppointmentNotFound()
    return appointment
