"""Puertos de las citas en memoria, para probar los casos de uso sin base,
sin Google."""

from __future__ import annotations

import itertools
from datetime import timezone
from contextlib import asynccontextmanager
from dataclasses import dataclass, field

import pytest

from app.modules.appointments.domain.calendar_change import PENDING_REASON
from app.modules.appointments.domain.reminders import STALE_REASON
from app.db import uow
from app.modules.appointments.application import ports
from app.modules.appointments.application.ports import AppointmentPorts
from tests.permission_fakes import use_role_matrix


class FakeAppointments:
    def __init__(self) -> None:
        self.rows: dict[int, dict] = {}
        self.order: list[str] = []
        self._ids = itertools.count(41)

    async def add(self, values: dict) -> dict | None:
        request_id = values.get("client_request_id")
        # Como el índice único: mira las filas, no ``by_client_request``.
        if request_id is not None and any(row.get("client_request_id") == request_id for row in self.rows.values()):
            return None
        self.order.append("saved")
        appointment_id = next(self._ids)
        self.rows[appointment_id] = {
            "id": appointment_id, "created_by_name": "Asesor", "lead_owner_name": None,
            "calendar_event_id": None, "calendar_sync_error": None,
            "created_at": "2026-09-24T12:00:00Z", **values,
        }
        return dict(self.rows[appointment_id])

    async def get(self, appointment_id: int) -> dict | None:
        row = self.rows.get(appointment_id)
        return dict(row) if row else None

    async def get_many(self, appointment_ids: set[int]) -> dict[int, dict]:
        return {key: dict(row) for key, row in self.rows.items() if key in appointment_ids}

    async def flag_calendar_change(self, appointment_id: int, *, summary: str, starts_at, at) -> bool:
        row = self.rows[appointment_id]
        change = row.get("calendar_change")
        row["calendar_change"] = {
            "summary": summary, "starts_at": starts_at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "detected_at": at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        return change is None or change["summary"] != summary

    async def clear_calendar_change(self, appointment_id: int) -> None:
        self.rows[appointment_id]["calendar_change"] = None

    async def confirm_calendar_change(self, appointment_id: int, *, tratamiento: str, fecha, hora) -> dict | None:
        row = self.rows.get(appointment_id)
        if row is None or not row.get("calendar_change"):
            return None
        row.update(tratamiento=tratamiento, calendar_confirmed_summary=row["calendar_change"]["summary"], calendar_change=None)
        if fecha is not None and hora is not None:
            row.update(fecha=fecha.isoformat(), hora=hora)
        return dict(row)

    async def by_client_request(self, client_request_id: str) -> dict | None:
        found = [row for row in self.rows.values() if row.get("client_request_id") == client_request_id]
        return dict(found[0]) if found else None

    async def latest_real(self) -> dict | None:
        real =[row for row in self.rows.values() if not row.get("test_mode") and not row.get("dismissed_at")]
        return dict(real[-1]) if real else None

    async def set_dismissed(self, appointment_id: int, *, user_id: int | None, reason: str | None) -> dict | None:
        row = self.rows.get(appointment_id)
        if row is None:
            return None
        row.update(
            {"dismissed_at": "2026-11-14T15:00:00Z", "dismissed_by_user_id": user_id, "dismissed_reason": reason}
            if user_id is not None
            else {"dismissed_at": None, "dismissed_by_user_id": None, "dismissed_reason": None}
        )
        return dict(row)

    async def record_integrations(
        self, appointment_id: int, *,
        clear_calendar_sync_error: bool = False, clear_erp_sync_error: bool = False, **values,
    ) -> dict:
        row = self.rows[appointment_id]
        row.update({key: value for key, value in values.items() if value is not None})
        if clear_calendar_sync_error:
            row["calendar_sync_error"] = None
            row["calendar_event_missing_at"] = None
        if clear_erp_sync_error:
            row["erp_sync_error"] = None
        return dict(row)

    async def reschedule(self, appointment_id: int, *, fecha, hora: str) -> None:
        self.rows[appointment_id].update(fecha=fecha.isoformat(), hora=hora)

    async def synced_between(self, first, last) -> list[dict]:
        return [
            dict(row) for row in self.rows.values()
            if not row.get("test_mode") and not row.get("dismissed_at") and row.get("calendar_event_id")
            and row.get("status") in ("created", "created_with_errors") and not row.get("calendar_event_missing_at")
            and first.isoformat() <= row["fecha"] <= last.isoformat()
        ]

    async def flag_event_missing(self, appointment_id: int, *, at) -> bool:
        row = self.rows[appointment_id]
        if row.get("calendar_event_missing_at"):
            return False
        row["calendar_event_missing_at"] = at
        return True

    async def clear_event_missing(self, appointment_id: int) -> None:
        self.rows[appointment_id]["calendar_event_missing_at"] = None


@dataclass
class FakeCalendar:
    result: dict = field(default_factory=lambda: {
        "status": "not_configured", "event_id": None, "event_link": None, "error": None,
    })
    calls: list[dict] = field(default_factory=list)
    contents: list = field(default_factory=list)
    order: list[str] | None = None

    # Lo que devuelve Google Calendar al leer los eventos (None: sin conectar).
    events: list | None = None
    events_error: Exception | None = None
    reads: list[tuple] = field(default_factory=list)

    reused: list[bool] = field(default_factory=list)
    # Lo que responde Google al pedir un evento por id (falta: se borró).
    by_id: dict = field(default_factory=dict)
    lookups: list[str] = field(default_factory=list)

    async def find_event(self, event_id: str):
        self.lookups.append(event_id)
        if self.events_error is not None:
            raise self.events_error
        return self.by_id.get(event_id)

    async def upcoming_events(self, time_min, time_max):
        self.reads.append((time_min, time_max))
        if self.events_error is not None:
            raise self.events_error
        return None if self.events is None else list(self.events)

    async def create_event(self, appointment: dict, content, *, reuse_existing: bool = False) -> dict:
        self.reused.append(reuse_existing)
        self.calls.append(appointment)
        self.contents.append(content)
        if self.order is not None:
            self.order.append("calendar")
        return dict(self.result)


@dataclass
class FakeErp:
    """El ERP del negocio. Apagado por defecto: las citas de los demás tests
    no lo tocan."""

    is_active: bool = False
    result: dict = field(default_factory=lambda: {
        "status": "synced", "erp_appointment_id": "erp-1",
        "erp_link": "https://erp.example/appointments/erp-1", "error": None,
    })
    pushed: list[dict] = field(default_factory=list)
    saved: list[dict] = field(default_factory=list)
    pings: list[tuple] = field(default_factory=list)
    stored: dict = field(default_factory=lambda: {
        "enabled": False, "url": "", "token_configured": False, "catalog_connected": True,
    })
    save_error: Exception | None = None
    order: list[str] | None = None

    async def active(self) -> bool:
        return self.is_active

    async def config(self) -> dict:
        return dict(self.stored)

    async def save_config(self, *, enabled: bool, url: str, token: str | None) -> None:
        if self.save_error is not None:
            raise self.save_error
        self.saved.append({"enabled": enabled, "url": url, "token": token})
        self.stored.update(enabled=enabled, url=url)
        if token is not None:
            self.stored["token_configured"] = True

    async def external_id(self, appointment_id: int) -> str:
        return f"negocio:{appointment_id}"

    async def push(self, form: dict, receipt) -> dict:
        self.pushed.append({"form": form, "receipt": receipt})
        if self.order is not None:
            self.order.append("erp")
        return dict(self.result)

    async def ping(self, url: str | None, token: str | None) -> dict:
        self.pings.append((url, token))
        return {"ok": True, "error": None}


@dataclass
class FakeCatalog:
    """Paquetes por nombre de servicio (en minúsculas)."""

    by_service: dict[str, list[dict]] = field(default_factory=dict)

    async def packages(self, service_name: str) -> list[dict]:
        return [dict(package) for package in self.by_service.get(service_name.strip().casefold(), [])]


@dataclass
class FakeReceipts:
    files: dict[str, object] = field(default_factory=dict)
    fail: bool = False

    async def save(self, receipt) -> str | None:
        if self.fail:
            return None
        url = f"/media/comprobante-{len(self.files) + 1}"
        self.files[url] = receipt
        return url

    async def load(self, url: str, filename: str | None):
        return self.files.get(url)


@dataclass
class FakeLeads:
    identities: dict[str, str] = field(default_factory=dict)
    tails: dict[str, str] = field(default_factory=dict)
    tail_lookups: list[str] = field(default_factory=list)
    existing: set[str] = field(default_factory=set)
    registered: list[dict] = field(default_factory=list)
    snapshots: dict[str, dict] = field(default_factory=dict)
    # Cola -> leads sin teléfono cuyo cliente escribió ese número en el chat.
    chat_mentions: dict[str, list[str]] = field(default_factory=dict)
    created: list[dict] = field(default_factory=list)
    create_error: Exception | None = None

    async def snapshot(self, lead_id: str) -> dict | None:
        return self.snapshots.get(lead_id)

    async def by_whatsapp_identity(self, e164: str) -> str | None:
        return self.identities.get(e164)

    async def by_phone_tail(self, tail: str) -> list[str]:
        self.tail_lookups.append(tail)
        found = self.tails.get(tail)
        return [found] if isinstance(found, str) else list(found or [])

    async def by_phone_in_chat(self, tail: str) -> list[str]:
        return list(self.chat_mentions.get(tail, []))

    async def exists(self, lead_id: str) -> bool:
        return lead_id in self.existing

    async def create(self, *, phone: str, name: str, actor_user_id: int, seller_name: str) -> str:
        if self.create_error is not None:
            raise self.create_error
        lead_id = f"lead-nuevo-{len(self.created) + 1}"
        self.created.append({"phone": phone, "name": name, "actor_user_id": actor_user_id, "seller_name": seller_name})
        self.existing.add(lead_id)
        self.identities[phone] = lead_id
        return lead_id

    async def register(self, lead_id: str, **values) -> None:
        self.registered.append({"lead_id": lead_id, **values})

    moved: list[dict] = field(default_factory=list)
    withdrawn: list[tuple[str, int]] = field(default_factory=list)

    async def move_next_appointment(self, lead_id: str, **values) -> None:
        self.moved.append({"lead_id": lead_id, **values})

    async def withdraw_conversion(self, lead_id: str, appointment_id: int) -> None:
        self.withdrawn.append((lead_id, appointment_id))


@dataclass
class FakeMessenger:
    sent: list[dict] = field(default_factory=list)
    to_phones: list[dict] = field(default_factory=list)
    error: Exception | None = None
    failing_phones: set[str] = field(default_factory=set)
    from_sender: list[dict] = field(default_factory=list)

    async def send_to_lead(self, **values) -> int | None:
        if self.error is not None:
            raise self.error
        self.sent.append(values)
        return 9000 + len(self.sent)

    async def send_to_phone(
        self, *, phone: str, template: dict, parameters: list[str], sender: str | None = None,
    ) -> str | None:
        if phone in self.failing_phones and self.error is not None:
            raise self.error
        sent = {"phone": phone, "template_id": template["id"], "parameters": parameters}
        self.to_phones.append({**sent, "sender": sender} if sender else sent)
        return f"wamid.{phone}"

    async def send_to_lead_from(
        self, *, chat_id: str, template: dict, parameters: list[str], sender: str,
    ) -> str | None:
        if self.error is not None:
            raise self.error
        self.from_sender.append({
            "chat_id": chat_id, "template_id": template["id"], "parameters": parameters, "sender": sender,
        })
        return f"wamid.lead.{chat_id}"


@dataclass
class FakeStaff:
    team: list[dict] = field(default_factory=list)
    asked: list[str] = field(default_factory=list)

    emails: dict[str, str] = field(default_factory=dict)
    fallback_emails: dict[int, str] = field(default_factory=dict)

    async def recipients(self, seller_name: str, seller_user_id: int | None = None) -> list[dict]:
        self.asked.append(seller_name)
        return list(self.team)

    async def email_for(
        self, seller_name: str, fallback_user_id: int | None, *, seller_user_id: int | None = None,
    ) -> str | None:
        return self.emails.get(seller_name) or self.fallback_emails.get(fallback_user_id)


@dataclass
class FakeNotices:
    rows: list[dict] = field(default_factory=list)
    deliveries: list[dict] = field(default_factory=list)

    async def record(self, appointment_id: int, notices: list[dict]) -> None:
        for notice in notices:
            self.rows.append({"id": len(self.rows) + 1, "appointment_id": appointment_id, **notice})

    async def failed(self, appointment_id: int) -> list[dict]:
        return [
            dict(row) for row in self.rows
            if row["appointment_id"] == appointment_id
            and (row["status"] == "failed" or row.get("delivery_status") == "failed")
        ]

    async def record_retries(self, appointment_id: int, attempts: list[tuple[int, dict]]) -> None:
        for notice_id, notice in attempts:
            index = next(i for i, row in enumerate(self.rows) if row["id"] == notice_id)
            self.rows[index] = {"id": notice_id, "appointment_id": appointment_id, **notice}

    async def record_delivery(self, **values) -> int:
        self.deliveries.append(values)
        return 1


@dataclass
class FakeSenders:
    available: list[dict] = field(default_factory=lambda: [
        {"id": "CRM_ID", "display_phone_number": "+51 900 000 000", "verified_name": "Clínica",
         "waba_id": "WABA_ID", "is_crm": True},
        {"id": "AVISOS_ID", "display_phone_number": "+51 900 000 999", "verified_name": "Clínica avisos",
         "waba_id": "WABA_ID", "is_crm": False},
    ])
    # Números de otras WABA del portfolio (la propia del número de avisos).
    accounts: dict[str, list[dict]] = field(default_factory=dict)
    # Plantillas en Meta de cada WABA: {name, language, status}.
    account_templates: dict[str, list[dict]] = field(default_factory=dict)
    registered: list[str] = field(default_factory=list)
    registered_accounts: list[str | None] = field(default_factory=list)
    unregistered: list[str] = field(default_factory=list)
    signups: list[dict] = field(default_factory=list)
    signup_error: Exception | None = None
    signup_account: str | None = None
    copies: list[tuple[str, str]] = field(default_factory=list)
    copy_error: Exception | None = None

    async def numbers(self, extra_waba_id: str | None = None) -> list[dict]:
        return list(self.available) + list(self.accounts.get(extra_waba_id or "", []))

    async def account_name(self, waba_id: str) -> str:
        return f"Cuenta {waba_id}"

    async def register(self, phone_number_id: str, waba_id: str | None = None) -> None:
        self.registered.append(phone_number_id)
        self.registered_accounts.append(waba_id)

    async def unregister(self, phone_number_id: str) -> None:
        self.unregistered.append(phone_number_id)

    async def complete_signup(
        self, code: str, waba_id: str, phone_number_id: str | None, *, mode: str = "business_app",
    ) -> dict[str, str]:
        self.signups.append({"code": code, "waba_id": waba_id, "phone_number_id": phone_number_id, "mode": mode})
        if self.signup_error is not None:
            raise self.signup_error
        return {"phone_number_id": phone_number_id or "AVISOS_ID", "waba_id": self.signup_account or waba_id}

    async def templates(self, waba_id: str) -> list[dict]:
        return list(self.account_templates.get(waba_id, []))

    async def copy_template(self, meta_template_id: str, waba_id: str) -> None:
        if self.copy_error is not None:
            raise self.copy_error
        self.copies.append((meta_template_id, waba_id))


@dataclass
class FakeReminders:
    rows: list[dict] = field(default_factory=list)
    deliveries: list[dict] = field(default_factory=list)

    async def claim(self, event, offset_minutes: int) -> int | None:
        key = (event.id, offset_minutes, event.starts_at)
        existing = next((row for row in self.rows if row["key"] == key), None)
        if existing is not None:
            if existing["status"] == "skipped" and existing.get("reason") == PENDING_REASON:
                existing.update(status="pending", reason=None)
                return existing["id"]
            return None
        self.rows.append({
            "id": len(self.rows) + 1, "key": key, "offset_minutes": offset_minutes,
            "appointment_id": event.appointment_id, "event_summary": event.summary, "status": "pending",
        })
        return len(self.rows)

    async def finish(self, reminder_id: int, result: dict) -> None:
        self.rows[reminder_id - 1].update(result)

    async def expire_stale(self, cutoff) -> int:
        stale = [row for row in self.rows if row["status"] == "pending" and row.get("created_at", cutoff) < cutoff]
        for row in stale:
            row.update(status="failed", reason=STALE_REASON)
        return len(stale)

    async def get(self, reminder_id: int) -> dict | None:
        if not 0 < reminder_id <= len(self.rows):
            return None
        row = self.rows[reminder_id - 1]
        event_id, _offset, starts_at = row["key"]
        return {**row, "calendar_event_id": event_id, "starts_at": starts_at}

    async def reclaim_failed(self, reminder_id: int) -> bool:
        row = self.rows[reminder_id - 1]
        if row["status"] != "failed":
            return False
        row.update(status="pending", reason=None)
        return True

    async def history(self, *, page: int, page_size: int, status: str | None = None) -> tuple[list[dict], int]:
        rows = [row for row in reversed(self.rows) if status is None or row["status"] == status]
        return rows[(page - 1) * page_size:page * page_size], len(rows)

    async def record_delivery(self, **values) -> int:
        self.deliveries.append(values)
        return sum(1 for row in self.rows if row.get("provider_message_id") == values["provider_message_id"])


@dataclass
class AppointmentWorld:
    repository: FakeAppointments
    calendar: FakeCalendar
    leads: FakeLeads
    published: list
    messenger: FakeMessenger = field(default_factory=FakeMessenger)
    staff: FakeStaff = field(default_factory=FakeStaff)
    notices: FakeNotices = field(default_factory=FakeNotices)
    senders: FakeSenders = field(default_factory=FakeSenders)
    reminders: FakeReminders = field(default_factory=FakeReminders)
    erp: FakeErp = field(default_factory=FakeErp)
    catalog: FakeCatalog = field(default_factory=FakeCatalog)
    receipts: FakeReceipts = field(default_factory=FakeReceipts)

    def of(self, event_type):
        return [event for event in self.published if isinstance(event, event_type)]


class _FakeSession:
    @asynccontextmanager
    async def begin(self):
        yield self

    async def close(self) -> None:
        return None


@pytest.fixture
def in_memory_appointments(monkeypatch) -> AppointmentWorld:
    from unittest.mock import AsyncMock
    from app.modules.leads import visibility

    # El negocio del doble usa la visibilidad por defecto; no lee PostgreSQL.
    use_role_matrix(monkeypatch)
    repository = FakeAppointments()
    world = AppointmentWorld(
        repository=repository,
        calendar=FakeCalendar(order=repository.order),
        leads=FakeLeads(),
        published=[],
        erp=FakeErp(order=repository.order),
    )
    monkeypatch.setattr(ports, "_ports", AppointmentPorts(
        repository=world.repository, calendar=world.calendar, leads=world.leads,
        messenger=world.messenger, staff=world.staff, notices=world.notices, senders=world.senders,
        reminders=world.reminders,
        erp=world.erp, catalog=world.catalog, receipts=world.receipts,
    ))
    monkeypatch.setattr(uow, "get_sessionmaker", lambda: _FakeSession)

    async def record(pending):
        world.published.extend(pending)

    async def nothing(_events):
        return None

    monkeypatch.setattr(uow, "dispatch_in_transaction", record)
    monkeypatch.setattr(uow, "dispatch_after_commit", nothing)
    return world
