"""Los recordatorios de cita: se leen de Google Calendar y salen desde el
número de avisos un día, cinco horas, una hora antes (o lo que configure el
negocio), una sola vez por evento, anticipación y hora de inicio."""

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest

from app.modules.appointments.application import calendar_changes, calendar_template, commands, notice, reminders
from app.modules.appointments.domain.errors import (
    CalendarUnavailable,
    NoticeNotSent,
    ReminderNotFound,
    ReminderNotRetryable,
)
from app.modules.appointments.domain.events import AppointmentRemindersBlocked
from app.modules.appointments.domain.notice import InvalidNotice
from app.modules.appointments.domain.reminders import (
    STALE_REASON,
    CalendarEvent,
    Reminder,
    describe_offset,
    due_reminders,
    extract_phone,
    ParsedSummary,
    parse_hours,
    parse_manual_summary,
    parse_reminders,
    service_from_summary,
    when_text,
)
from tests.appointment_fakes import in_memory_appointments  # noqa: F401

LIMA = ZoneInfo("America/Lima")
REMINDER = {
    "id": 21, "name": "recordatorio_cita", "content": "Hola {{1}}, te esperamos el {{2}} a las {{3}}",
    "template_type": "official", "official_status": "APPROVED", "visibility": "global", "is_active": True,
    "official_header_type": None, "official_name": "recordatorio_cita", "official_language": "es",
    "meta_template_id": "META_21", "official_parameter_values": ["Ana", "JUEVES 1 de Enero", "10:00 Am"],
}
PERSONAL = {**REMINDER, "id": 22, "visibility": "personal"}
FIELDS = ["{nombre_completo}", "{fecha_larga}", "{hora_12h}"]
# Una muestra del catálogo real de DermicaPro (2026-12-02): la mayoría de los
# nombres lleva un guion dentro.
CATALOG = (
    "HIFU 12D", "HIFU 12D - Abdomen", "HIFU 12D - Rostro + Papada", "HIFU 12D - Rostro + Papada + Cuello",
    "Botox - 2 Zonas", "BOTOX", "Limpieza Facial Premium - 1 Persona", "Depilación Láser Tridiodo - Axilas",
    "Depilación Láser Tridiodo - Medio Brazo", "Amber Glow",
)


@pytest.fixture
def stored(monkeypatch, in_memory_appointments):
    values: dict[str, str] = {"appointment_notice_phone_number_id": "AVISOS_ID"}

    async def update(new_values):
        values.update(new_values)

    def read(keys):
        return {key: values.get(key, "") for key in keys}

    for module in (notice, reminders):
        monkeypatch.setattr(module, "get_effective_many", AsyncMock(side_effect=read))
        monkeypatch.setattr(module, "list_templates", AsyncMock(return_value=[REMINDER, PERSONAL]))
    monkeypatch.setattr(notice, "update_settings", AsyncMock(side_effect=update))
    monkeypatch.setattr(reminders, "update_settings", AsyncMock(side_effect=update))
    monkeypatch.setattr(notice, "list_definitions", AsyncMock(return_value=[]))
    monkeypatch.setattr(calendar_template, "get_effective_many", AsyncMock(side_effect=read))
    monkeypatch.setattr(calendar_template, "list_definitions", AsyncMock(return_value=[]))
    monkeypatch.setattr(calendar_changes, "business_timezone", AsyncMock(return_value=LIMA))
    for module in (commands, reminders):
        monkeypatch.setattr(module, "effective_country_code", AsyncMock(return_value="51"))
    monkeypatch.setattr(reminders, "list_lead_services", AsyncMock(return_value=[{"name": name} for name in CATALOG]))
    monkeypatch.setattr(reminders, "list_seller_names", AsyncMock(return_value=()))
    return values


def _at(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=LIMA)


def _event(**values) -> CalendarEvent:
    base = {
        "id": "evt-1", "starts_at": _at(10, 15), "ends_at": _at(10, 16), "summary": "Limpieza facial",
        "created_at": _at(1, 9), "appointment_id": None,
    }
    return CalendarEvent(**{**base, **values})


async def _configure(stored_values, *, manual=False, offsets=(1440, 300, 60), hours=None):
    await reminders.save_settings(
        include_manual_events=manual,
        hours=hours,
        reminders=[
            {"offset_minutes": offset, "enabled": True, "template_id": 21, "parameters": FIELDS} for offset in offsets
        ],
        user_id=1,
    )


async def _appointment(world, **values) -> int:
    row = await world.repository.add({
        "created_by_user_id": 1, "lead_id": "lead-1", "nombre_completo": "AYME", "telefono": "987654321",
        "tratamiento": "Limpieza facial", "fecha": "2026-12-09", "hora": "10:00", "duration_minutes": 60,
        "dni": "", "detalle": "", "vendedor": "Grecia", "adelanto": 0, "custom_fields": {}, "test_mode": False,
        "status": "created", **values,
    })
    return row["id"]


# --- Reglas -----------------------------------------------------------------


def test_without_configuration_there_are_three_reminders_switched_off():
    assert parse_reminders("") == (Reminder(1440), Reminder(300), Reminder(60))
    assert parse_reminders("no es json") == (Reminder(1440), Reminder(300), Reminder(60))
    assert describe_offset(1440) == "1 día"
    assert describe_offset(90) == "1 hora y 30 minutos"
    assert describe_offset(2 * 1440 + 300) == "2 días y 5 horas"


def test_a_reminder_is_due_from_its_time_until_its_margin_passes():
    day_before = (Reminder(1440, True, 21),)
    event = _event()
    assert due_reminders(day_before, event, _at(9, 14, 59)) == []
    assert due_reminders(day_before, event, _at(9, 15)) == list(day_before)
    # Un día antes tiene seis horas de margen (worker caído, Google lento)…
    assert due_reminders(day_before, event, _at(9, 20, 59)) == list(day_before)
    # …pero no le dice "falta un día" a quien tiene la cita en quince horas.
    assert due_reminders(day_before, event, _at(9, 21)) == []
    hour_before = (Reminder(60, True, 21),)
    assert due_reminders(hour_before, event, _at(10, 14, 14)) == list(hour_before)
    assert due_reminders(hour_before, event, _at(10, 14, 15)) == []


def test_an_event_created_after_its_reminder_time_does_not_get_it():
    # Agendada a veinte horas: el "falta un día" llegaría justo después de la
    # confirmación de la cita.
    event = _event(created_at=_at(9, 19))
    assert due_reminders((Reminder(1440, True, 21),), event, _at(9, 19, 1)) == []
    assert due_reminders((Reminder(300, True, 21),), event, _at(10, 10)) == [Reminder(300, True, 21)]


def test_switched_off_or_unconfigured_reminders_never_go_out():
    event = _event()
    assert due_reminders((Reminder(1440, False, 21), Reminder(1440, True, None)), event, _at(9, 15)) == []


def test_the_phone_of_a_manual_event_prefers_the_labelled_line():
    assert extract_phone("DNI 45678912\nTeléfono: +51 987 654 321") == "+51 987 654 321"
    assert extract_phone("Paciente nueva", "", "Ana 987-654-321") == "987-654-321"
    assert extract_phone("Cel. 987654321") == "987654321"
    assert extract_phone("Sin datos", "Sala 2") is None


# --- Configuración --------------------------------------------------------


async def test_reminders_are_saved_sorted_and_validated(stored, in_memory_appointments):
    result = await reminders.save_settings(
        include_manual_events=True,
        reminders=[
            {"offset_minutes": 60, "enabled": True, "template_id": 21, "parameters": FIELDS},
            {"offset_minutes": 1440, "enabled": False, "template_id": None, "parameters": []},
        ],
        user_id=1,
    )
    assert [item["offset_minutes"] for item in result["reminders"]] == [1440, 60]
    assert result["include_manual_events"] is True
    assert result["sender_ready"] is True
    assert result["calendar_ready"] is False
    assert [item["id"] for item in result["templates"]] == [21]

    with pytest.raises(InvalidNotice, match="dos recordatorios 1 hora"):
        await reminders.save_settings(include_manual_events=False, reminders=[
            {"offset_minutes": 60, "enabled": False}, {"offset_minutes": 60, "enabled": False},
        ], user_id=1)
    with pytest.raises(InvalidNotice, match="entre 15 minutos y 7 días"):
        await reminders.save_settings(include_manual_events=False, reminders=[
            {"offset_minutes": 5, "enabled": False},
        ], user_id=1)
    with pytest.raises(InvalidNotice, match="plantilla oficial aprobada"):
        await reminders.save_settings(include_manual_events=False, reminders=[
            {"offset_minutes": 60, "enabled": True, "template_id": 22, "parameters": FIELDS},
        ], user_id=1)
    with pytest.raises(InvalidNotice, match="3 variable"):
        await reminders.save_settings(include_manual_events=False, reminders=[
            {"offset_minutes": 60, "enabled": True, "template_id": 21, "parameters": FIELDS[:2]},
        ], user_id=1)


async def test_the_notice_number_copies_the_reminder_templates_too(stored, in_memory_appointments):
    await _configure(stored, offsets=(60,))
    assert await notice._notice_templates(1) == [("reminder", REMINDER)]


# --- Envío ------------------------------------------------------------------


async def test_a_crm_appointment_is_reminded_at_the_time_it_has_in_the_calendar(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored)
    appointment_id = await _appointment(world)
    # La cita se cargó para el 9 a las 10:00 y en el calendario la movieron al 10 a las 15:00.
    world.calendar.events = [_event(appointment_id=appointment_id)]

    assert await reminders.send_due_reminders(_at(9, 15, 30)) == {"sent": 1}
    assert world.messenger.from_sender == [{
        "chat_id": "lead-1", "template_id": 21, "sender": "AVISOS_ID",
        "parameters": ["AYME", "JUEVES 10 de Diciembre", "03:00 Pm"],
    }]
    [row] = world.reminders.rows
    assert (row["offset_minutes"], row["status"], row["provider_message_id"]) == (1440, "sent", "wamid.lead.lead-1")
    # El calendario se lee hasta la anticipación más larga.
    # …y dos días más, para avisar a tiempo una cita cambiada en el calendario.
    assert world.calendar.reads[-1][1] - world.calendar.reads[-1][0] == timedelta(days=3)

    # La pasada siguiente no lo repite.
    assert await reminders.send_due_reminders(_at(9, 15, 31)) == {}
    assert len(world.messenger.from_sender) == 1

    # Movida de nuevo: la hora nueva tiene su propio recordatorio.
    world.calendar.events = [_event(appointment_id=appointment_id, starts_at=_at(10, 18), ends_at=_at(10, 19))]
    assert await reminders.send_due_reminders(_at(9, 18)) == {"sent": 1}


async def test_every_configured_reminder_goes_out_once(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored)
    world.calendar.events = [_event(appointment_id=await _appointment(world))]
    for now in (_at(9, 15), _at(9, 15, 1), _at(10, 10), _at(10, 14), _at(10, 14, 5)):
        await reminders.send_due_reminders(now)
    assert [row["offset_minutes"] for row in world.reminders.rows] == [1440, 300, 60]
    assert len(world.messenger.from_sender) == 3


async def test_a_crm_appointment_without_lead_goes_to_its_phone(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.calendar.events = [_event(appointment_id=await _appointment(world, lead_id=None))]
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 1}
    assert world.messenger.to_phones == [{
        "phone": "51987654321", "template_id": 21, "sender": "AVISOS_ID",
        "parameters": ["AYME", "JUEVES 10 de Diciembre", "03:00 Pm"],
    }]


async def test_test_and_dismissed_appointments_are_never_reminded(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    test_id = await _appointment(world, test_mode=True)
    dismissed_id = await _appointment(world)
    await world.repository.set_dismissed(dismissed_id, user_id=1, reason="prueba")
    world.calendar.events = [
        _event(id="a", appointment_id=test_id), _event(id="b", appointment_id=dismissed_id),
    ]
    assert await reminders.send_due_reminders(_at(10, 14)) == {}
    assert world.reminders.rows == []


async def test_manual_events_need_the_setting_and_a_phone(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.calendar.events = [
        _event(id="con-telefono", description="Teléfono: 987 654 321"),
        _event(id="sin-telefono", description="Reunión de equipo"),
    ]
    assert await reminders.send_due_reminders(_at(10, 14)) == {}

    await _configure(stored, manual=True, offsets=(60,))
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 1, "skipped": 1}
    assert world.messenger.to_phones[0]["phone"] == "51987654321"
    assert world.messenger.to_phones[0]["parameters"] == ["-", "JUEVES 10 de Diciembre", "03:00 Pm"]
    skipped = next(row for row in world.reminders.rows if row["status"] == "skipped")
    assert skipped["reason"] == "El evento no trae un teléfono"


async def test_a_manual_event_of_a_known_lead_goes_with_its_name(stored, in_memory_appointments):
    world = in_memory_appointments
    world.leads.identities["51987654321"] = "lead-9"
    world.leads.snapshots["lead-9"] = {"nombre": "Rosa"}
    await _configure(stored, manual=True, offsets=(60,))
    world.calendar.events = [_event(description="Cel: 987654321")]
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 1}
    assert world.messenger.from_sender[0]["chat_id"] == "lead-9"
    assert world.messenger.from_sender[0]["parameters"][0] == "Rosa"


async def test_without_the_notice_number_or_the_calendar_nothing_goes_out(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.calendar.events = [_event(appointment_id=await _appointment(world))]
    stored["appointment_notice_phone_number_id"] = ""
    assert await reminders.send_due_reminders(_at(10, 14)) == {}
    assert world.calendar.reads == []

    stored["appointment_notice_phone_number_id"] = "AVISOS_ID"
    world.calendar.events_error = CalendarUnavailable("Google respondió 401")
    assert await reminders.send_due_reminders(_at(10, 14)) == {}
    assert world.reminders.rows == []
    # Antes solo quedaba en el log: ahora los admins se enteran de cada causa.
    assert [event.cause for event in world.of(AppointmentRemindersBlocked)] == ["sender", "calendar"]

    world.calendar.events_error = None
    world.calendar.events = None
    assert await reminders.send_due_reminders(_at(10, 14)) == {}
    assert "no está conectado" in world.of(AppointmentRemindersBlocked)[-1].text


async def test_a_reminder_cut_in_the_middle_ends_failed_not_pending_forever(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.reminders.rows.append({
        "id": 1, "key": ("viejo", 60, _at(9, 10)), "offset_minutes": 60, "status": "pending",
        "created_at": _at(10, 13, 30),
    })
    world.calendar.events = []
    await reminders.send_due_reminders(_at(10, 14))
    [row] = world.reminders.rows
    assert (row["status"], row["reason"]) == ("failed", STALE_REASON)


async def test_one_broken_event_does_not_stop_the_others(stored, monkeypatch, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.calendar.events = [
        _event(id="roto", appointment_id=await _appointment(world)),
        _event(id="bien", appointment_id=await _appointment(world, lead_id=None)),
    ]
    original = reminders._target

    async def target(event, **values):
        if event.id == "roto":
            raise RuntimeError("la base se cayó")
        return await original(event, **values)

    monkeypatch.setattr(reminders, "_target", target)
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 1}


async def test_a_failed_send_is_recorded_and_the_pass_goes_on(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.messenger.error = NoticeNotSent("Meta rechazó la plantilla")
    world.calendar.events = [
        _event(id="a", appointment_id=await _appointment(world)),
        _event(id="b", appointment_id=await _appointment(world, lead_id=None)),
    ]
    assert await reminders.send_due_reminders(_at(10, 14)) == {"failed": 1, "sent": 1}
    failed = next(row for row in world.reminders.rows if row["status"] == "failed")
    assert failed["reason"] == "Meta rechazó la plantilla"


async def test_meta_statuses_reach_the_reminder(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.calendar.events = [_event(appointment_id=await _appointment(world))]
    await reminders.send_due_reminders(_at(10, 14))
    assert await notice.record_notice_delivery(
        provider_message_id="wamid.lead.lead-1", wsp_message_id=None, status="read", at=None,
    ) == 2  # el doble de avisos siempre cuenta uno
    assert world.reminders.deliveries == [{"provider_message_id": "wamid.lead.lead-1", "status": "read", "at": None}]


def test_utc_and_business_time_compare_as_the_same_instant():
    event = _event()
    utc_now = _at(10, 14).astimezone(timezone.utc)
    assert due_reminders((Reminder(60, True, 21),), event, utc_now) == [Reminder(60, True, 21)]


# --- Horario de las citas ---------------------------------------------------


def test_the_hours_cover_both_ends_and_unreadable_means_all_day():
    hours = parse_hours("09:00-19:00")
    assert hours.covers(_at(10, 9)) and hours.covers(_at(10, 19))
    assert not hours.covers(_at(10, 8, 59)) and not hours.covers(_at(10, 19, 1))
    assert parse_hours("") is None
    assert parse_hours("19:00-09:00") is None
    assert parse_hours("9-19") is None


async def test_only_appointments_inside_the_hours_are_reminded(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,), hours={"start": "09:00", "end": "19:00"})
    assert stored["appointment_reminders_hours"] == "09:00-19:00"
    world.calendar.events = [
        _event(id="tarde", appointment_id=await _appointment(world)),
        _event(id="noche", appointment_id=await _appointment(world), starts_at=_at(10, 20), ends_at=_at(10, 21)),
    ]
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 1}
    # La de las 20:00 se omite sin dejar registro.
    assert await reminders.send_due_reminders(_at(10, 19)) == {}
    assert [row["key"][0] for row in world.reminders.rows] == ["tarde"]


async def test_the_hours_are_shown_and_can_be_removed(stored, in_memory_appointments):
    result = await reminders.save_settings(
        include_manual_events=False, reminders=[], user_id=1, hours={"start": "08:30", "end": "20:00"},
    )
    assert result["hours"] == {"start": "08:30", "end": "20:00"}
    result = await reminders.save_settings(include_manual_events=False, reminders=[], user_id=1, hours=None)
    assert result["hours"] is None
    assert stored["appointment_reminders_hours"] == ""
    with pytest.raises(InvalidNotice, match="de una hora a otra más tarde"):
        await reminders.save_settings(
            include_manual_events=False, reminders=[], user_id=1, hours={"start": "19:00", "end": "09:00"},
        )


# --- Cuándo y cuánto falta: una plantilla para todos los recordatorios ------

DYNAMIC = ["{nombre_completo}", "{cuando}", "{hora_12h}", "{tiempo_faltante}"]
DYNAMIC_TEMPLATE = {
    **REMINDER, "id": 23, "content": "Hola {{1}}, tu cita es {{2}} a las {{3}}. Tu cita es en aproximadamente {{4}}.",
    "official_parameter_values": ["Ana", "mañana", "05:00 Pm", "1 día"],
}


def test_when_is_said_from_today():
    assert when_text(_at(10, 17), _at(10, 8)) == "hoy"
    assert when_text(_at(10, 17), _at(9, 17)) == "mañana"
    assert when_text(_at(6, 17), _at(4, 9)) == "el domingo 6 de diciembre"
    # Las 23:00 en Lima ya son el día siguiente en UTC: cuenta el día del negocio.
    assert when_text(_at(10, 17), _at(9, 23).astimezone(timezone.utc)) == "mañana"


async def test_one_template_says_when_and_how_long_for_every_reminder(stored, monkeypatch, in_memory_appointments):
    world = in_memory_appointments
    for module in (notice, reminders):
        monkeypatch.setattr(module, "list_templates", AsyncMock(return_value=[REMINDER, DYNAMIC_TEMPLATE]))
    await reminders.save_settings(
        include_manual_events=False, user_id=1,
        reminders=[
            {"offset_minutes": offset, "enabled": True, "template_id": 23, "parameters": DYNAMIC}
            for offset in (1440, 180, 60)
        ],
    )
    world.calendar.events = [_event(appointment_id=await _appointment(world), starts_at=_at(10, 17), ends_at=_at(10, 18))]
    for now in (_at(9, 17), _at(10, 14), _at(10, 16)):
        await reminders.send_due_reminders(now)
    assert [item["parameters"] for item in world.messenger.from_sender] == [
        ["AYME", "mañana", "05:00 Pm", "1 día"],
        ["AYME", "hoy", "05:00 Pm", "3 horas"],
        ["AYME", "hoy", "05:00 Pm", "1 hora"],
    ]


async def test_the_builder_offers_the_reminder_fields_with_a_sample(stored, in_memory_appointments):
    await _appointment(in_memory_appointments)
    result = await reminders.get_settings(1)
    assert [item["key"] for item in result["fields"] if item["group"] == "recordatorio"] == ["cuando", "tiempo_faltante"]
    assert result["preview"]["values"]["cuando"] == "mañana"
    assert result["preview"]["values"]["tiempo_faltante"] == "1 día"


async def test_the_history_comes_one_page_at_a_time(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored)
    world.calendar.events = [_event(appointment_id=await _appointment(world))]
    for now in (_at(9, 15), _at(10, 10), _at(10, 14)):
        await reminders.send_due_reminders(now)
    first = await reminders.history(page=1, page_size=2)
    assert (first["total"], first["page"], first["page_size"]) == (3, 1, 2)
    # El más nuevo primero: el de una hora antes salió último.
    assert [item["offset_minutes"] for item in first["items"]] == [60, 300]
    second = await reminders.history(page=2, page_size=2)
    assert [item["offset_minutes"] for item in second["items"]] == [1440]
    # Una página fuera de rango o un tamaño exagerado no rompen nada.
    assert (await reminders.history(page=0, page_size=500))["page_size"] == reminders.MAX_HISTORY_PAGE_SIZE


@pytest.mark.parametrize(("summary", "names", "service"), [
    # El caso que llegó a una paciente (2026-11-28).
    ("CONTROL Hifu12D 30/10 - Lucía Ramos Vega", ("Lucía Ramos Vega",), "CONTROL Hifu12D"),
    # Sin tildes ni mayúsculas en el lead, igual se reconoce.
    ("CONTROL Hifu12D 30/10 - Lucía Ramos Vega", ("lucia ramos vega",), "CONTROL Hifu12D"),
    ("Botox 2-3 zonas | Ana Pérez | Cel: 987 654 321", ("Ana Pérez",), "Botox 2-3 zonas"),
    ("Anti-age (987654321) 01-12-2026", (), "Anti-age"),
    ("Peeling · ROSA", ("Rosa",), "Peeling"),
    ("Limpieza facial", (), "Limpieza facial"),
    # Quién atiende, entre paréntesis y en mayúsculas.
    ("Hifu12D (DIEGO) 30/10 - Rosa", ("Rosa",), "Hifu12D"),
    ("(DRA. ANA) Botox", (), "Botox"),
    ("Botox (2 zonas) (retoque)", (), "Botox (2 zonas) (retoque)"),
    # El formato acordado: el tratamiento después del último guion.
    ("Rosa Díaz - 30/10 - Botox full face", ("Rosa Díaz",), "Botox full face"),
    ("ROSA (DIEGO) - Hifu12D", (), "Hifu12D"),
    ("Rosa -Botox", (), "Botox"),
    # Del formato viejo, con el nombre al final, vale la parte anterior.
    ("Botox - Hifu 12D - Rosa", ("Rosa",), "Hifu 12D"),
    # Varios tratamientos en una parte, con fechas en medio.
    ("CONTROL HIFU Y BOTOX", (), "CONTROL HIFU Y BOTOX"),
    ("Rosa - CONTROL HIFU 30/10 Y BOTOX 15/11", ("Rosa",), "CONTROL HIFU Y BOTOX"),
    ("CONTROL HIFU 30/10 + BOTOX 15/11", (), "CONTROL HIFU + BOTOX"),
    ("CONTROL HIFU 30/10, BOTOX 15/11", (), "CONTROL HIFU, BOTOX"),
    # Al quitar la fecha o el nombre no queda una "Y" colgando.
    ("CONTROL HIFU Y 30/10", (), "CONTROL HIFU"),
    ("Lucía Ramos y Botox", ("Lucía Ramos",), "Botox"),
    # El guion pegado no separa.
    ("Anti-age 30-10-2026", (), "Anti-age"),
    # Un nombre no se confunde con parte de otra palabra.
    ("Hifu Anaplus", ("Ana",), "Hifu Anaplus"),
    # Si solo había el nombre y la fecha, algo tiene que decir.
    ("Lucía Ramos 30/10", ("Lucía Ramos",), "Cita"),
    ("", (), "Cita"),
])
def test_a_manual_event_title_keeps_only_the_service(summary, names, service):
    assert service_from_summary(summary, *names) == service


async def test_a_manual_event_is_reminded_without_the_name_and_date_of_its_title(stored, in_memory_appointments):
    world = in_memory_appointments
    world.leads.identities["51987654321"] = "lead-9"
    world.leads.snapshots["lead-9"] = {"nombre": "Lucía Ramos Vega"}
    await reminders.save_settings(
        include_manual_events=True,
        hours=None,
        reminders=[{"offset_minutes": 60, "enabled": True, "template_id": 21, "parameters": ["{nombre_completo}", "{tratamiento}", "{hora_12h}"]}],
        user_id=1,
    )
    world.calendar.events = [_event(summary="CONTROL Hifu12D 30/10 - Lucía Ramos Vega", description="Cel: 987654321")]
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 1}
    assert world.messenger.from_sender[0]["parameters"][:2] == ["Lucía Ramos Vega", "CONTROL Hifu12D"]
    # El historial guarda el título tal como estaba en el calendario.
    assert world.reminders.rows[0]["event_summary"] == "CONTROL Hifu12D 30/10 - Lucía Ramos Vega"


@pytest.mark.parametrize(("summary", "names", "services", "patient", "service"), [
    # Un caso real (2026-12-02, datos cambiados): el lead es "Lili", la paciente otra.
    ("HIFU 12D (x 390 soles) - Marta Quispe Ríos", ("Lili",), CATALOG, "Marta Quispe Ríos", "HIFU 12D"),
    ("HIFU 12D (x 390 soles) - Marta Quispe Ríos", (), (), "Marta Quispe Ríos", "HIFU 12D"),
    ("Marta Quispe Ríos - CONTROL HIFU 12D", ("Lili",), CATALOG, "Marta Quispe Ríos", "CONTROL HIFU 12D"),
    # Servicios del catálogo con guion dentro: se toman enteros.
    ("Marta Quispe - HIFU 12D - Abdomen", (), CATALOG, "Marta Quispe", "HIFU 12D - Abdomen"),
    ("HIFU 12D - Abdomen - Rosa", (), CATALOG, "Rosa", "HIFU 12D - Abdomen"),
    ("Rosa - HIFU 12D - Rostro + Papada + Cuello", (), CATALOG, "Rosa", "HIFU 12D - Rostro + Papada + Cuello"),
    ("HIFU 12D-Abdomen - Rosa", (), CATALOG, "Rosa", "HIFU 12D-Abdomen"),
    ("HIFU 12D – Abdomen - Rosa", (), CATALOG, "Rosa", "HIFU 12D – Abdomen"),
    ("Rosa - Botox - 2 Zonas (x 300 soles)", (), CATALOG, "Rosa", "Botox - 2 Zonas"),
    ("Rosa - depilacion laser tridiodo - axilas", (), CATALOG, "Rosa", "depilacion laser tridiodo - axilas"),
    # Una variante que no está cargada se lee con las palabras del catálogo.
    ("Rosa - HIFU 12D - Cuello", (), CATALOG, "Rosa", "HIFU 12D - Cuello"),
    # Dos servicios seguidos van juntos; sin catálogo vale el último, como antes.
    ("Botox - Hifu 12D - Rosa", ("Rosa",), CATALOG, "Rosa", "Botox - Hifu 12D"),
    ("Botox - Hifu 12D - Rosa", ("Rosa",), (), "Rosa", "Hifu 12D"),
    # El nombre del lead no le borra una palabra a un servicio.
    ("Amber Glow - Ana Torres", ("Amber",), CATALOG, "Ana Torres", "Amber Glow"),
    # Los precios se van; lo que describe al servicio se queda.
    ("Ana - Botox (S/ 300)", (), (), "Ana", "Botox"),
    ("Ana - Botox (390 soles)", (), (), "Ana", "Botox"),
    ("Ana - Botox ($ 150)", (), (), "Ana", "Botox"),
    ("Ana - Botox (x 850 soles)", (), (), "Ana", "Botox"),
    ("Ana - Botox (2 zonas) (3 sesiones)", (), (), "Ana", "Botox (2 zonas) (3 sesiones)"),
    ("Ana - HIFU (12D)", (), (), "Ana", "HIFU (12D)"),
    # Separado por "|", el nombre tampoco se cuela en el servicio.
    ("Botox 2-3 zonas | Ana Pérez", (), (), "Ana Pérez", "Botox 2-3 zonas"),
    # Una etiqueta de estado no es nombre ni servicio.
    ("REAGENDADO - Botox", (), CATALOG, "", "Botox"),
    # Sin nombre en el título, la paciente queda vacía (se usa la del lead).
    ("Limpieza facial", ("Ana Pérez",), CATALOG, "", "Limpieza facial"),
    ("Rosa Díaz - Botox", ("Rosa Díaz",), CATALOG, "Rosa Díaz", "Botox"),
    # Limitación conocida: un tratamiento sin pistas en el formato viejo se
    # lee al revés, hasta que se carga en el catálogo.
    ("Carboxiterapia - Rosa", ("Lili",), (), "Carboxiterapia", "Rosa"),
    ("Carboxiterapia - Rosa", ("Lili",), ("Carboxiterapia",), "Rosa", "Carboxiterapia"),
    ("", (), CATALOG, "", "Cita"),
])
def test_a_manual_event_title_gives_the_patient_and_the_service(summary, names, services, patient, service):
    assert parse_manual_summary(summary, *names, services=services) == ParsedSummary(patient, service)


@pytest.mark.parametrize(("summary", "lead_name", "patient", "service"), [
    ("Tatuaje - 12345678 - Tirza Ramos Vega - ANTÓNELLA", "Antonella", "Tirza Ramos Vega", "Tatuaje"),
    ("HIFU 12D - Abdomen - 12345678 - Tirza Ramos - Antonella Ruiz", "", "Tirza Ramos", "HIFU 12D - Abdomen"),
    ("Botox - Tirza Ramos - Antonella", "", "Tirza Ramos", "Botox"),
    ("Botox - Antonella", "", "Antonella", "Botox"),
    ("Botox - HIFU 12D - Antonella", "", "Antonella", "Botox - HIFU 12D"),
    ("Tatuaje - 12345678 - Antonella Ruiz - Antonella", "", "Antonella Ruiz", "Tatuaje"),
    ("Rosa - Amber Glow", "", "Rosa", "Amber Glow"),
])
def test_a_manual_event_title_distinguishes_a_trailing_seller(summary, lead_name, patient, service):
    assert parse_manual_summary(
        summary, lead_name, services=CATALOG, seller_names=("Antonella Ruiz", "Amber Glow"),
    ) == ParsedSummary(patient, service)


async def test_old_manual_events_greet_the_patient_and_use_the_phone_in_the_description(stored, in_memory_appointments):
    world = in_memory_appointments
    world.leads.identities["51902111222"] = "lead-old"
    world.leads.snapshots["lead-old"] = {"nombre": "Antonella"}
    reminders.list_seller_names.return_value = ("Antonella Ruiz",)
    await reminders.save_settings(
        include_manual_events=True,
        hours=None,
        reminders=[{"offset_minutes": 60, "enabled": True, "template_id": 21, "parameters": ["{nombre_completo}", "{tratamiento}", "{hora_12h}"]}],
        user_id=1,
    )
    world.calendar.events = [
        _event(id="old-known", summary="Tatuaje - 12345678 - Tirza Ramos Vega - Antonella", description="902 111 222"),
        _event(id="old-direct", summary="Tatuaje - 23456789 - Tirza Soto - Antonella Ruiz", description="903 111 222"),
    ]

    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 2}
    (known,) = world.messenger.from_sender
    (direct,) = world.messenger.to_phones
    assert known["chat_id"] == "lead-old"
    assert known["parameters"][:2] == ["Tirza Ramos Vega", "Tatuaje"]
    assert direct["phone"] == "51903111222"
    assert direct["parameters"][:2] == ["Tirza Soto", "Tatuaje"]
    assert [row["recipient_name"] for row in world.reminders.rows] == ["Tirza Ramos Vega", "Tirza Soto"]
    reminders.list_seller_names.assert_awaited_once()


async def test_a_manual_event_greets_the_patient_of_its_title_and_leaves_the_lead_alone(stored, in_memory_appointments):
    world = in_memory_appointments
    world.leads.identities["51987111222"] = "lead-lili"
    world.leads.snapshots["lead-lili"] = {"nombre": "Lili"}
    await reminders.save_settings(
        include_manual_events=True,
        hours=None,
        reminders=[{"offset_minutes": 60, "enabled": True, "template_id": 21, "parameters": ["{nombre_completo}", "{tratamiento}", "{hora_12h}"]}],
        user_id=1,
    )
    world.calendar.events = [
        _event(id="viejo", summary="HIFU 12D (x 390 soles) - Marta Quispe Ríos", description="987 111 222"),
        _event(id="nuevo", summary="Marta Quispe Ríos - CONTROL HIFU 12D", description="987 111 222"),
        _event(id="zona", summary="Marta Quispe Ríos - HIFU 12D - Abdomen", description="987 111 222"),
    ]
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 3}
    sent = [item["parameters"][:2] for item in world.messenger.from_sender]
    assert sent == [
        ["Marta Quispe Ríos", "HIFU 12D"],
        ["Marta Quispe Ríos", "CONTROL HIFU 12D"],
        ["Marta Quispe Ríos", "HIFU 12D - Abdomen"],
    ]
    assert {item["chat_id"] for item in world.messenger.from_sender} == {"lead-lili"}
    assert world.leads.snapshots["lead-lili"]["nombre"] == "Lili"
    # El catálogo se lee una vez por pasada, con los servicios inactivos.
    reminders.list_lead_services.assert_awaited_once_with(include_inactive=True)


async def test_without_the_catalog_the_manual_reminder_still_goes_out(stored, monkeypatch, in_memory_appointments):
    world = in_memory_appointments
    monkeypatch.setattr(reminders, "list_lead_services", AsyncMock(side_effect=RuntimeError("sin base")))
    await reminders.save_settings(
        include_manual_events=True,
        hours=None,
        reminders=[{"offset_minutes": 60, "enabled": True, "template_id": 21, "parameters": ["{nombre_completo}", "{tratamiento}", "{hora_12h}"]}],
        user_id=1,
    )
    world.calendar.events = [_event(summary="HIFU 12D (x 390 soles) - Marta Quispe Ríos", description="987654321")]
    assert await reminders.send_due_reminders(_at(10, 14)) == {"sent": 1}
    assert world.messenger.to_phones[0]["parameters"][:2] == ["Marta Quispe Ríos", "HIFU 12D"]


async def test_crm_appointments_alone_do_not_read_the_catalog(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, manual=True, offsets=(60,))
    appointment_id = await _appointment(world)
    world.calendar.events = [_event(appointment_id=appointment_id)]
    await reminders.send_due_reminders(_at(10, 14))
    reminders.list_lead_services.assert_not_awaited()
    reminders.list_seller_names.assert_not_awaited()


# --- Reintentar uno fallido (auditoría 19, B1) ------------------------------


async def test_a_failed_reminder_can_be_retried_once(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    event = _event(appointment_id=await _appointment(world))
    world.calendar.events = [event]
    world.messenger.error = NoticeNotSent("Meta caída")
    assert await reminders.send_due_reminders(_at(10, 14)) == {"failed": 1}

    world.messenger.error = None
    world.calendar.by_id[event.id] = event
    assert await reminders.retry_reminder(1, _at(10, 14, 20)) == "sent"
    assert world.reminders.rows[0]["status"] == "sent"

    with pytest.raises(ReminderNotRetryable):
        await reminders.retry_reminder(1, _at(10, 14, 21))
    with pytest.raises(ReminderNotFound):
        await reminders.retry_reminder(99, _at(10, 14, 21))


async def test_a_reminder_of_a_past_or_deleted_appointment_is_not_retried(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    event = _event(appointment_id=await _appointment(world))
    world.calendar.events = [event]
    world.messenger.error = NoticeNotSent("Meta caída")
    await reminders.send_due_reminders(_at(10, 14))

    # Sin el evento en el calendario (se borró) no hay a qué hora citarla.
    with pytest.raises(ReminderNotRetryable):
        await reminders.retry_reminder(1, _at(10, 14, 20))
    world.calendar.by_id[event.id] = event
    with pytest.raises(ReminderNotRetryable):
        await reminders.retry_reminder(1, _at(10, 16))
    assert world.reminders.rows[0]["status"] == "failed"


async def test_the_history_can_show_only_the_failed(stored, in_memory_appointments):
    world = in_memory_appointments
    await _configure(stored, offsets=(60,))
    world.messenger.error = NoticeNotSent("Meta caída")
    world.calendar.events = [
        _event(id="a", appointment_id=await _appointment(world)),
        _event(id="b", appointment_id=await _appointment(world, lead_id=None)),
    ]
    await reminders.send_due_reminders(_at(10, 14))

    page = await reminders.history(status="failed")
    assert page["total"] == 1 and page["items"][0]["status"] == "failed"
