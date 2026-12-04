"""La lista de chats se ordena por ``leads.last_message_at`` (auditoría 11, P1).

La columna la mantiene un trigger sobre ``wsp_messages`` y tiene que valer
lo mismo que el último mensaje que muestra la fila: si se desfasan, la lista
queda en un orden y la paginación por cursor salta o repite chats.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import select, update

from app.db.models.conversations import WspMessage
from app.db.models.leads import Lead
from app.db.uow import session_scope
from app.modules.conversations.chat_queries import fetch_chats
from app.modules.leads.infrastructure.repository import ensure_lead_stub
from app.tenancy.context import tenant_context
from tests.postgres_fixtures import app_engine, pg_dsn, tenant  # noqa: F401

NOW = datetime.now(timezone.utc).replace(microsecond=0)


async def _lead(name: str) -> str:
    lead_id = str(uuid4())
    await ensure_lead_stub(lead_id, None, None)
    async with session_scope() as session:
        await session.execute(update(Lead).where(Lead.id == lead_id).values(nombre=name))
    return lead_id


async def _message(lead_id: str, minutes_ago: int, *, sender: str = "cliente", message_type: str = "text") -> None:
    async with session_scope() as session:
        session.add(WspMessage(
            chat_id=lead_id, sender=sender, content="hola", message_type=message_type,
            sent_at=NOW - timedelta(minutes=minutes_ago),
        ))


async def _last_message_at(lead_id: str) -> datetime | None:
    async with session_scope() as session:
        return await session.scalar(select(Lead.last_message_at).where(Lead.id == lead_id))


async def test_the_trigger_follows_the_newest_message_and_ignores_reactions(tenant) -> None:
    with tenant_context(tenant):
        lead_id = await _lead("Ana")
        assert await _last_message_at(lead_id) is None

        await _message(lead_id, 10)
        assert await _last_message_at(lead_id) == NOW - timedelta(minutes=10)

        # La respuesta del vendedor también cuenta: la lista es por actividad.
        await _message(lead_id, 5, sender="vendedor")
        assert await _last_message_at(lead_id) == NOW - timedelta(minutes=5)

        # Un mensaje que llega fuera de orden (más viejo) no la hace retroceder.
        await _message(lead_id, 30)
        assert await _last_message_at(lead_id) == NOW - timedelta(minutes=5)

        # Una reacción es un badge, no el último mensaje (mismo criterio del hilo).
        await _message(lead_id, 1, message_type="reaction")
        assert await _last_message_at(lead_id) == NOW - timedelta(minutes=5)


async def test_the_list_is_ordered_and_paged_by_last_activity(tenant) -> None:
    with tenant_context(tenant):
        silent = await _lead("Sin mensajes")
        old = await _lead("Vieja")
        await _message(old, 120)
        recent = await _lead("Reciente")
        await _message(recent, 60)
        # Dos chats con el mismo instante: desempata el id, sin saltar ninguno.
        tie_a, tie_b = await _lead("Empate A"), await _lead("Empate B")
        await _message(tie_a, 30)
        await _message(tie_b, 30)
        # Un chat viejo que recibe un mensaje nuevo sube al tope.
        revived = await _lead("Revive")
        await _message(revived, 500)
        await _message(revived, 2, sender="vendedor")

        ties = [name for _id, name in sorted([(tie_a, "Empate A"), (tie_b, "Empate B")], reverse=True)]
        expected = ["Revive", *ties, "Reciente", "Vieja", "Sin mensajes"]
        seen: list[str] = []
        cursor: dict | None = None
        while True:
            page = await fetch_chats(
                limit=2,
                cursor_ts=cursor["timestamp"] if cursor else None,
                cursor_id=cursor["chat_id"] if cursor else None,
            )
            seen += [item["name"] for item in page["items"]]
            if not page["has_more"]:
                break
            cursor = page["items"][-1]

        assert seen == expected
        assert silent in {item["chat_id"] for item in (await fetch_chats())["items"]}
