"""Las citas en PostgreSQL."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import case, func, insert, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.db.models.appointments import Appointment, AppointmentNotice, AppointmentReminder
from app.db.models.leads import Lead
from app.db.uow import session_scope
from app.integrations.whatsapp.identity import lead_id_for_identifier
from app.modules.auth.ports.users import list_active_sellers
from app.modules.conversations.ports.message_queries import phoneless_chats_mentioning
from app.modules.conversations.public import NoteAuthor, create_note
from app.modules.leads.public import (
    Actor,
    LeadAlreadyExists,
    LeadNotFound,
    create_lead,
    fetch_lead_raw,
    move_next_appointment,
    register_appointment,
    withdraw_appointment_conversion,
)
from app.modules.leads.ports.visibility import seller_scope_by_id
from app.modules.appointments.domain.calendar_change import PENDING_REASON
from app.modules.appointments.domain.reminders import STALE_REASON, CalendarEvent
from app.modules.appointments.queries import _query, _serialize

# Así se reconoce en el CRM el lead que nació de una cita cargada desde Citas.
NEW_LEAD_ORIGIN = "Cita"
# Cuánto atrás se busca el número dictado en un chat sin teléfono: la cita
# se carga mientras se conversa, y una semana cubre al que agenda días después.
CHAT_MENTION_WINDOW = timedelta(days=7)

_INTEGRATION_FIELDS = (
    "status", "message", "event_link",
    "calendar_event_id", "calendar_sync_status", "calendar_sync_error",
    "erp_package_id", "package_name",
    "erp_appointment_id", "erp_link", "erp_sync_status", "erp_sync_error",
)
# Las que todavía son citas: las de ``duplicate``/``error`` son de n8n y no
# tienen evento propio que vigilar.
_BOOKED = ("created", "created_with_errors")


class SqlAppointmentRepository:
    async def add(self, values: dict) -> dict | None:
        # Si otro pedido con el mismo identificador todavía no confirmó, el
        # INSERT espera a que lo haga y entonces no inserta nada: nunca quedan
        # dos filas, ni un error que el formulario mostraría como fallo.
        stmt = pg_insert(Appointment).values(**{
            **values,
            "vendedor_user_id": await _seller_id(values.get("vendedor") or ""),
            "fecha": date.fromisoformat(values["fecha"]),
            "adelanto": Decimal(str(values["adelanto"])),
            "created_at": datetime.now(timezone.utc),
        }).on_conflict_do_nothing(index_elements=[Appointment.client_request_id]).returning(Appointment.id)
        async with session_scope() as session:
            appointment_id = (await session.execute(stmt)).scalar_one_or_none()
        return None if appointment_id is None else await self.get(appointment_id)

    async def by_client_request(self, client_request_id: str) -> dict | None:
        async with session_scope() as session:
            row = (
                await session.execute(_query().where(Appointment.client_request_id == client_request_id))
            ).mappings().one_or_none()
        return _serialize(row) if row is not None else None

    async def get(self, appointment_id: int) -> dict | None:
        async with session_scope() as session:
            row = (
                await session.execute(_query().where(Appointment.id == appointment_id))
            ).mappings().one_or_none()
        return _serialize(row) if row is not None else None

    async def latest_real(self) -> dict | None:
        stmt = (
            _query().where(Appointment.test_mode.is_(False), Appointment.dismissed_at.is_(None))
            .order_by(Appointment.created_at.desc(), Appointment.id.desc()).limit(1)
        )
        async with session_scope() as session:
            row = (await session.execute(stmt)).mappings().first()
        return _serialize(row) if row is not None else None

    async def set_dismissed(self, appointment_id: int, *, user_id: int | None, reason: str | None) -> dict | None:
        """Marca la cita como desestimada, o la restaura con ``user_id=None``."""
        values = (
            {"dismissed_at": datetime.now(timezone.utc), "dismissed_by_user_id": user_id, "dismissed_reason": reason}
            if user_id is not None
            else {"dismissed_at": None, "dismissed_by_user_id": None, "dismissed_reason": None}
        )
        async with session_scope() as session:
            result = await session.execute(update(Appointment).where(Appointment.id == appointment_id).values(**values))
            if not result.rowcount:
                return None
            row = (await session.execute(_query().where(Appointment.id == appointment_id))).mappings().one()
        return _serialize(row)

    async def get_many(self, appointment_ids: set[int]) -> dict[int, dict]:
        if not appointment_ids:
            return {}
        async with session_scope() as session:
            rows = (
                await session.execute(_query().where(Appointment.id.in_(appointment_ids)))
            ).mappings().all()
        return {row["id"]: _serialize(row) for row in rows}

    async def flag_calendar_change(
        self, appointment_id: int, *, summary: str, starts_at: datetime, at: datetime,
    ) -> bool:
        """Anota lo que dice el evento. True si es un cambio nuevo (no estaba
        pendiente o el título es otro): solo entonces se avisa al equipo."""
        stmt = (
            update(Appointment)
            .where(
                Appointment.id == appointment_id,
                or_(
                    Appointment.calendar_change_detected_at.is_(None),
                    Appointment.calendar_change_summary.is_distinct_from(summary),
                ),
            )
            .values(
                calendar_change_summary=summary, calendar_change_starts_at=starts_at,
                calendar_change_detected_at=at,
            )
        )
        async with session_scope() as session:
            result = await session.execute(stmt)
            if result.rowcount:
                return True
            # El mismo título: solo se actualiza la hora por si se movió.
            await session.execute(
                update(Appointment).where(Appointment.id == appointment_id)
                .values(calendar_change_starts_at=starts_at)
            )
        return False

    async def clear_calendar_change(self, appointment_id: int) -> None:
        async with session_scope() as session:
            await session.execute(
                update(Appointment).where(
                    Appointment.id == appointment_id, Appointment.calendar_change_detected_at.is_not(None),
                ).values(
                    calendar_change_summary=None, calendar_change_starts_at=None, calendar_change_detected_at=None,
                )
            )

    async def confirm_calendar_change(
        self, appointment_id: int, *, tratamiento: str, fecha: date | None, hora: str | None,
    ) -> dict | None:
        """La cita con el servicio confirmado y la fecha del calendario; el
        título del evento queda como confirmado. None si no había cambio
        pendiente (otro ya lo confirmó)."""
        values: dict = {
            "tratamiento": tratamiento,
            "calendar_confirmed_summary": Appointment.calendar_change_summary,
            "calendar_change_summary": None,
            "calendar_change_starts_at": None,
            "calendar_change_detected_at": None,
        }
        if fecha is not None and hora is not None:
            values.update(fecha=fecha, hora=hora)
        async with session_scope() as session:
            result = await session.execute(
                update(Appointment).where(
                    Appointment.id == appointment_id, Appointment.calendar_change_detected_at.is_not(None),
                ).values(**values)
            )
            if not result.rowcount:
                return None
            row = (await session.execute(_query().where(Appointment.id == appointment_id))).mappings().one()
        return _serialize(row)

    async def record_integrations(self, appointment_id: int, *, clear_calendar_sync_error: bool = False, clear_erp_sync_error: bool = False, **values) -> dict:
        changes = {key: value for key, value in values.items() if key in _INTEGRATION_FIELDS and value is not None}
        if clear_calendar_sync_error:
            changes["calendar_sync_error"] = None
            # Un evento nuevo reemplaza al que se había borrado.
            changes["calendar_event_missing_at"] = None
        if clear_erp_sync_error:
            changes["erp_sync_error"] = None
        async with session_scope() as session:
            if changes:
                await session.execute(update(Appointment).where(Appointment.id == appointment_id).values(**changes))
            row = (await session.execute(_query().where(Appointment.id == appointment_id))).mappings().one()
        return _serialize(row)


    async def reschedule(self, appointment_id: int, *, fecha: date, hora: str) -> None:
        async with session_scope() as session:
            await session.execute(update(Appointment).where(Appointment.id == appointment_id).values(fecha=fecha, hora=hora))

    async def synced_between(self, first: date, last: date) -> list[dict]:
        stmt = _query().where(
            Appointment.test_mode.is_(False), Appointment.dismissed_at.is_(None),
            Appointment.status.in_(_BOOKED), Appointment.calendar_event_id.is_not(None),
            Appointment.calendar_event_missing_at.is_(None), Appointment.fecha.between(first, last),
        )
        async with session_scope() as session:
            rows = (await session.execute(stmt)).mappings().all()
        return [_serialize(row) for row in rows]

    async def flag_event_missing(self, appointment_id: int, *, at: datetime) -> bool:
        async with session_scope() as session:
            result = await session.execute(
                update(Appointment).where(
                    Appointment.id == appointment_id, Appointment.calendar_event_missing_at.is_(None),
                ).values(calendar_event_missing_at=at)
            )
        return bool(result.rowcount)

    async def clear_event_missing(self, appointment_id: int) -> None:
        async with session_scope() as session:
            await session.execute(
                update(Appointment).where(
                    Appointment.id == appointment_id, Appointment.calendar_event_missing_at.is_not(None),
                ).values(calendar_event_missing_at=None)
            )


async def _seller_id(name: str) -> int | None:
    """El usuario activo que la cita nombra como responsable. Sin esto el
    lead nacía sin vendedor cuando "cada vendedor ve solo sus leads" estaba
    apagado, y la automatización de lead nuevo que crea una tarea fallaba
    en cada cita de un número nuevo (DermicaPro, 12 al 19 de noviembre)."""
    wanted = name.strip()
    return next((user["id"] for user in await list_active_sellers() if str(user["name"]).strip() == wanted), None)


class SqlAppointmentLeads:
    async def by_whatsapp_identity(self, e164: str) -> str | None:
        return await lead_id_for_identifier(e164)

    async def by_phone_tail(self, tail: str) -> list[str]:
        lead_tail = func.right(func.regexp_replace(Lead.telefono, r"\D", "", "g"), len(tail))
        async with session_scope() as session:
            return list((await session.execute(
                select(Lead.id).where(Lead.telefono.is_not(None), lead_tail == tail).limit(2)
            )).scalars().all())

    async def by_phone_in_chat(self, tail: str) -> list[str]:
        since = datetime.now(timezone.utc) - CHAT_MENTION_WINDOW
        return await phoneless_chats_mentioning(tail, since=since)

    async def create(self, *, phone: str, name: str, actor_user_id: int, seller_name: str) -> str:
        try:
            return await create_lead(
                phone, name, actor=Actor.user(actor_user_id), origen=NEW_LEAD_ORIGIN,
                vendedor_id=await _seller_id(seller_name) or await seller_scope_by_id(actor_user_id),
            )
        except LeadAlreadyExists:
            # Un mensaje entrante (u otra cita) dio de alta el número entre la
            # búsqueda y el alta: la cita va a ese lead.
            existing = await lead_id_for_identifier(phone)
            if existing is None:
                raise
            return existing

    async def snapshot(self, lead_id: str) -> dict | None:
        return await fetch_lead_raw(lead_id)

    async def exists(self, lead_id: str) -> bool:
        async with session_scope() as session:
            return await session.scalar(select(Lead.id).where(Lead.id == lead_id)) is not None

    async def register(self, lead_id: str, *, actor_user_id: int, appointment: dict, starts_at,
                       updates: dict, custom_fields: dict, note: str) -> None:
        await register_appointment(
            lead_id, actor=Actor.user(actor_user_id), appointment=appointment,
            starts_at=starts_at, updates=updates, custom_fields=custom_fields,
        )
        # Sin menciones, el nombre del autor no se usa (solo arma el aviso).
        await create_note(lead_id, note, [], NoteAuthor(id=actor_user_id, name=""))

    async def move_next_appointment(
        self, lead_id: str, *, appointment_id: int, previous: datetime | None, starts_at: datetime | None,
    ) -> None:
        try:
            await move_next_appointment(
                lead_id, appointment_id=appointment_id, previous=previous, starts_at=starts_at, actor=Actor.system(),
            )
        except LeadNotFound:
            # El lead se borró después de la cita: no hay próxima cita que mover.
            return

    async def withdraw_conversion(self, lead_id: str, appointment_id: int) -> None:
        await withdraw_appointment_conversion(lead_id, appointment_id)


# Un estado de Meta solo avanza: un aviso leído no vuelve a "entregado" si
# los eventos llegan desordenados. "failed" es final.
_DELIVERY_RANK = {"sent": 1, "delivered": 2, "read": 3, "failed": 4}


class SqlAppointmentNotices:
    async def record(self, appointment_id: int, notices: list[dict]) -> None:
        if not notices:
            return
        rows = [
            {
                "appointment_id": appointment_id,
                "audience": notice["audience"],
                "recipient_name": notice["recipient_name"],
                "user_id": notice.get("user_id"),
                "phone": notice.get("phone"),
                "template_id": notice.get("template_id"),
                "status": notice["status"],
                "reason": notice.get("reason"),
                "provider_message_id": notice.get("provider_message_id"),
                "wsp_message_id": notice.get("wsp_message_id"),
                "delivery_status": "sent" if notice["status"] == "sent" else None,
            }
            for notice in notices
        ]
        async with session_scope() as session:
            await session.execute(insert(AppointmentNotice), rows)

    async def failed(self, appointment_id: int) -> list[dict]:
        stmt = (
            select(AppointmentNotice)
            .where(
                AppointmentNotice.appointment_id == appointment_id,
                or_(AppointmentNotice.status == "failed", AppointmentNotice.delivery_status == "failed"),
            )
            .order_by(AppointmentNotice.id)
        )
        async with session_scope() as session:
            rows = (await session.execute(stmt)).scalars().all()
        return [
            {
                "id": row.id, "audience": row.audience, "recipient_name": row.recipient_name,
                "user_id": row.user_id, "phone": row.phone, "template_id": row.template_id,
            }
            for row in rows
        ]

    async def record_retries(self, appointment_id: int, attempts: list[tuple[int, dict]]) -> None:
        if not attempts:
            return
        async with session_scope() as session:
            for notice_id, notice in attempts:
                await session.execute(
                    update(AppointmentNotice)
                    .where(AppointmentNotice.id == notice_id, AppointmentNotice.appointment_id == appointment_id)
                    .values(
                        phone=notice.get("phone"),
                        template_id=notice.get("template_id"),
                        status=notice["status"],
                        reason=notice.get("reason"),
                        provider_message_id=notice.get("provider_message_id"),
                        wsp_message_id=notice.get("wsp_message_id"),
                        delivery_status="sent" if notice["status"] == "sent" else None,
                        delivered_at=None,
                        read_at=None,
                        created_at=func.now(),
                    )
                )

    async def record_delivery(
        self, *, provider_message_id: str | None, wsp_message_id: int | None, status: str, at: datetime | None,
    ) -> int:
        matches = []
        if provider_message_id:
            matches.append(AppointmentNotice.provider_message_id == provider_message_id)
        if wsp_message_id is not None:
            matches.append(AppointmentNotice.wsp_message_id == wsp_message_id)
        when = at or datetime.now(timezone.utc)
        rank = _DELIVERY_RANK[status]
        current_rank = case(
            *((AppointmentNotice.delivery_status == name, value) for name, value in _DELIVERY_RANK.items()),
            else_=0,
        )
        values: dict = {"delivery_status": status}
        if status in ("delivered", "read"):
            values["delivered_at"] = func.coalesce(AppointmentNotice.delivered_at, when)
        if status == "read":
            values["read_at"] = func.coalesce(AppointmentNotice.read_at, when)
        stmt = (
            update(AppointmentNotice)
            .where(or_(*matches), current_rank < rank)
            .values(**values)
        )
        async with session_scope() as session:
            result = await session.execute(stmt)
        return result.rowcount or 0


def _delivery_values(model, status: str, when: datetime) -> dict:
    values: dict = {"delivery_status": status}
    if status in ("delivered", "read"):
        values["delivered_at"] = func.coalesce(model.delivered_at, when)
    if status == "read":
        values["read_at"] = func.coalesce(model.read_at, when)
    return values


def _current_rank(model):
    return case(
        *((model.delivery_status == name, value) for name, value in _DELIVERY_RANK.items()),
        else_=0,
    )


class SqlAppointmentReminders:
    async def claim(self, event: CalendarEvent, offset_minutes: int) -> int | None:
        stmt = pg_insert(AppointmentReminder).values(
            calendar_event_id=event.id, offset_minutes=offset_minutes, starts_at=event.starts_at,
            appointment_id=event.appointment_id, event_summary=event.summary[:300], status="pending",
        ).on_conflict_do_update(
            index_elements=[
                AppointmentReminder.calendar_event_id, AppointmentReminder.offset_minutes,
                AppointmentReminder.starts_at,
            ],
            # Solo la retenida por un cambio sin confirmar vuelve a la cola;
            # cualquier otra ya decidió (salió, falló o no correspondía).
            set_={"status": "pending", "reason": None, "created_at": func.now()},
            where=(AppointmentReminder.status == "skipped") & (AppointmentReminder.reason == PENDING_REASON),
        ).returning(AppointmentReminder.id)
        async with session_scope() as session:
            return (await session.execute(stmt)).scalar_one_or_none()

    async def expire_stale(self, cutoff: datetime) -> int:
        async with session_scope() as session:
            result = await session.execute(
                update(AppointmentReminder)
                .where(AppointmentReminder.status == "pending", AppointmentReminder.created_at < cutoff)
                .values(status="failed", reason=STALE_REASON)
            )
        return result.rowcount or 0

    async def finish(self, reminder_id: int, result: dict) -> None:
        async with session_scope() as session:
            await session.execute(
                update(AppointmentReminder).where(AppointmentReminder.id == reminder_id).values(
                    status=result["status"], reason=result.get("reason"),
                    recipient_name=result.get("recipient_name") or "", phone=result.get("phone"),
                    template_id=result.get("template_id"),
                    provider_message_id=result.get("provider_message_id"),
                    delivery_status="sent" if result["status"] == "sent" else None,
                )
            )

    async def get(self, reminder_id: int) -> dict | None:
        async with session_scope() as session:
            row = await session.get(AppointmentReminder, reminder_id)
        if row is None:
            return None
        return {
            "id": row.id, "calendar_event_id": row.calendar_event_id, "offset_minutes": row.offset_minutes,
            "starts_at": row.starts_at, "appointment_id": row.appointment_id, "status": row.status,
        }

    async def reclaim_failed(self, reminder_id: int) -> bool:
        async with session_scope() as session:
            result = await session.execute(
                update(AppointmentReminder)
                .where(AppointmentReminder.id == reminder_id, AppointmentReminder.status == "failed")
                .values(status="pending", reason=None, created_at=func.now())
            )
        return bool(result.rowcount)

    async def history(self, *, page: int, page_size: int, status: str | None = None) -> tuple[list[dict], int]:
        conditions = [AppointmentReminder.status == status] if status else []
        stmt = (
            select(AppointmentReminder).where(*conditions).order_by(AppointmentReminder.id.desc())
            .offset((page - 1) * page_size).limit(page_size)
        )
        async with session_scope() as session:
            total = await session.scalar(select(func.count()).select_from(AppointmentReminder).where(*conditions))
            rows = (await session.execute(stmt)).scalars().all()
        return [
            {
                "id": row.id, "offset_minutes": row.offset_minutes, "starts_at": row.starts_at.isoformat(),
                "appointment_id": row.appointment_id, "event_summary": row.event_summary,
                "recipient_name": row.recipient_name, "status": row.status, "reason": row.reason,
                "delivery_status": row.delivery_status, "created_at": row.created_at.isoformat(),
            }
            for row in rows
        ], int(total or 0)

    async def record_delivery(self, *, provider_message_id: str, status: str, at: datetime | None) -> int:
        when = at or datetime.now(timezone.utc)
        stmt = (
            update(AppointmentReminder)
            .where(
                AppointmentReminder.provider_message_id == provider_message_id,
                _current_rank(AppointmentReminder) < _DELIVERY_RANK[status],
            )
            .values(**_delivery_values(AppointmentReminder, status, when))
        )
        async with session_scope() as session:
            result = await session.execute(stmt)
        return result.rowcount or 0
