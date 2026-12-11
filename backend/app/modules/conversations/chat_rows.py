"""La tarjeta de un chat tal como la sirven la bandeja y el kanban: la fila
de la consulta convertida a dict, con sus etiquetas."""

from sqlalchemy import select, true

from app.core.time_format import iso_utc_micros
from app.db.models.catalogs import LeadTag
from app.db.models.leads import LeadTagAssignment

CHATS_PAGE_SIZE = 30
MESSAGES_PAGE_SIZE = 50
# Cuántas dimensiones de multimedia se miden a la vez al abrir un historial.
MEDIA_DIMENSION_CONCURRENCY = 6

_fmt_ts = iso_utc_micros


def _channels(row) -> list[str]:
    """Por dónde escribió el lead, para el ícono de la lista y la ficha. Una
    fila sin las columnas (consultas que no las piden) es de WhatsApp, como
    todo lo anterior al canal de Instagram."""
    if "has_instagram" not in row:
        return ["whatsapp"]
    channels = [name for name in ("whatsapp", "instagram") if row[f"has_{name}"]]
    return channels or ["whatsapp"]


def _row_to_chat(row, tags: list[dict] | None = None) -> dict:
    stage = row["stage"]
    return {
        "chat_id": row["chat_id"],
        "phone": row["phone"],
        "secondary_phone": row["secondary_phone"] if "secondary_phone" in row else None,
        "username": row["username"] if "username" in row else None,
        "name": row["name"],
        "servicio_interes": row["servicio_interes"],
        "vendedor_id": row["vendedor_id"],
        "vendedor": row["vendedor"],
        "origen": row["origen"],
        "notas": row["notas"],
        "stage": stage,
        "con_especialista": row["con_especialista"],
        "automatizacion_pausada": row["automatizacion_pausada"],
        "conversacion_abierta": row["conversacion_abierta"],
        "conversacion_abierta_at": _fmt_ts(row["conversacion_abierta_at"]),
        "conversacion_cerrada_at": _fmt_ts(row["conversacion_cerrada_at"]),
        "conversacion_version": row["conversacion_version"],
        "razon_perdido": row["razon_perdido"],
        "fecha_recontacto": row["fecha_recontacto"].isoformat() if row["fecha_recontacto"] else None,
        "proxima_cita": _fmt_ts(row["proxima_cita"]),
        "contador_noshow": row["contador_noshow"],
        "toques_seguimiento": row["toques_seguimiento"],
        "fecha_ultimo_toque": _fmt_ts(row["fecha_ultimo_toque"]),
        # De un mensaje eliminado no se sirve el texto ni en el preview: la
        # lista lo muestra como "Se eliminó este mensaje" a partir del flag.
        "last_message": None if row["last_message_deleted_at"] else row["last_message"],
        "last_message_sender": row["last_message_sender"],
        "last_message_type": row["last_message_type"] if "last_message_type" in row else None,
        "last_message_subtype": row["last_message_subtype"] if "last_message_subtype" in row else None,
        "last_message_deleted": row["last_message_deleted_at"] is not None,
        "timestamp": _fmt_ts(row["timestamp"]),
        "last_customer_message_at": _fmt_ts(row["last_customer_message_at"]),
        "unread_count": row["unread_count"],
        # Crudos para que el frontend decida el color del badge: "no leído"
        # a secas si nadie contestó, o "atendido por bot" si la última
        # respuesta automática es más nueva que la última lectura humana.
        "last_read_at": _fmt_ts(row["last_read_at"]),
        "last_automated_reply_at": _fmt_ts(row["last_automated_reply_at"]),
        "tags": tags or [],
        "channels": _channels(row),
        # Presentes solo cuando la consulta llevaba búsqueda activa.
        "search_rank": row["search_rank"] if "search_rank" in row else 2,
        "matched_message": row["matched_message"] if "matched_message" in row else None,
        "matched_message_id": row["matched_message_id"] if "matched_message_id" in row else None,
    }


def _tag_dict(row) -> dict:
    return {"id": row["id"], "name": row["name"], "color": row["color"]}


async def _tags_by_lead(session, chat_ids: list[str]) -> dict[str, list[dict]]:
    if not chat_ids:
        return {}
    stmt = (
        select(
            LeadTagAssignment.lead_id,
            LeadTag.id,
            LeadTag.name,
            LeadTag.color,
        )
        .join(LeadTag, LeadTag.id == LeadTagAssignment.tag_id)
        .where(LeadTagAssignment.lead_id.in_(chat_ids), LeadTag.is_active == true())
        .order_by(LeadTag.name.asc())
    )
    rows = (await session.execute(stmt)).mappings().all()
    result: dict[str, list[dict]] = {chat_id: [] for chat_id in chat_ids}
    for row in rows:
        result[row["lead_id"]].append(_tag_dict(row))
    return result
