"""El comprobante del adelanto se guarda con la cita. Antes solo viajaba al
workflow de citas de n8n y, cuando se retiró, se perdía: 110 comprobantes
descartados entre el 2026-11-06 y el 2026-12-03 (auditoría 19, A4)."""

import base64
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException

from app.modules.appointments import api as appointments
from app.modules.appointments.application import calendar_template, commands
from app.modules.appointments.schemas import AppointmentCreate
from tests.appointment_fakes import in_memory_appointments  # noqa: F401

SELLER = SimpleNamespace(id=7, role="vendedor")
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 32).decode()


def _body(**overrides):
    return AppointmentCreate(**{
        "nombre_completo": "Lucía Torres", "telefono": "980 000 275", "tratamiento": "HIFU 12D",
        "fecha": "2026-11-21", "hora": "15:00", "vendedor": "Antonella",
        "comprobante": {"filename": "yape.png", "content_type": "image/png", "data_base64": PNG},
        **overrides,
    })


@pytest.fixture(autouse=True)
def world(monkeypatch, in_memory_appointments):
    monkeypatch.setattr(appointments, "list_active_sellers", AsyncMock(return_value=[
        {"id": 1, "name": "Antonella", "role": "vendedor"},
    ]))
    monkeypatch.setattr(appointments, "effective_country_code", AsyncMock(return_value="51"))
    monkeypatch.setattr(commands, "effective_country_code", AsyncMock(return_value="51"))
    monkeypatch.setattr(commands, "business_timezone", AsyncMock(return_value=ZoneInfo("America/Lima")))
    monkeypatch.setattr(appointments, "normalize_values", AsyncMock(side_effect=lambda _e, values, **_k: values))
    monkeypatch.setattr(calendar_template, "list_definitions", AsyncMock(return_value=[]))
    monkeypatch.setattr(calendar_template, "get_effective_many", AsyncMock(return_value={
        calendar_template.TITLE_KEY: "", calendar_template.DESCRIPTION_KEY: "",
    }))
    return in_memory_appointments


async def test_the_receipt_is_stored_and_the_appointment_points_to_it(monkeypatch, world):
    save = Mock(return_value="/media/abc.png")
    monkeypatch.setattr(appointments, "save_decoded_media", save)

    result = await appointments.post_appointment(_body(), SELLER)

    [(content_type, raw, filename)] = [call.args for call in save.call_args_list]
    assert (content_type, filename, raw[:4]) == ("image/png", "yape.png", b"\x89PNG")
    assert (result["appointment"]["comprobante_url"], result["appointment"]["comprobante_filename"]) == (
        "/media/abc.png", "yape.png",
    )


async def test_a_retry_of_a_saved_appointment_does_not_upload_it_again(monkeypatch, world):
    save = Mock(return_value="/media/abc.png")
    monkeypatch.setattr(appointments, "save_decoded_media", save)
    request_id = "6f1c1b5e-7d0a-4f0e-9a51-0d3c2b1a0f11"

    await appointments.post_appointment(_body(client_request_id=request_id), SELLER)
    again = await appointments.post_appointment(_body(client_request_id=request_id), SELLER)

    assert again["alreadyRegistered"] is True
    assert save.call_count == 1


async def test_without_storage_the_appointment_is_not_saved(monkeypatch, world):
    monkeypatch.setattr(appointments, "save_decoded_media", Mock(side_effect=RuntimeError("MinIO caído")))

    with pytest.raises(HTTPException) as exc:
        await appointments.post_appointment(_body(), SELLER)

    assert exc.value.status_code == 503
    assert world.repository.rows == {}


async def test_without_a_receipt_nothing_is_stored(monkeypatch, world):
    save = Mock()
    monkeypatch.setattr(appointments, "save_decoded_media", save)

    result = await appointments.post_appointment(_body(comprobante=None), SELLER)

    save.assert_not_called()
    assert result["appointment"]["comprobante_url"] is None
