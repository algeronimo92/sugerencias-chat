"""Un cliente de un país al que WhatsApp no deja escribirle (Brasil): Meta
rechaza cada mensaje con 130497 y el bot no debe seguir insistiendo. En
noviembre de 2026 un lead de São Paulo recibió tres seguimientos automáticos,
todos rechazados."""

import pytest

from app.modules.automations import subscribers
from app.modules.conversations.domain.delivery import blocks_recipient_country
from app.modules.conversations.public import MessageStatusChanged

COUNTRY_REJECTION = {
    "status": "failed",
    "errors": [{"code": 130497, "title": "Business account is restricted from messaging users in this country."}],
}


class TestBlocksRecipientCountry:
    def test_recognizes_the_country_rejection(self):
        assert blocks_recipient_country(COUNTRY_REJECTION)

    @pytest.mark.parametrize("status", [
        {"status": "failed", "errors": [{"code": 131047}]},  # ventana de 24 h cerrada
        {"status": "delivered"},
        {"status": "failed", "errors": "130497"},
        {"status": "failed", "errors": [None, "130497"]},
    ])
    def test_other_failures_do_not_block_the_country(self, status):
        assert not blocks_recipient_country(status)


@pytest.fixture
def paused(monkeypatch):
    calls: list[tuple[str, dict]] = []

    async def update_lead(lead_id, values, *, actor, metadata=None):
        calls.append((lead_id, values))

    monkeypatch.setattr(subscribers, "update_lead", update_lead)
    return calls


async def test_a_country_rejection_pauses_the_bot_and_stops_what_was_pending(in_memory_automations, paused):
    await subscribers.stop_writing_to_an_unreachable_country(
        MessageStatusChanged(chat_id="lead-br", message_id=1, meta_status="failed", country_restricted=True),
    )

    assert in_memory_automations.scheduling.unreachable == ["lead-br"]
    assert paused == [("lead-br", {"automatizacion_pausada": True})]


@pytest.mark.parametrize("meta_status", ["failed", "delivered"])
async def test_any_other_status_leaves_the_bot_alone(in_memory_automations, paused, meta_status):
    await subscribers.stop_writing_to_an_unreachable_country(
        MessageStatusChanged(chat_id="lead-pe", message_id=1, meta_status=meta_status),
    )

    assert in_memory_automations.scheduling.unreachable == []
    assert paused == []
