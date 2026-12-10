"""El historial de la app WhatsApp Business (coexistencia) que Meta manda al
conectar un número: qué queda guardado en el inbox después de procesarlo."""

from unittest.mock import AsyncMock

import pytest

from app.integrations.meta_webhook import processor
from app.integrations.meta_webhook.inbox import InboxEvent


def _history_event() -> InboxEvent:
    change = {"field": "history", "entry_id": "WABA", "value": {
        "messaging_product": "whatsapp", "metadata": {"phone_number_id": "PN"},
        "history": [{
            "metadata": {"phase": 0, "chunk_order": 1, "progress": 40},
            "threads": [{"id": "51987654321", "messages": [{"text": {"body": "mi tratamiento"}}]}],
        }],
    }}
    return InboxEvent(id="evt-1", event_type="history", payload=change, attempts=1)


@pytest.mark.asyncio
async def test_a_processed_history_is_stored_without_the_patient_chats(monkeypatch) -> None:
    applied = AsyncMock()
    replace = AsyncMock()
    monkeypatch.setattr(processor, "_tenant_for", AsyncMock(return_value=None))
    monkeypatch.setattr(processor, "_app_data_change", applied)
    monkeypatch.setattr(processor, "replace_payload", replace)
    event = _history_event()

    await processor.process_change(event)

    # Se procesa con los chats completos...
    [processed, _event_id] = applied.await_args.args
    assert processed["value"]["history"][0]["threads"]
    # ...y lo que queda en el inbox compartido ya no los trae.
    [event_id, stored] = replace.await_args.args
    assert event_id == "evt-1"
    assert "mi tratamiento" not in repr(stored)
    assert stored["value"]["history"] == [
        {"metadata": {"phase": 0, "chunk_order": 1, "progress": 40}, "threads_count": 1}
    ]


@pytest.mark.asyncio
async def test_a_history_that_failed_keeps_its_chats_for_the_retry(monkeypatch) -> None:
    replace = AsyncMock()
    monkeypatch.setattr(processor, "_tenant_for", AsyncMock(return_value=None))
    monkeypatch.setattr(processor, "_app_data_change", AsyncMock(side_effect=RuntimeError("base caída")))
    monkeypatch.setattr(processor, "replace_payload", replace)

    with pytest.raises(RuntimeError):
        await processor.process_change(_history_event())

    # Sin los chats, el reintento no tendría nada que importar.
    replace.assert_not_awaited()
