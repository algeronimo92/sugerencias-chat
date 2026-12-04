"""Adjuntos del chat como multipart (auditoría 11, P4).

En base64 dentro del JSON un video de 25 MB eran ~33 MB de texto en memoria y
la app no podía mostrar el avance. La ruta nueva recibe el archivo en binario;
la vieja sigue para las versiones de la app que todavía la usan.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.modules.auth.public import get_current_user
from app.modules.conversations import outbound_api
from app.modules.conversations.schemas import SendMediaRequest
from tests.conftest import open_service_window, patch_chats

CHAT_ID = "7b08f4d9-855f-4718-b95f-9c021da52f77"
USER = SimpleNamespace(id=7, name="Ana")


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(outbound_api.router)
    # El permiso y la visibilidad del lead los prueban sus propios tests.
    for dependency in outbound_api.router.dependencies:
        app.dependency_overrides[dependency.dependency] = lambda: None
    app.dependency_overrides[get_current_user] = lambda: USER
    return TestClient(app)


def _queued_message() -> dict:
    """El mensaje que devuelve la outbox, completo para el response_model."""
    return {
        "id": 90, "sender": "vendedor", "content": None, "sent_at": "2026-12-04T15:00:00Z",
        "media_url": "/media/abc.jpg", "outbox_status": "queued", "message_type": "image",
    }


def _enqueue(monkeypatch):
    patch_chats(monkeypatch, "_require_existing_lead", AsyncMock())
    open_service_window(monkeypatch)
    patch_chats(monkeypatch, "fetch_reply_target", AsyncMock(return_value=None))
    queued = AsyncMock(side_effect=lambda chat_id, items, actor_user_id: [_queued_message()])
    patch_chats(monkeypatch, "queue_messages", queued)
    saved: list[tuple[str, bytes, str | None]] = []

    def save(content_type, raw, filename=None):
        saved.append((content_type, raw, filename))
        return "/media/abc.jpg"

    monkeypatch.setattr(outbound_api, "save_decoded_media", save)
    return queued, saved


def test_the_file_travels_as_multipart_with_caption_and_album(monkeypatch) -> None:
    queued, saved = _enqueue(monkeypatch)

    response = _client().post(
        f"/api/chats/{CHAT_ID}/media/upload",
        files={"file": ("foto.jpg", b"\xff\xd8bytes de la foto", "image/jpeg")},
        data={"caption": "  Antes del tratamiento  ", "album_id": "lote-1"},
    )

    assert response.status_code == 200, response.text
    assert saved == [("image/jpeg", b"\xff\xd8bytes de la foto", "foto.jpg")]
    [item] = queued.await_args.args[1]
    assert item["content"] == "Antes del tratamiento"
    assert item["message"]["type"] == "image"
    assert item["payload"]["album_id"] == "lote-1"


def test_a_file_over_the_limit_is_rejected_without_saving(monkeypatch) -> None:
    _queued, saved = _enqueue(monkeypatch)
    monkeypatch.setattr(outbound_api, "max_upload_bytes", lambda content_type: 10)

    response = _client().post(
        f"/api/chats/{CHAT_ID}/media/upload",
        files={"file": ("doc.pdf", b"x" * 11, "application/pdf")},
    )

    assert response.status_code == 413
    assert "demasiado grande" in response.json()["detail"]
    assert saved == []


async def test_the_json_route_keeps_working_for_older_apps(monkeypatch) -> None:
    _queued, saved = _enqueue(monkeypatch)

    await outbound_api.send_media(
        CHAT_ID, SendMediaRequest(content_type="image/png", data_base64="aG9sYQ==", filename="a.png"), USER,
    )

    assert saved == [("image/png", b"hola", "a.png")]
