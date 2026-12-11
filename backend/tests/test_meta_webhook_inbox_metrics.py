"""La cola de entrada de Meta publica su salud en /metrics (auditoría 11, F1)."""

from app.integrations.meta_webhook import metrics, worker
from app.integrations.meta_webhook.inbox import InboxHealth


async def test_inbox_health_is_published_as_gauges(monkeypatch) -> None:
    async def health() -> InboxHealth:
        return InboxHealth(pending=4, oldest_pending_age_seconds=310.5, exhausted=7, exhausted_last_hour=2)

    monkeypatch.setattr(worker, "inbox_health", health)
    await worker.publish_inbox_health()

    assert metrics.webhook_inbox_pending._value.get() == 4
    assert metrics.webhook_inbox_oldest_pending_age_seconds._value.get() == 310.5
    assert metrics.webhook_inbox_exhausted._value.get() == 7
    assert metrics.webhook_inbox_exhausted_last_hour._value.get() == 2
