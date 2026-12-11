"""Canal de Instagram de punta a punta contra un PostgreSQL real
(docs/analisis/21-plan-canal-instagram.md, fases 1 y 2).

Un DM entra por el mismo camino que un POST de Meta (inbox crudo, worker,
handler de Instagram) a un negocio con la cuenta conectada en el plano de
control; después se consulta la ventana, se encola la respuesta y llega el
visto. Se salta si no hay Postgres local (ver ``test_tenant_postgres_integration``).
"""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.db.models.control import WebhookInbox
from app.db.models.conversations import MessageOutbox, WspMessage
from app.db.session import control_session, get_sessionmaker
from app.integrations.meta_webhook import instagram as ig_webhook
from app.integrations.meta_webhook.inbox import claim_events, split_changes, store_changes
from app.integrations.meta_webhook.worker import run_event
from app.integrations.whatsapp.identity import IGSID, lead_id_for_identifier
from app.modules.conversations.application.outbound import queue_text
from app.modules.conversations.chat_queries import get_customer_service_window
from app.modules.conversations.domain.errors import NotSendableOnChannel
from app.modules.conversations.application.outbound import queue_messages
from app.tenancy.context import tenant_context
from app.tenancy.provisioning import sync_instagram_connection
from tests.test_meta_webhook_postgres import fake_media, real_engine, tenant  # noqa: F401
from tests.test_tenant_postgres_integration import pg_dsn  # noqa: F401


def _ms(moment: datetime) -> int:
    return int(moment.timestamp() * 1000)


@pytest.fixture
def instagram(tenant, monkeypatch):  # noqa: F811
    """El negocio de ``tenant`` con una cuenta de Instagram conectada."""
    async def profile(igsid):
        return {"name": "Ana Pérez", "username": "ana.perez"}

    monkeypatch.setattr(ig_webhook.instagram_service, "fetch_instagram_profile", profile)
    return tenant, f"1784{secrets.randbelow(10**13):013d}"


async def _deliver(instagram_fixture, events: list[dict]) -> None:
    (context, _phone, inbox_ids), account = instagram_fixture
    body = {"object": "instagram", "entry": [{"id": account, "time": 1, "messaging": events}]}
    accepted, _ = await store_changes(split_changes(body))
    inbox_ids.extend(accepted)
    for event in await claim_events(len(accepted) or 1, ids=accepted):
        if not await run_event(event):
            async with control_session() as session:
                error = await session.scalar(select(WebhookInbox.last_error).where(WebhookInbox.id == event.id))
            pytest.fail(f"el evento de Instagram falló: {error}")


def _dm(account: str, person: str, mid: str, at: datetime, **extra) -> dict:
    return {
        "sender": {"id": person}, "recipient": {"id": account}, "timestamp": _ms(at),
        "message": {"mid": mid, "text": "hola", **extra},
    }


@pytest.mark.asyncio
async def test_a_dm_opens_an_instagram_chat_that_replies_by_instagram(instagram) -> None:
    (context, _phone, _ids), account = instagram
    await sync_instagram_connection(context.organization_id, instagram_account_id=account, username="clinica")
    person, now = f"9{secrets.randbelow(10**15):015d}", datetime.now(timezone.utc)

    await _deliver(instagram, [_dm(account, person, f"ig-{person}-1", now - timedelta(minutes=5))])

    with tenant_context(context):
        chat_id = await lead_id_for_identifier(person, kind=IGSID)
        assert chat_id is not None
        window = await get_customer_service_window(chat_id)
        assert (window["channel"], window["is_open"]) == ("instagram", True)

        message = await queue_text(chat_id, "¿En qué te ayudo?", actor_user_id=None)
        with pytest.raises(NotSendableOnChannel):
            await queue_messages(chat_id, [{"message": {"type": "image", "image": {"link": "https://x/y.jpg"}}}])

        async with get_sessionmaker()() as session:
            stored = await session.get(WspMessage, message["id"])
            job = await session.scalar(select(MessageOutbox).where(MessageOutbox.message_id == message["id"]))
        assert (stored.channel, job.payload["channel"]) == ("instagram", "instagram")

        # El visto de la persona queda como ``read`` del mensaje que vio.
        async with get_sessionmaker()() as session, session.begin():
            row = await session.get(WspMessage, message["id"])
            row.wa_message_id = f"ig-{person}-reply"

    await _deliver(instagram, [{
        "sender": {"id": person}, "recipient": {"id": account}, "timestamp": _ms(now),
        "read": {"mid": f"ig-{person}-reply"},
    }])
    with tenant_context(context):
        async with get_sessionmaker()() as session:
            assert (await session.get(WspMessage, message["id"])).meta_status == "read"


@pytest.mark.asyncio
async def test_an_old_dm_leaves_only_the_human_agent_window_and_an_ad_keeps_it_open(instagram) -> None:
    (context, _phone, _ids), account = instagram
    await sync_instagram_connection(context.organization_id, instagram_account_id=account, username="clinica")
    plain, from_ad = (f"8{secrets.randbelow(10**15):015d}" for _ in range(2))
    three_days_ago = datetime.now(timezone.utc) - timedelta(days=3)
    referral = {"ref": "x", "ad_id": "123", "source": "ADS", "type": "OPEN_THREAD"}

    await _deliver(instagram, [
        _dm(account, plain, f"ig-{plain}", three_days_ago),
        _dm(account, from_ad, f"ig-{from_ad}", three_days_ago, referral=referral),
    ])

    with tenant_context(context):
        old = await get_customer_service_window(await lead_id_for_identifier(plain, kind=IGSID))
        assert (old["is_open"], old["human_agent_open"]) == (False, True)
        ad = await get_customer_service_window(await lead_id_for_identifier(from_ad, kind=IGSID))
        assert ad["is_open"] is True
        assert ad["seconds_remaining"] > 3 * 24 * 3600
