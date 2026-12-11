"""Saludos de anuncio que Meta manda sin ``referral``.

Desde el 2026-11-25 cerca de 1 de cada 9 "¡Hola! Quiero más información" de
anuncios Click-to-WhatsApp llegaba como texto suelto, y el CRM lo mostraba
como un contacto sin anuncio. El estado de la respuesta sí traía
``origin.type == "referral_conversion"``: con eso se marca el mensaje.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import insert, select

from app.db.models.conversations import WspMessage
from app.db.uow import session_scope, unit_of_work
from app.modules.ai.ai_context import UNIDENTIFIED_AD, fetch_analysis_context
from app.modules.conversations.domain.service_window import (
    AD_REFERRAL_MISSING, ad_message_without_referral, opens_conversation,
)
from app.modules.conversations.infrastructure.sql_messages import SqlMessageStore
from app.modules.leads.infrastructure.repository import ensure_lead_stub
from app.tenancy.context import tenant_context
from tests.postgres_fixtures import app_engine, pg_dsn, tenant  # noqa: F401


def test_the_first_unanswered_customer_message_is_the_one_the_ad_sent():
    assert ad_message_without_referral([(10, False), (11, False)]) == 10


def test_nothing_to_flag_when_the_ad_is_known_or_there_is_no_message():
    assert ad_message_without_referral([(10, True), (11, False)]) is None
    assert ad_message_without_referral([(10, False), (11, True)]) is None
    assert ad_message_without_referral([]) is None


def test_a_message_opens_the_conversation_only_after_a_quiet_day():
    at = datetime(2026, 11, 28, 12, tzinfo=timezone.utc)
    assert opens_conversation(at, None)
    assert opens_conversation(at, at - timedelta(hours=25))
    assert not opens_conversation(at, at - timedelta(hours=3))


def _ad_status(reply_wamid: str, *, now: datetime, conversation_id: str = "conv-1") -> dict:
    return {
        "id": reply_wamid,
        "status": "sent",
        "timestamp": str(int(now.timestamp())),
        "pricing": {"type": "free_entry_point", "category": "referral_conversion"},
        "conversation": {
            "id": conversation_id,
            "origin": {"type": "referral_conversion"},
            "expiration_timestamp": str(int((now + timedelta(days=7)).timestamp())),
        },
    }


async def _message(lead_id: str, sender: str, content: str, at: datetime, **values) -> int:
    async with session_scope() as session:
        return await session.scalar(insert(WspMessage).values(
            chat_id=lead_id, sender=sender, content=content, sent_at=at, message_type="text", **values,
        ).returning(WspMessage.id))


async def _flagged(lead_id: str) -> list[str]:
    async with session_scope() as session:
        rows = (await session.execute(
            select(WspMessage.content, WspMessage.payload).where(WspMessage.chat_id == lead_id)
            .order_by(WspMessage.sent_at)
        )).all()
    return [content for content, payload in rows if (payload or {}).get(AD_REFERRAL_MISSING) is True]


async def test_the_ad_status_flags_the_greeting_that_came_without_referral(tenant):
    lead_id = str(uuid4())
    now = datetime.now(timezone.utc).replace(microsecond=0)
    with tenant_context(tenant):
        await ensure_lead_stub(lead_id, now - timedelta(days=3), None)
        # Una conversación anterior ya contestada no es parte de esta.
        await _message(lead_id, "cliente", "Consulta vieja", now - timedelta(days=3))
        await _message(lead_id, "vendedor", "Respuesta vieja", now - timedelta(days=3, minutes=-5))
        await _message(lead_id, "cliente", "¡Hola! Quiero más información", now - timedelta(minutes=10))
        await _message(lead_id, "cliente", "Buen día", now - timedelta(minutes=9))
        await _message(lead_id, "vendedor", "Bienvenida", now - timedelta(minutes=8), wa_message_id="wamid.reply")

        async with unit_of_work():
            await SqlMessageStore().record_status_event(
                _ad_status("wamid.reply", now=now), occurred_at=now, webhook_event_id=None,
            )
        flagged = await _flagged(lead_id)
        context = await fetch_analysis_context(lead_id)

    assert flagged == ["¡Hola! Quiero más información"]
    greeting = next(m for m in context["messages"] if m["content"] == "¡Hola! Quiero más información")
    assert greeting["anuncio"] == UNIDENTIFIED_AD
    assert "payload" not in greeting


async def test_a_greeting_with_its_referral_is_left_alone(tenant):
    lead_id = str(uuid4())
    now = datetime.now(timezone.utc).replace(microsecond=0)
    with tenant_context(tenant):
        await ensure_lead_stub(lead_id, now - timedelta(minutes=10), None)
        await _message(
            lead_id, "cliente", "¡Hola! Quiero más información", now - timedelta(minutes=10),
            provider_payload={"referral": {"source_type": "ad", "headline": "HIFU"}},
        )
        await _message(lead_id, "vendedor", "Bienvenida", now - timedelta(minutes=8), wa_message_id="wamid.ok")

        async with unit_of_work():
            await SqlMessageStore().record_status_event(
                _ad_status("wamid.ok", now=now), occurred_at=now, webhook_event_id=None,
            )
        flagged = await _flagged(lead_id)

    assert flagged == []


async def test_later_statuses_of_the_same_ad_conversation_do_not_flag_again(tenant):
    """Cada envío dentro de la ventana trae el mismo ``referral_conversion``:
    solo el que la abre busca el saludo, así una respuesta posterior no marca
    la consulta que el cliente escribió en medio."""
    lead_id = str(uuid4())
    now = datetime.now(timezone.utc).replace(microsecond=0)
    with tenant_context(tenant):
        await ensure_lead_stub(lead_id, now - timedelta(minutes=30), None)
        await _message(lead_id, "cliente", "¡Hola! Quiero más información", now - timedelta(minutes=30))
        await _message(lead_id, "vendedor", "Bienvenida", now - timedelta(minutes=29), wa_message_id="wamid.first")
        await _message(lead_id, "cliente", "¿Precio?", now - timedelta(minutes=20))
        await _message(lead_id, "vendedor", "S/ 300", now - timedelta(minutes=19), wa_message_id="wamid.second")

        for wamid in ("wamid.first", "wamid.second"):
            async with unit_of_work():
                await SqlMessageStore().record_status_event(
                    _ad_status(wamid, now=now), occurred_at=now, webhook_event_id=None,
                )
        flagged = await _flagged(lead_id)

    assert flagged == ["¡Hola! Quiero más información"]


async def test_a_message_in_the_middle_of_a_conversation_is_not_taken_for_the_ad(tenant):
    """En la coexistencia lo contestado desde el celular no dejaba estado: el
    primer ``referral_conversion`` guardado podía ser de una respuesta
    posterior, y el relleno del 2026-11-28 marcaba un "ok" a mitad de
    conversación. Un anuncio abre la conversación; si el chat venía activo,
    no se marca nada."""
    lead_id = str(uuid4())
    now = datetime.now(timezone.utc).replace(microsecond=0)
    with tenant_context(tenant):
        await ensure_lead_stub(lead_id, now - timedelta(hours=3), None)
        await _message(lead_id, "cliente", "¿Tienen cita mañana?", now - timedelta(hours=3))
        await _message(lead_id, "vendedor", "Sí, a las 2 pm", now - timedelta(hours=2), wa_message_id="wamid.phone")
        await _message(lead_id, "cliente", "ok", now - timedelta(minutes=10))
        await _message(lead_id, "vendedor", "Listo", now - timedelta(minutes=8), wa_message_id="wamid.later")

        async with unit_of_work():
            await SqlMessageStore().record_status_event(
                _ad_status("wamid.later", now=now), occurred_at=now, webhook_event_id=None,
            )
        flagged = await _flagged(lead_id)

    assert flagged == []
