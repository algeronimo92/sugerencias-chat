"""Lado de lectura de las citas: la lista y el detalle que muestra la app."""

from sqlalchemy import select
from sqlalchemy.orm import aliased

from app.db.models.appointments import Appointment, AppointmentNotice
from app.db.models.auth import User
from app.db.models.leads import Lead
from app.db.uow import session_scope
from app.core.time_format import iso_utc

Creator = aliased(User)
Owner = aliased(User)
Dismisser = aliased(User)


def _serialize(row) -> dict:
    return {
        "id": row["id"],
        "created_by_user_id": row["created_by_user_id"],
        "created_by_name": row["created_by_name"],
        "lead_id": row["lead_id"],
        "lead_owner_name": row["lead_owner_name"],
        "nombre_completo": row["nombre_completo"],
        "dni": row["dni"],
        "telefono": row["telefono"],
        "tratamiento": row["tratamiento"],
        "detalle": row["detalle"],
        "fecha": row["fecha"].isoformat() if row["fecha"] else None,
        "hora": row["hora"],
        "vendedor": row["vendedor"],
        "vendedor_user_id": row["vendedor_user_id"],
        "adelanto": float(row["adelanto"]),
        "duration_minutes": row["duration_minutes"],
        "custom_fields": row["custom_fields"] or {},
        "comprobante_filename": row["comprobante_filename"],
        "comprobante_url": row["comprobante_url"],
        "test_mode": row["test_mode"],
        "status": row["status"],
        "message": row["message"],
        "event_link": row["event_link"],
        "calendar_event_id": row["calendar_event_id"],
        "calendar_sync_status": row["calendar_sync_status"],
        "calendar_sync_error": row["calendar_sync_error"],
        "calendar_event_missing_at": iso_utc(row["calendar_event_missing_at"]) if row["calendar_event_missing_at"] else None,
        "package_name": row["package_name"],
        "payment_method": row["payment_method"],
        "erp_package_id": row["erp_package_id"],
        "erp_appointment_id": row["erp_appointment_id"],
        "erp_link": row["erp_link"],
        "erp_sync_status": row["erp_sync_status"],
        "erp_sync_error": row["erp_sync_error"],
        "created_at": iso_utc(row["created_at"]),
        "dismissed_at": iso_utc(row["dismissed_at"]) if row["dismissed_at"] else None,
        "dismissed_by_name": row["dismissed_by_name"],
        "dismissed_reason": row["dismissed_reason"],
        # El evento del calendario se editó a mano y el CRM espera que
        # alguien confirme el cambio (ver Appointment.calendar_change_*).
        "calendar_change": {
            "summary": row["calendar_change_summary"] or "",
            "starts_at": iso_utc(row["calendar_change_starts_at"]) if row["calendar_change_starts_at"] else None,
            "detected_at": iso_utc(row["calendar_change_detected_at"]),
        } if row["calendar_change_detected_at"] else None,
        "calendar_confirmed_summary": row["calendar_confirmed_summary"],
    }


def _query():
    return (
        select(
            Appointment.id,
            Appointment.created_by_user_id,
            Creator.name.label("created_by_name"),
            Appointment.lead_id,
            Owner.name.label("lead_owner_name"),
            Appointment.nombre_completo,
            Appointment.dni,
            Appointment.telefono,
            Appointment.tratamiento,
            Appointment.detalle,
            Appointment.fecha,
            Appointment.hora,
            Appointment.vendedor,
            Appointment.vendedor_user_id,
            Appointment.adelanto,
            Appointment.duration_minutes,
            Appointment.custom_fields,
            Appointment.comprobante_filename,
            Appointment.comprobante_url,
            Appointment.test_mode,
            Appointment.status,
            Appointment.message,
            Appointment.event_link,
            Appointment.calendar_event_id,
            Appointment.calendar_sync_status,
            Appointment.calendar_sync_error,
            Appointment.calendar_event_missing_at,
            Appointment.package_name,
            Appointment.payment_method,
            Appointment.erp_package_id,
            Appointment.erp_appointment_id,
            Appointment.erp_link,
            Appointment.erp_sync_status,
            Appointment.erp_sync_error,
            Appointment.created_at,
            Appointment.dismissed_at,
            Dismisser.name.label("dismissed_by_name"),
            Appointment.dismissed_reason,
            Appointment.calendar_change_summary,
            Appointment.calendar_change_starts_at,
            Appointment.calendar_change_detected_at,
            Appointment.calendar_confirmed_summary,
        )
        .join(Creator, Creator.id == Appointment.created_by_user_id)
        # Ambos por fuera: la cita puede no estar vinculada a un lead, y un lead
        # vinculado puede no tener vendedor asignado.
        .outerjoin(Lead, Lead.id == Appointment.lead_id)
        .outerjoin(Owner, Owner.id == Lead.vendedor_id)
        .outerjoin(Dismisser, Dismisser.id == Appointment.dismissed_by_user_id)
    )


def _notice(row: AppointmentNotice) -> dict:
    return {
        "id": row.id,
        "audience": row.audience,
        "recipient_name": row.recipient_name,
        "status": row.status,
        "reason": row.reason,
        "delivery_status": row.delivery_status,
        "delivered_at": iso_utc(row.delivered_at) if row.delivered_at else None,
        "read_at": iso_utc(row.read_at) if row.read_at else None,
        "created_at": iso_utc(row.created_at),
    }


async def notices_by_appointment(appointment_ids: list[int]) -> dict[int, list[dict]]:
    """Los avisos de WhatsApp de cada cita: primero el del cliente, después
    el equipo en el orden en que se enviaron."""
    if not appointment_ids:
        return {}
    stmt = (
        select(AppointmentNotice)
        .where(AppointmentNotice.appointment_id.in_(appointment_ids))
        .order_by(AppointmentNotice.appointment_id, AppointmentNotice.audience, AppointmentNotice.id)
    )
    async with session_scope() as session:
        rows = (await session.execute(stmt)).scalars().all()
    grouped: dict[int, list[dict]] = {}
    for row in rows:
        grouped.setdefault(row.appointment_id, []).append(_notice(row))
    return grouped


def appointment_ids_visible_to(owner_id: int):
    """También filtra avisos históricos que solo guardaron el id de la cita."""
    return select(Appointment.id).outerjoin(Lead, Lead.id == Appointment.lead_id).where(
        (Lead.vendedor_id == owner_id)
        | (Appointment.lead_id.is_(None) & (Appointment.created_by_user_id == owner_id))
    )


async def list_appointments(limit: int = 300, *, owner_id: int | None = None) -> list[dict]:
    stmt = _query()
    if owner_id is not None:
        stmt = stmt.where(Appointment.id.in_(appointment_ids_visible_to(owner_id)))
    stmt = stmt.order_by(Appointment.created_at.desc(), Appointment.id.desc()).limit(limit)
    async with session_scope() as session:
        rows = (await session.execute(stmt)).mappings().all()
    items = [_serialize(row) for row in rows]
    notices = await notices_by_appointment([item["id"] for item in items])
    return [{**item, "notices": notices.get(item["id"], [])} for item in items]


async def get_appointment(appointment_id: int) -> dict | None:
    async with session_scope() as session:
        row = (
            await session.execute(_query().where(Appointment.id == appointment_id))
        ).mappings().one_or_none()
    return _serialize(row) if row is not None else None
