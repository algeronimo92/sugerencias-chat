"""Las citas que se cambiaron a mano en Google Calendar: cómo se detectan,
a quién se avisa y cómo se confirma el cambio.

El equipo reprograma o cambia el tratamiento editando el evento (el CRM no
edita citas) y la cita se quedaba con los datos viejos: los recordatorios
salían con el tratamiento de antes. Ahora el worker de recordatorios compara
cada evento con su cita; si el título ya no es el que arma el CRM, anota el
cambio, avisa al equipo y retiene los recordatorios de esa cita hasta que
alguien confirma el servicio que tiene de verdad.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, tzinfo

from app.db.uow import collect, unit_of_work
from app.modules.appointments.application.calendar_template import title_renderer
from app.modules.appointments.application.ports import appointment_ports
from app.modules.appointments.domain.calendar_change import PENDING_REASON, suggested_treatment, title_changed
from app.modules.appointments.domain.errors import AppointmentNotFound, CalendarUnavailable, NoCalendarChangePending
from app.modules.appointments.domain.events import AppointmentCalendarChanged, AppointmentCalendarEventMissing
from app.modules.appointments.domain.reminders import CalendarEvent
from app.modules.platform.public import business_timezone

logger = logging.getLogger(__name__)


def appointment_start(appointment: dict, tz: tzinfo) -> datetime | None:
    """El inicio que la cita tiene guardado, en la zona del negocio."""
    try:
        return datetime.fromisoformat(f"{appointment['fecha']}T{str(appointment['hora']).strip()}").replace(tzinfo=tz)
    except (KeyError, TypeError, ValueError):
        return None


def scheduled(appointment: dict, event: CalendarEvent) -> dict:
    """La cita con la fecha, hora y duración que tiene hoy en el calendario:
    si se movió allá, el recordatorio dice la hora nueva."""
    return {
        **appointment,
        "fecha": event.starts_at.date().isoformat(),
        "hora": event.starts_at.strftime("%H:%M"),
        "duration_minutes": event.duration_minutes or appointment.get("duration_minutes") or 0,
    }


def _announcement(appointment: dict, summary: str) -> tuple[str, str]:
    name = appointment.get("nombre_completo") or "Una cita"
    title = "Cita cambiada en el calendario"
    text = (
        f"{name}: en el CRM es «{appointment.get('tratamiento') or 'sin servicio'}» y en el calendario "
        f"«{summary}». Confírmalo para que salgan sus recordatorios."
    )
    return title, text


async def review_calendar_changes(events: list[CalendarEvent], now: datetime) -> set[int]:
    """Compara cada evento creado desde el CRM con su cita y devuelve los
    ids de las citas con un cambio sin confirmar. Un cambio nuevo se anota
    y se avisa una sola vez; si el evento vuelve a decir lo del CRM, el
    pendiente se olvida."""
    ids = {event.appointment_id for event in events if event.appointment_id is not None}
    if not ids:
        return set()
    ports = appointment_ports()
    appointments = await ports.repository.get_many(ids)
    _template, render_title = await title_renderer()
    tz = await business_timezone()
    pending: set[int] = set()
    for event in events:
        appointment = appointments.get(event.appointment_id) if event.appointment_id is not None else None
        if appointment is None or appointment.get("test_mode") or appointment.get("dismissed_at"):
            continue
        changed = title_changed(
            event.summary, render_title(scheduled(appointment, event)), appointment.get("calendar_confirmed_summary"),
        )
        if appointment.get("calendar_event_missing_at"):
            # Se había dado por borrado y volvió a aparecer.
            await ports.repository.clear_event_missing(appointment["id"])
        if not changed:
            if appointment.get("calendar_change") is not None:
                await ports.repository.clear_calendar_change(appointment["id"])
            await follow_the_calendar(appointment, event.starts_at, tz)
            continue
        pending.add(appointment["id"])
        async with unit_of_work():
            is_new = await ports.repository.flag_calendar_change(
                appointment["id"], summary=event.summary, starts_at=event.starts_at, at=now,
            )
            if is_new:
                title, text = _announcement(appointment, event.summary)
                collect(AppointmentCalendarChanged(
                    appointment_id=appointment["id"], created_by_user_id=appointment["created_by_user_id"],
                    seller_name=appointment.get("vendedor") or "", seller_user_id=appointment.get("vendedor_user_id"),
                    title=title, text=text,
                    lead_id=appointment.get("lead_id"),
                ))
        if is_new:
            logger.info("La cita %s se cambió en el calendario: «%s»", appointment["id"], event.summary)
    return pending


async def follow_the_calendar(appointment: dict, starts_at: datetime, tz: tzinfo) -> None:
    """Si el evento se movió de día u hora sin cambiar de servicio, la cita y
    la próxima cita del lead toman la hora nueva. Antes solo el recordatorio
    la usaba: la agenda, el panel y la ficha seguían con la fecha vieja
    (auditoría 19, M2)."""
    previous = appointment_start(appointment, tz)
    starts_at = starts_at.astimezone(tz)
    if previous is None or previous == starts_at:
        return
    ports = appointment_ports()
    async with unit_of_work():
        await ports.repository.reschedule(appointment["id"], fecha=starts_at.date(), hora=starts_at.strftime("%H:%M"))
        if appointment.get("lead_id"):
            await ports.leads.move_next_appointment(
                appointment["lead_id"], appointment_id=appointment["id"], previous=previous, starts_at=starts_at,
            )
    logger.info("La cita %s se movió en el calendario a %s", appointment["id"], starts_at.isoformat())


def _missing_announcement(appointment: dict) -> tuple[str, str]:
    name = appointment.get("nombre_completo") or "Una cita"
    return (
        "Cita borrada del calendario",
        f"{name}: su evento ya no está en Google Calendar y no recibirá recordatorios. "
        "Desestímala si se canceló o vuelve a sincronizarla.",
    )


async def review_missing_events(events: list[CalendarEvent], now: datetime, until: datetime) -> None:
    """Las citas vigentes de la ventana cuyo evento no vino en la lectura.
    Se pregunta por cada una a Google: si se movió fuera de la ventana, la
    cita la sigue; si se borró, se avisa una vez. Antes la cita seguía en la
    agenda sin recordatorios y nadie se enteraba."""
    ports = appointment_ports()
    tz = await business_timezone()
    present = {event.id for event in events}
    candidates = await ports.repository.synced_between(now.astimezone(tz).date(), until.astimezone(tz).date())
    for appointment in candidates:
        start = appointment_start(appointment, tz)
        if appointment["calendar_event_id"] in present or start is None or start <= now:
            continue
        try:
            event = await ports.calendar.find_event(appointment["calendar_event_id"])
        except CalendarUnavailable as exc:
            logger.warning("No se pudo comprobar el evento de la cita %s: %s", appointment["id"], exc)
            return
        if event is not None:
            await follow_the_calendar(appointment, event.starts_at, tz)
            continue
        async with unit_of_work():
            if await ports.repository.flag_event_missing(appointment["id"], at=now):
                title, text = _missing_announcement(appointment)
                collect(AppointmentCalendarEventMissing(
                    appointment_id=appointment["id"], created_by_user_id=appointment["created_by_user_id"],
                    seller_name=appointment.get("vendedor") or "", seller_user_id=appointment.get("vendedor_user_id"),
                    title=title, text=text,
                    lead_id=appointment.get("lead_id"),
                ))
        logger.info("El evento de la cita %s se borró del calendario", appointment["id"])


async def with_suggestion(appointment: dict) -> dict:
    """La cita con el servicio que se lee del título del calendario, para
    proponerlo al confirmar."""
    change = appointment.get("calendar_change")
    if change is None:
        return appointment
    template, _render = await title_renderer()
    return {
        **appointment,
        "calendar_change": {**change, "suggested_treatment": suggested_treatment(change["summary"], template)},
    }


def _local_start(starts_at: str | None, tz) -> tuple[date | None, str | None]:
    if not starts_at:
        return None, None
    local = datetime.fromisoformat(starts_at.replace("Z", "+00:00")).astimezone(tz)
    return local.date(), local.strftime("%H:%M")


async def get_with_change(appointment_id: int) -> dict:
    appointment = await appointment_ports().repository.get(appointment_id)
    if appointment is None:
        raise AppointmentNotFound()
    return await with_suggestion(appointment)


async def confirm_calendar_change(appointment_id: int, *, tratamiento: str) -> dict:
    """Deja la cita como dice el calendario: el servicio que confirma el
    equipo y la fecha y hora del evento. Levanta ``NoCalendarChangePending``
    si no había nada por confirmar."""
    ports = appointment_ports()
    appointment = await ports.repository.get(appointment_id)
    if appointment is None:
        raise AppointmentNotFound()
    change = appointment.get("calendar_change")
    if change is None:
        raise NoCalendarChangePending()
    tz = await business_timezone()
    fecha, hora = _local_start(change.get("starts_at"), tz)
    async with unit_of_work():
        updated = await ports.repository.confirm_calendar_change(
            appointment_id, tratamiento=" ".join(tratamiento.split()), fecha=fecha, hora=hora,
        )
        if updated is None:
            raise NoCalendarChangePending()
        previous, starts_at = appointment_start(appointment, tz), appointment_start(updated, tz)
        if updated.get("lead_id") and previous != starts_at:
            # La ficha del lead también pasa a la fecha confirmada.
            await ports.leads.move_next_appointment(
                updated["lead_id"], appointment_id=appointment_id, previous=previous, starts_at=starts_at,
            )
    return updated
