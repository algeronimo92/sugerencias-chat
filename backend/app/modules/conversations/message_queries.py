from datetime import datetime, timezone

from sqlalchemy import Text, and_, func, or_, select

from app.db.models.leads import Lead
from app.db.models.conversations import WspMessage
from app.integrations.meta_webhook.projection import reply_identifier
from app.core.time_format import iso_utc_micros as _fmt_ts
from app.db.uow import session_scope
from app.modules.conversations.domain.calls import PERMISSION_REQUEST_SUBTYPE
from app.modules.conversations.domain.delivery import delivery_state_of


async def fetch_chat_signature() -> str:
    """Firma liviana del estado de los mensajes, usada para detectar mensajes nuevos como respaldo del webhook."""
    stmt = select(func.count(WspMessage.id), func.max(WspMessage.sent_at))
    async with session_scope() as session:
        count, last_sent = (await session.execute(stmt)).one()
    return f"{count}:{last_sent.isoformat() if last_sent else ''}"


async def fetch_latest_message_cursor() -> tuple[datetime, int] | None:
    """Cursor del último mensaje existente, sin recuperar su contenido.

    El monitor lo toma al iniciar para no volver a disparar automatizaciones por
    todo el historial. A partir de ahí avanza por ``(sent_at, id)``.
    """
    stmt = (
        select(WspMessage.sent_at, WspMessage.id)
        .order_by(WspMessage.sent_at.desc(), WspMessage.id.desc())
        .limit(1)
    )
    async with session_scope() as session:
        row = (await session.execute(stmt)).first()
    if row is None:
        return None
    return row.sent_at, int(row.id)


def _message_notification_stmt():
    return select(
        WspMessage.id,
        WspMessage.wa_message_id,
        WspMessage.chat_id,
        WspMessage.sender,
        WspMessage.content,
        WspMessage.message_type,
        WspMessage.message_subtype,
        WspMessage.provider_payload,
        WspMessage.sent_at,
        Lead.nombre,
    ).outerjoin(Lead, Lead.id == WspMessage.chat_id)


def _message_notification_payload(row) -> dict:
    return {
        # Se serializa como texto para que IDs bigint no pierdan precisión en JS.
        "message_id": row["wa_message_id"] or str(row["id"]),
        "chat_id": row["chat_id"],
        "sender": row["sender"],
        "content": row["content"],
        "message_type": row["message_type"],
        "message_subtype": row["message_subtype"],
        # El id que eligió el cliente (botón, lista, botón de plantilla): lo
        # usan las automatizaciones para ramificar por respuesta.
        "reply_id": reply_identifier(row["message_type"], row["provider_payload"]),
        "sent_at": _fmt_ts(row["sent_at"]),
        "name": row["nombre"],
    }


async def fetch_messages_after_cursor(
    cursor: tuple[datetime, int] | None,
    limit: int = 500,
) -> list[tuple[tuple[datetime, int], dict]]:
    """Mensajes posteriores al cursor, en orden estable y sin saltos.

    Devuelve también el cursor de cada fila para que el monitor pueda paginar y
    reanudar aun cuando varios mensajes compartan el mismo ``sent_at``.
    """
    stmt = (
        _message_notification_stmt()
        .order_by(WspMessage.sent_at.asc(), WspMessage.id.asc())
        .limit(limit)
    )
    if cursor is not None:
        cursor_ts, cursor_id = cursor
        stmt = stmt.where(or_(
            WspMessage.sent_at > cursor_ts,
            and_(WspMessage.sent_at == cursor_ts, WspMessage.id > cursor_id),
        ))

    async with session_scope() as session:
        rows = (await session.execute(stmt)).mappings().all()

    return [
        ((row["sent_at"], int(row["id"])), _message_notification_payload(row))
        for row in rows
    ]


async def fetch_message_by_wa_id(wa_message_id: str) -> dict | None:
    """Payload de notificación de un mensaje concreto.

    Se busca por el ``wa_message_id`` recién guardado, así dos mensajes que
    entran casi a la vez no se pisan (buscar "el último" podía devolver el del
    otro chat)."""
    stmt = (
        _message_notification_stmt()
        .where(WspMessage.wa_message_id == wa_message_id)
        .order_by(WspMessage.id.desc())
        .limit(1)
    )
    async with session_scope() as session:
        row = (await session.execute(stmt)).mappings().first()

    if row is None:
        return None
    return _message_notification_payload(row)


async def last_call_permission_requester(chat_id: str) -> int | None:
    """Quién le pidió por última vez a ese cliente permiso para llamarlo.

    None si nadie del equipo lo pidió: el cliente puede dar el permiso por su
    cuenta, o el pedido pudo salir de una automatización.
    """
    async with session_scope() as session:
        return await session.scalar(
            select(WspMessage.sent_by_user_id)
            .where(
                WspMessage.chat_id == chat_id,
                WspMessage.sender == "vendedor",
                WspMessage.message_subtype == PERMISSION_REQUEST_SUBTYPE,
                WspMessage.sent_by_user_id.isnot(None),
            )
            .order_by(WspMessage.id.desc())
            .limit(1)
        )


async def chat_wa_message_ids(chat_id: str, limit: int = 2000) -> list[tuple[int, str]]:
    """``(id, wa_message_id)`` de los mensajes del chat, más recientes primero.

    Para quien tenga que reconocer un mensaje por algo más que su
    ``wa_message_id`` literal (el mismo mensaje puede llegar con otro)."""
    async with session_scope() as session:
        rows = (await session.execute(
            select(WspMessage.id, WspMessage.wa_message_id)
            .where(WspMessage.chat_id == chat_id, WspMessage.wa_message_id.isnot(None))
            .order_by(WspMessage.id.desc())
            .limit(limit)
        )).all()
    return [(int(row.id), row.wa_message_id) for row in rows]


async def chat_id_for_wa_message(wa_message_id: str) -> str | None:
    async with session_scope() as session:
        return await session.scalar(
            select(WspMessage.chat_id).where(WspMessage.wa_message_id == wa_message_id)
        )


async def phoneless_chats_mentioning(tail: str, *, since: datetime, limit: int = 2) -> list[str]:
    """Leads sin teléfono en cuyo chat el cliente escribió un número que
    termina en ``tail`` desde ``since``. Un contacto con nombre de usuario de
    WhatsApp llega sin número (solo con su BSUID) y suele dictarlo en el chat
    al agendar: así se reconoce su lead antes de crearle uno duplicado (cita
    361: la clienta escribió su número 13 minutos antes de que le cargaran la cita).

    Compara solo dígitos, así "987 654 321" o "+51987654321" también cuentan.
    La ventana corta y el filtro por remitente mantienen la consulta liviana.
    """
    digits = func.regexp_replace(func.coalesce(WspMessage.content, ""), r"\D", "", "g", type_=Text)
    stmt = (
        select(WspMessage.chat_id)
        .join(Lead, Lead.id == WspMessage.chat_id)
        .where(
            Lead.telefono.is_(None),
            WspMessage.sender == "cliente",
            WspMessage.sent_at >= since,
            # ``tail`` sale de un E.164 normalizado: solo dígitos, sin comodines.
            digits.like(f"%{tail}%"),
        )
        .distinct()
        .limit(limit)
    )
    async with session_scope() as session:
        return list((await session.execute(stmt)).scalars().all())


async def delivery_states(message_ids: list[int]) -> dict[int, str]:
    """En qué quedó cada mensaje saliente (ver ``delivery_state_of``). Los que
    ya no existen o no pasaron por la cola de envío no aparecen."""
    if not message_ids:
        return {}
    async with session_scope() as session:
        rows = (await session.execute(
            select(WspMessage.id, WspMessage.outbox_status, WspMessage.meta_status)
            .where(WspMessage.id.in_(message_ids))
        )).all()
    states = {message_id: delivery_state_of(outbox_status, meta_status) for message_id, outbox_status, meta_status in rows}
    return {message_id: state for message_id, state in states.items() if state is not None}

