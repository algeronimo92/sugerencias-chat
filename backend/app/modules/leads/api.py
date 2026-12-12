"""Adaptador HTTP de leads.

Valida la entrada, llama a un comando o a una consulta y devuelve la tarjeta
del chat. No traduce errores (lo hace el handler de ``DomainError``) ni avisa
por WebSocket (lo hacen los suscriptores de los eventos del lead).
"""

import logging

from fastapi import APIRouter, Depends, HTTPException, Query

from app.core.phone_utils import PhoneValidationError, normalize_phone
from app.modules.auth.public import User
from app.modules.conversations.ports.chat_queries import CHATS_PAGE_SIZE
from app.modules.leads.kanban_queries import KANBAN_PAGE_SIZE
from app.modules.auth.public import Permission, can, get_current_user, list_active_sellers, require_permission
from app.modules.catalogs.ports.custom_fields import CustomFieldError, normalize_values
from app.modules.conversations.ports.chat_queries import LeadFilters, fetch_chat, fetch_chats, search_chat_messages
from app.modules.conversations.ports.inbox_queries import fetch_inbox_counts, fetch_total_unread_chat_count
from app.modules.leads.application import commands
from app.modules.leads.attribution.commands import queue_registration_conversion
from app.modules.leads.domain.lead import Actor
from app.modules.leads.kanban_queries import fetch_kanban_counts, fetch_kanban_snapshot, fetch_kanban_stage
from app.modules.leads.queries import list_lead_activity
from app.modules.leads.schemas import (
    InboxCounts,
    PhoneConfig,
    UnreadCount,
    Chat,
    ChatPage,
    KanbanPage,
    KanbanSnapshot,
    LeadActivityItem,
    LeadCreate,
    LeadMergeRequest,
    LeadRegister,
    LeadRegistration,
    LeadStageKey,
    LeadStageUpdate,
    LeadUpdate,
    MessageSearchPage,
    SellerItem,
    ServiceInterestReassign,
    ServiceInterestReassignResult,
)
from app.modules.leads.updates import lead_column_values
from app.modules.leads.visibility import require_visible_lead, seller_scope
from app.modules.platform.public import effective_country_code


# Toda ruta que recibe un lead por id pasa por la visibilidad del vendedor
# (ver leads/visibility.py); las listas la aplican en sus filtros.
# La lectura (``leads.view``) la exige bootstrap para todo el router.
require_leads_edit = require_permission(Permission.LEADS_EDIT)

router = APIRouter(prefix="/api/chats", tags=["chats"], dependencies=[Depends(require_visible_lead)])
logger = logging.getLogger(__name__)


async def _chat_or_404(chat_id: str) -> dict:
    chat = await fetch_chat(chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Lead no encontrado")
    return chat


async def _normalized_phone(raw: str) -> str:
    try:
        return normalize_phone(raw, await effective_country_code())
    except PhoneValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


async def _lead_filters(
    user: User = Depends(get_current_user),
    unread_only: bool = False,
    stages: str | None = None,
    tag_ids: str | None = None,
    tag_mode: str = Query(default="any", pattern="^(any|all)$"),
    service: str | None = None,
    seller_id: int | None = Query(default=None, ge=1),
    origin: str | None = None,
    last_sender: str | None = Query(default=None, pattern="^(cliente|vendedor)$"),
    inactive_days: int | None = Query(default=None, ge=1, le=3650),
    waiting_time: str | None = Query(default=None, pattern="^(any|fresh|warning|urgent)$"),
    automation_paused: bool = False,
    unassigned: bool = False,
    conversation: str | None = Query(default=None, pattern="^(open|closed)$"),
    channel: str | None = Query(default=None, pattern="^(whatsapp|instagram)$"),
) -> LeadFilters:
    """Los filtros de la bandeja, iguales para la lista de chats y para la
    búsqueda por mensaje."""
    try:
        # Una clave inexistente no es un error: simplemente no filtra nada
        # (puede venir de un filtro guardado antes de borrar la etapa).
        parsed_stages = tuple(value for value in stages.split(",") if value) if stages else None
        parsed_tag_ids = tuple(int(value) for value in tag_ids.split(",") if value) if tag_ids else None
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Filtros inválidos")
    return LeadFilters(
        unread_only=unread_only,
        stages=parsed_stages,
        tag_ids=parsed_tag_ids,
        tag_mode=tag_mode,
        service=service,
        seller_id=seller_id,
        origin=origin,
        last_sender=last_sender,
        inactive_days=inactive_days,
        waiting_time=waiting_time,
        automation_paused=automation_paused,
        unassigned=unassigned,
        conversation=conversation,
        channel=channel,
        owner_id=await seller_scope(user),
    )


@router.get("", response_model=ChatPage)
async def get_chats(
    search: str | None = None,
    cursor_ts: str | None = None,
    cursor_id: str | None = None,
    limit: int = CHATS_PAGE_SIZE,
    cursor_rank: int | None = Query(default=None, ge=0, le=2),
    # "contacts": solo los leads que matchean por sus datos (la sección
    # "Contactos" del buscador). Por defecto, también los que matchean por
    # un mensaje, como lo piden las versiones anteriores de la app.
    search_in: str = Query(default="all", pattern="^(all|contacts)$"),
    # "waiting": solo los que esperan respuesta, del que más espera al que
    # menos. Con una búsqueda no aplica.
    order: str = Query(default="recent", pattern="^(recent|waiting)$"),
    filters: LeadFilters = Depends(_lead_filters),
):
    try:
        return await fetch_chats(
            search.strip() if search else None,
            cursor_ts,
            cursor_id,
            limit,
            filters,
            cursor_rank,
            search_in,
            order,
        )
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Filtros inválidos")
    except Exception:
        logger.exception("Error inesperado al listar chats")
        raise HTTPException(status_code=500, detail="Error interno al listar chats")


# Antes de las rutas con `{chat_id}`: si no, "message-search" se leería como
# el id de un chat.
@router.get("/message-search", response_model=MessageSearchPage)
async def get_message_search(
    search: str = Query(min_length=1, max_length=200),
    cursor_ts: str | None = None,
    cursor_id: int | None = Query(default=None, ge=1),
    limit: int = Query(default=CHATS_PAGE_SIZE, ge=1, le=100),
    filters: LeadFilters = Depends(_lead_filters),
):
    """Los mensajes que contienen la búsqueda, uno por fila y del más nuevo al
    más viejo: la sección "Mensajes" del buscador."""
    try:
        return await search_chat_messages(search.strip(), cursor_ts, cursor_id, limit, filters)
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="Filtros inválidos")


@router.get("/unread-count", response_model=UnreadCount)
async def get_unread_count(user: User = Depends(get_current_user)):
    """Cantidad de chats no leídos; solo baja al marcar uno como visto."""
    return {"count": await fetch_total_unread_chat_count(await seller_scope(user))}


@router.get("/counts", response_model=InboxCounts)
async def get_inbox_counts(
    filters: LeadFilters = Depends(_lead_filters),
    user: User = Depends(get_current_user),
):
    """Chats en cada bandeja (todas, no leídos, mías, sin asignar, abiertas,
    cerradas, esperando respuesta y por etapa), con los filtros de la lista."""
    return await fetch_inbox_counts(filters, user.id)


@router.get("/kanban/counts", response_model=dict[str, int])
async def get_kanban_counts(search: str | None = None, user: User = Depends(get_current_user)):
    return await fetch_kanban_counts(search.strip() if search else None, await seller_scope(user))


@router.get("/kanban/snapshot", response_model=KanbanSnapshot)
async def get_kanban_snapshot(search: str | None = None, user: User = Depends(get_current_user)):
    return await fetch_kanban_snapshot(search.strip() if search else None, owner_id=await seller_scope(user))


@router.get("/kanban/{stage}", response_model=KanbanPage)
async def get_kanban_stage(
    stage: LeadStageKey,
    search: str | None = None,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=KANBAN_PAGE_SIZE, ge=1, le=100),
    user: User = Depends(get_current_user),
):
    return await fetch_kanban_stage(
        stage, search.strip() if search else None, offset, limit, owner_id=await seller_scope(user),
    )


# Antes de las rutas con `{chat_id}`: "service-interest" no es un lead.
@router.post("/service-interest/reassign", response_model=ServiceInterestReassignResult)
async def reassign_service_interest(
    body: ServiceInterestReassign, admin: User = Depends(require_permission(Permission.CATALOGS_MANAGE)),
):
    """Pasa todos los leads con ``from_service`` como servicio de interés a
    ``to_service`` (otro servicio activo) o los deja sin servicio. Lo usa
    Catálogos para poder eliminar un servicio que usan muchos leads."""
    to_service = (body.to_service or "").strip() or None
    updated = await commands.reassign_service_interest(
        body.from_service, to_service, actor=Actor.user(admin.id),
    )
    return {"updated": updated}


@router.patch("/{chat_id}/stage", response_model=Chat)
async def move_chat_stage(chat_id: str, body: LeadStageUpdate, user: User = Depends(require_leads_edit)):
    await commands.change_stage(chat_id, body.stage, actor=Actor.user(user.id), lost_reason=body.razon_perdido)
    return await _chat_or_404(chat_id)


@router.post("", response_model=Chat, status_code=201)
async def create_chat(body: LeadCreate, user: User = Depends(require_leads_edit)):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="El nombre es obligatorio")
    digits = await _normalized_phone(body.phone)

    if not can(user, Permission.LEADS_ASSIGN) and body.vendedor_id not in (None, user.id):
        raise HTTPException(status_code=403, detail="Tu rol no puede asignar el lead a otra persona")
    vendedor_id = body.vendedor_id
    # Si solo ve sus leads, uno que crea sin asignar desaparecería de su lista
    # en cuanto lo guarda.
    if vendedor_id is None and await seller_scope(user) is not None:
        vendedor_id = user.id

    try:
        custom_fields = await normalize_values("lead", body.custom_fields, require_required=True)
    except CustomFieldError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    # Meta no ofrece consultar si un número tiene WhatsApp: el wa_id tipeado
    # se usa tal cual y, si Meta lo normaliza al enviar, el outbox suma el
    # que informe como alias del lead.
    lead_id = await commands.create_lead(
        digits,
        name,
        actor=Actor.user(user.id),
        servicio_interes=body.servicio_interes,
        vendedor_id=vendedor_id,
        origen=body.origen,
        notas=body.notas,
        secondary_phone=body.secondary_phone,
        custom_fields=custom_fields,
    )
    return await _chat_or_404(lead_id)


@router.patch("/{chat_id}", response_model=Chat)
async def update_chat(chat_id: str, body: LeadUpdate, user: User = Depends(require_leads_edit)):
    if "vendedor_id" in body.model_fields_set and not can(user, Permission.LEADS_ASSIGN) and body.vendedor_id != user.id:
        raise HTTPException(status_code=403, detail="Tu rol no puede reasignar ni quitar el vendedor")
    values = lead_column_values(body.model_dump(exclude_unset=True))

    # El teléfono ya no es la identidad del lead. Al cambiarlo solo se actualiza
    # su alias externo; el chat_id interno permanece estable.
    new_phone = values.pop("telefono", None)
    digits = await _normalized_phone(new_phone) if new_phone else None
    await commands.edit_lead(chat_id, values, actor=Actor.user(user.id), phone=digits)
    return await _chat_or_404(chat_id)


@router.post("/{chat_id}/register", response_model=LeadRegistration)
async def register_chat(chat_id: str, body: LeadRegister, user: User = Depends(require_leads_edit)):
    """"Registrar" desde el chat: guarda los datos de la persona y, si vino de
    un anuncio, encola su LeadSubmitted. A Meta no viajan los datos, solo el
    clic. El evento se encola después de guardar y lo que pasó se devuelve
    para que el chat lo diga en vez de prometer un envío."""
    extra = {"secondary_phone": body.secondary_phone} if "secondary_phone" in body.model_fields_set else {}
    await commands.register_lead(
        chat_id, nombres=body.nombres, apellidos=body.apellidos, dni=body.dni, email=body.email,
        actor=Actor.user(user.id), **extra,
    )
    meta_event = await queue_registration_conversion(chat_id)
    return {"chat": await _chat_or_404(chat_id), "meta_event": meta_event}


@router.get("/sellers", response_model=list[SellerItem])
async def get_sellers():
    return await list_active_sellers()


@router.get("/phone-config", response_model=PhoneConfig)
async def get_phone_config():
    """Código de país por defecto para el form de leads. Existe aparte de
    /api/settings porque aquel es admin-only y los vendedores también crean
    leads."""
    return {"default_country_code": await effective_country_code()}


@router.get("/{chat_id}", response_model=Chat)
async def get_chat(chat_id: str):
    return await _chat_or_404(chat_id)


@router.post("/{chat_id}/no-show", response_model=Chat)
async def register_no_show(chat_id: str, user: User = Depends(require_leads_edit)):
    """El vendedor confirma que el cliente no llegó a la cita agendada."""
    await commands.register_no_show(chat_id, actor=Actor.user(user.id))
    return await _chat_or_404(chat_id)


@router.delete("/{chat_id}", status_code=204)
async def delete_chat(chat_id: str, admin: User = Depends(require_permission(Permission.LEADS_DELETE))):
    """Borra el lead y todo su historial (mensajes, tareas, notas). No se
    puede deshacer: sin soft-delete, es un permiso aparte y solo del admin
    salvo que el negocio lo dé."""
    await commands.delete_lead(chat_id, actor=Actor.user(admin.id))


@router.post("/{chat_id}/merge", response_model=Chat)
async def merge_chat(chat_id: str, body: LeadMergeRequest, admin: User = Depends(require_permission(Permission.LEADS_MERGE))):
    """Fusiona `other_id` (se borra) dentro de `chat_id` (se conserva)."""
    await commands.merge_leads(body.other_id, chat_id, actor=Actor.user(admin.id))
    return await _chat_or_404(chat_id)


@router.post("/{chat_id}/tags/{tag_id}", response_model=Chat)
async def add_chat_tag(chat_id: str, tag_id: int, user: User = Depends(require_leads_edit)):
    await commands.assign_tag(chat_id, tag_id, actor=Actor.user(user.id))
    return await _chat_or_404(chat_id)


@router.delete("/{chat_id}/tags/{tag_id}", response_model=Chat)
async def delete_chat_tag(chat_id: str, tag_id: int, user: User = Depends(require_leads_edit)):
    await commands.remove_tag(chat_id, tag_id, actor=Actor.user(user.id))
    return await _chat_or_404(chat_id)


@router.get("/{chat_id}/activity", response_model=list[LeadActivityItem])
async def get_chat_activity(chat_id: str, limit: int = Query(default=50, ge=1, le=200)):
    return await list_lead_activity(chat_id, limit)
