"""La ventana de atención de 24 h es una sola regla para los tres caminos.

Estaba implementada tres veces: las automatizaciones la consultaban bien, los
mensajes programados reimplementaban la query a mano, y el envío manual del
vendedor no la comprobaba — el mensaje salía, Meta lo rechazaba, y al vendedor
le quedaba un "no enviado" con un botón de reintento inservible.
"""

import ast
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.conversations.domain.errors import ServiceWindowClosed, ThreadControlledByOtherApp
from app.modules.conversations.domain.service_window import THREAD_CONTROL_DETAIL, closed_window_detail

from app.modules.conversations import api as chats
from app.modules.conversations.schemas import SendMessageRequest
from app.modules.conversations.service_window import SERVICE_WINDOW_CLOSED_DETAIL, window_is_open
from tests.conftest import open_service_window, patch_chats

BACKEND = Path(__file__).resolve().parent.parent
SELLER = SimpleNamespace(id=7, role="vendedor")
CHAT_ID = "1fbbc88a-3cd3-5ae2-9b58-9772fc53bab6"


@pytest.mark.parametrize(("window", "esperado"), [
    ({"is_open": True, "seconds_remaining": 3600}, True),
    ({"is_open": False, "seconds_remaining": 0}, False),
    (None, False),
])
def test_the_decision_is_the_same_wherever_the_window_comes_from(window, esperado):
    """Las automatizaciones reciben la ventana inyectada y los otros dos la
    consultan; la decisión tiene que ser la misma función."""
    assert window_is_open(window) is esperado


async def test_a_manual_send_with_the_window_closed_is_refused_before_queueing(monkeypatch):
    patch_chats(monkeypatch, "_require_existing_lead", AsyncMock())
    open_service_window(monkeypatch, is_open=False)
    enqueue = AsyncMock()
    patch_chats(monkeypatch, "queue_messages", enqueue)

    with pytest.raises(ServiceWindowClosed) as exc:
        await chats.send_message(CHAT_ID, SendMessageRequest(text="Hola"), SELLER)

    assert exc.value.status_code == 409
    assert exc.value.detail == SERVICE_WINDOW_CLOSED_DETAIL
    enqueue.assert_not_awaited()


async def test_a_manual_send_is_refused_while_another_app_handles_the_conversation(monkeypatch):
    """Número conectado a dos aplicaciones: Meta le dio la conversación a la
    otra y rechaza el texto libre del CRM (131070) aunque queden horas de
    ventana. Se corta antes de encolar y se dice el motivo real, no "venció"."""
    patch_chats(monkeypatch, "_require_existing_lead", AsyncMock())
    open_service_window(monkeypatch, other_app_in_control=True)
    enqueue = AsyncMock()
    patch_chats(monkeypatch, "queue_messages", enqueue)

    with pytest.raises(ThreadControlledByOtherApp) as exc:
        await chats.send_message(CHAT_ID, SendMessageRequest(text="Hola"), SELLER)

    assert exc.value.status_code == 409
    assert exc.value.code == "thread_controlled_by_other_app"
    assert exc.value.detail == THREAD_CONTROL_DETAIL
    enqueue.assert_not_awaited()


def test_a_scheduled_message_fails_with_the_real_reason():
    assert closed_window_detail({"is_open": False, "other_app_in_control": True}) == THREAD_CONTROL_DETAIL
    assert closed_window_detail({"is_open": False, "other_app_in_control": False}) == SERVICE_WINDOW_CLOSED_DETAIL
    assert closed_window_detail(None) == SERVICE_WINDOW_CLOSED_DETAIL


def test_nobody_reimplements_the_window_on_their_own():
    """`CUSTOMER_SERVICE_WINDOW` es el plazo crudo: fuera de la capa de datos
    que lo calcula y del módulo de la regla, usarlo significa estar
    reimplementando la decisión."""
    permitidos = {
        "app/modules/conversations/chat_queries.py",
        "app/modules/conversations/service_window.py",
        "app/modules/conversations/domain/service_window.py",
    }
    culpables = set()
    for path in (BACKEND / "app").rglob("*.py"):
        if path.relative_to(BACKEND).as_posix() in permitidos:
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Name) and node.id == "CUSTOMER_SERVICE_WINDOW":
                culpables.add(path.relative_to(BACKEND).as_posix())

    assert culpables == set()
