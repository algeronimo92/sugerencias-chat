"""Canal del lead en la lista de chats contra PostgreSQL.

La lista y la ficha marcan si el lead escribió por WhatsApp, por Instagram o
por los dos (unido a mano), y la bandeja filtra por canal. El canal sale de
sus identidades: un lead de Instagram no tiene teléfono.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import update

from app.db.models.conversations import WspMessage
from app.db.models.leads import Lead, WhatsAppIdentity
from app.db.uow import session_scope
from app.integrations.whatsapp.identity import INSTAGRAM_ORIGIN, ContactIdentity, resolve_whatsapp_identity
from app.modules.conversations.chat_queries import LeadFilters, fetch_chat, fetch_chats
from app.modules.leads.infrastructure.repository import ensure_lead_stub
from app.tenancy.context import tenant_context
from tests.postgres_fixtures import app_engine, pg_dsn, tenant  # noqa: F401


async def _lead(name: str, *, phone: str | None = None, identities: tuple[str, ...] = (), minutes_ago: int = 0) -> str:
    lead_id = str(uuid4())
    await ensure_lead_stub(lead_id, None, None)
    async with session_scope() as session:
        await session.execute(update(Lead).where(Lead.id == lead_id).values(nombre=name, telefono=phone))
        for kind in identities:
            session.add(WhatsAppIdentity(
                phone_number_id="cuenta", identifier=f"{kind}-{uuid4().hex}", kind=kind, lead_id=lead_id,
            ))
        session.add(WspMessage(
            chat_id=lead_id, sender="cliente", content="hola",
            sent_at=datetime.now(timezone.utc) - timedelta(minutes=minutes_ago),
        ))
    return lead_id


async def test_each_chat_says_which_channels_its_lead_wrote_from(tenant) -> None:
    with tenant_context(tenant):
        whatsapp = await _lead("WhatsApp", phone="51999000111", identities=("wa_id",), minutes_ago=1)
        bsuid = await _lead("Sin número", identities=("user_id",), minutes_ago=2)
        instagram = await _lead("Instagram", identities=("igsid",), minutes_ago=3)
        both = await _lead("Unido", phone="51999000222", identities=("wa_id", "igsid"), minutes_ago=4)

        channels = {item["chat_id"]: item["channels"] for item in (await fetch_chats())["items"]}
        assert channels[whatsapp] == ["whatsapp"]
        assert channels[bsuid] == ["whatsapp"]
        assert channels[instagram] == ["instagram"]
        assert channels[both] == ["whatsapp", "instagram"]
        # La ficha lee el mismo chat.
        assert (await fetch_chat(instagram))["channels"] == ["instagram"]


async def test_the_inbox_filters_by_channel(tenant) -> None:
    with tenant_context(tenant):
        await _lead("WhatsApp", phone="51999000333", minutes_ago=1)
        await _lead("Instagram", identities=("igsid",), minutes_ago=2)
        await _lead("Unido", phone="51999000444", identities=("igsid",), minutes_ago=3)

        def names(page: dict) -> list[str]:
            return [item["name"] for item in page["items"]]

        assert names(await fetch_chats(filters=LeadFilters(channel="instagram"))) == ["Instagram", "Unido"]
        assert names(await fetch_chats(filters=LeadFilters(channel="whatsapp"))) == ["WhatsApp", "Unido"]


async def test_a_lead_born_on_instagram_has_instagram_as_its_origin(tenant) -> None:
    with tenant_context(tenant):
        by_instagram = await resolve_whatsapp_identity(ContactIdentity(
            phone_number_id="cuenta", wa_id=None, user_id=None, igsid=f"ig-{uuid4().hex}",
        ))
        by_whatsapp = await resolve_whatsapp_identity(ContactIdentity(
            phone_number_id="numero", wa_id="51999000555", user_id=None,
        ))
        async with session_scope() as session:
            assert (await session.get(Lead, by_instagram.chat_id)).origen == INSTAGRAM_ORIGIN
            # WhatsApp sigue como antes: el origen lo pone el anuncio o el análisis.
            assert (await session.get(Lead, by_whatsapp.chat_id)).origen is None
