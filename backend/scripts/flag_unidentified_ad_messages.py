"""Marca los saludos de anuncios que llegaron sin la referencia de Meta.

Desde el 2026-11-25 Meta manda parte de los mensajes de anuncios
Click-to-WhatsApp ("¡Hola! Quiero más información") sin ``referral``, aunque
el estado de la respuesta los cuenta como ``referral_conversion``. El webhook
ya los marca al recibir ese estado (``flag_ad_message_without_referral``);
este comando hace lo mismo con los estados guardados antes de ese cambio.

Recorre la primera respuesta de cada conversación de anuncio que Meta
informó (una por ``conversation.id``) y le aplica la misma regla. Repetirlo no
cambia nada: un mensaje ya marcado se salta.

Por defecto solo simula: escribe únicamente con ``--apply``.

Uso desde el contenedor del backend::

    python -m scripts.flag_unidentified_ad_messages --hostname dermicapro.cliniventas.com
    python -m scripts.flag_unidentified_ad_messages --hostname dermicapro.cliniventas.com --apply
"""

from __future__ import annotations

import argparse
import asyncio

from sqlalchemy import select

from app.db.models.conversations import WhatsAppMessageEvent
from app.db.session import close_engine
from app.db.uow import current_session, unit_of_work
from app.modules.conversations.domain.service_window import FREE_ENTRY_POINT_ORIGIN
from app.modules.conversations.infrastructure.sql_messages import flag_ad_message_without_referral
from app.tenancy.context import tenant_context
from app.tenancy.resolver import resolve_tenant_by_hostname


class _DryRun(Exception):
    """Deshace la transacción de la simulación."""


async def _first_replies() -> list[tuple[str, str]]:
    """(chat, wamid de la respuesta) de la primera respuesta de cada
    conversación de anuncio. Cada una se resuelve por separado: el orden no
    importa."""
    conversation = WhatsAppMessageEvent.provider_payload["conversation"]
    # Una sola expresión para DISTINCT ON y ORDER BY: construida dos veces,
    # cada una lleva su propio parámetro ("id" como $2 y como $7) y
    # PostgreSQL las da por distintas y rechaza la consulta.
    conversation_id = conversation["id"].astext
    stmt = (
        select(
            WhatsAppMessageEvent.chat_id,
            WhatsAppMessageEvent.wa_message_id,
        )
        .where(
            WhatsAppMessageEvent.kind == "status",
            WhatsAppMessageEvent.chat_id.is_not(None),
            conversation["origin"]["type"].astext == FREE_ENTRY_POINT_ORIGIN,
        )
        .order_by(
            WhatsAppMessageEvent.chat_id,
            conversation_id,
            WhatsAppMessageEvent.occurred_at,
            WhatsAppMessageEvent.id,
        )
        .distinct(WhatsAppMessageEvent.chat_id, conversation_id)
    )
    rows = (await current_session().execute(stmt)).all()
    return [(row.chat_id, row.wa_message_id) for row in rows]


async def _run(apply: bool) -> tuple[int, list[int]]:
    flagged: list[int] = []
    replies: list[tuple[str, str]] = []
    try:
        async with unit_of_work():
            replies = await _first_replies()
            for chat_id, wa_message_id in replies:
                message_id = await flag_ad_message_without_referral(chat_id, wa_message_id)
                if message_id is not None:
                    flagged.append(message_id)
            if not apply:
                raise _DryRun
    except _DryRun:
        pass
    return len(replies), flagged


async def _main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--hostname", required=True, help="Dominio principal del negocio")
    parser.add_argument("--apply", action="store_true", help="Escribe las marcas (sin esto solo simula)")
    args = parser.parse_args()
    try:
        context = await resolve_tenant_by_hostname(args.hostname)
        if context is None:
            raise SystemExit(f"No hay un negocio activo con el dominio {args.hostname}")
        with tenant_context(context):
            conversations, flagged = await _run(args.apply)
    finally:
        await close_engine()

    print(f"Conversaciones de anuncio revisadas: {conversations}")
    verb = "Marcados" if args.apply else "A marcar"
    print(f"{verb}: {len(flagged)} mensajes sin referencia")
    for message_id in flagged:
        print(f"  mensaje {message_id}")
    if flagged and not args.apply:
        print("Simulación: no se escribió nada. Repite con --apply para aplicarlo.")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_main()))
