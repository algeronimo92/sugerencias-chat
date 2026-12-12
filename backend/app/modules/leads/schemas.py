"""Contratos HTTP de leads."""

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Annotated, Literal
from pydantic import BaseModel, Field, StringConstraints
from app.modules.leads.domain.types import INITIAL_LEAD_STAGE, LEAD_STAGE_KEY_PATTERN
from app.modules.catalogs.public import Tag
from app.modules.auth.ports.types import UserRole


# Clave de una etapa del embudo del negocio (lead_stages.key). Ya no es una
# lista cerrada: aquí solo se valida la forma; que exista y esté activa lo
# decide app/modules/leads/stages.py contra las etapas del tenant.
LeadStageKey = Annotated[str, StringConstraints(pattern=LEAD_STAGE_KEY_PATTERN)]
LeadStageKindValue = Literal["open", "won", "lost"]
StageColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$", to_lower=True)]
StageName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class Chat(BaseModel):
    chat_id: str
    phone: str | None = None
    # Número informativo (llamadas, contacto alternativo), distinto del que
    # WhatsApp usa para enrutar mensajes. Texto libre, sin verificación contra
    # WhatsApp: puede ser un fijo, un celular de otra red, lo que sea.
    secondary_phone: str | None = None
    # Username público de WhatsApp/Meta. No todos los contactos tienen uno y
    # no es editable desde el CRM.
    username: str | None = None
    name: str | None = None
    # Datos de registro del paciente; los completa el vendedor desde el chat.
    apellidos: str | None = None
    dni: str | None = None
    email: str | None = None
    servicio_interes: str | None = None
    vendedor_id: int | None = None
    vendedor: str | None = None
    origen: str | None = None
    notas: str | None = None
    stage: LeadStageKey = INITIAL_LEAD_STAGE
    con_especialista: bool = False
    automatizacion_pausada: bool = False
    conversacion_abierta: bool = False
    conversacion_abierta_at: str | None = None
    conversacion_cerrada_at: str | None = None
    conversacion_version: int = 0
    razon_perdido: str | None = None
    # Fechas ya serializadas a ISO por _row_to_chat: fecha_recontacto es un
    # DATE (YYYY-MM-DD), las otras dos timestamps con zona.
    fecha_recontacto: str | None = None
    proxima_cita: str | None = None
    # Contadores que lleva el sistema, no editables desde el CRM.
    contador_noshow: int | None = None
    toques_seguimiento: int | None = None
    fecha_ultimo_toque: str | None = None
    last_message: str | None = None
    last_message_sender: str | None = None
    # Tipo y subtipo literales de Meta: la lista usa el mismo contrato que la
    # burbuja para resumir el mensaje.
    last_message_type: str | None = None
    last_message_subtype: str | None = None
    # El último mensaje se eliminó: `last_message` viene vacío y la lista
    # muestra "Se eliminó este mensaje" en vez del texto original.
    last_message_deleted: bool = False
    timestamp: str | None = None
    last_customer_message_at: str | None = None
    unread_count: int = 0
    # Crudos para que el frontend decida el color del badge de no leídos:
    # "atendido por bot" si last_automated_reply_at es más nuevo que last_read_at.
    last_read_at: str | None = None
    last_automated_reply_at: str | None = None
    tags: list[Tag] = Field(default_factory=list)
    # Por dónde escribió el lead. Los dos si se unió a mano el de WhatsApp
    # con el de Instagram de la misma persona.
    channels: list[Literal["whatsapp", "instagram"]] = Field(default_factory=lambda: ["whatsapp"])
    # Solo significativos con búsqueda activa. search_rank: 2 = match por
    # nombre/teléfono, 1 = por campos CRM, 0 = solo por un mensaje (en ese
    # caso matched_message trae el mensaje que contiene el término).
    search_rank: int = 2
    matched_message: str | None = None
    matched_message_id: int | None = None


class LeadActivityItem(BaseModel):
    id: int
    event_type: str
    actor_type: str
    actor_name: str | None = None
    old_value: dict | None = None
    new_value: dict | None = None
    metadata: dict | None = None
    created_at: str


class ChatPage(BaseModel):
    items: list[Chat]
    has_more: bool
    # Solo en la primera página de una búsqueda de contactos
    # (`search_in=contacts`): cuántos leads matchean en total.
    total: int | None = None


class MessageSearchHit(BaseModel):
    """Un mensaje que contiene la búsqueda, con lo justo del lead para
    nombrarlo en la lista de resultados."""
    message_id: int
    chat_id: str
    name: str | None = None
    username: str | None = None
    phone: str | None = None
    # El texto donde está el match: el del mensaje o, en un adjunto sin texto,
    # el resumen que generó la IA.
    text: str | None = None
    # "cliente" o "vendedor" (todo lo que mandó el negocio).
    sender: str
    message_type: str | None = None
    sent_at: str | None = None


class MessageSearchPage(BaseModel):
    items: list[MessageSearchHit]
    has_more: bool
    # Solo en la primera página. Con `total_capped` el número es un piso
    # ("1000+"): no se cuenta el historial entero.
    total: int | None = None
    total_capped: bool = False


class KanbanPage(BaseModel):
    items: list[Chat]
    has_more: bool


class KanbanSnapshot(BaseModel):
    # Una entrada por cada etapa del negocio (activas e inactivas), en orden.
    counts: dict[str, int]
    stages: dict[str, KanbanPage]


class LeadStageUpdate(BaseModel):
    stage: LeadStageKey
    # Solo se persiste al pasar a una etapa de tipo `lost` (como `perdido`);
    # se ignora en cualquier otra.
    razon_perdido: str | None = Field(default=None, max_length=500)


class LeadStageItem(BaseModel):
    """Etapa del embudo tal como la ve cualquier usuario del negocio."""

    key: str
    name: str
    color: str
    position: int
    kind: LeadStageKindValue
    is_active: bool
    description: str | None = None
    # La etapa inicial: no se puede borrar, desactivar ni volver no abierta.
    is_system: bool = False
    # A esta etapa pasa el lead al agendarle una cita. A lo sumo una.
    on_appointment: bool = False


class LeadStageAdminItem(LeadStageItem):
    lead_count: int = 0


class LeadStageCreate(BaseModel):
    name: StageName
    color: StageColor
    kind: LeadStageKindValue = "open"
    description: str | None = Field(default=None, max_length=500)


class LeadStagePatch(BaseModel):
    name: StageName | None = None
    color: StageColor | None = None
    kind: LeadStageKindValue | None = None
    is_active: bool | None = None
    description: str | None = Field(default=None, max_length=500)
    # Marcarla desmarca la que estaba: el negocio elige una sola.
    on_appointment: bool | None = None


class LeadStageOrder(BaseModel):
    keys: list[LeadStageKey] = Field(min_length=1, max_length=100)


class ServiceInterestReassign(BaseModel):
    """Pasar a todos los leads de un servicio de interés a otro, o a ninguno."""

    from_service: str = Field(min_length=1, max_length=120)
    # None: los deja sin servicio.
    to_service: str | None = Field(default=None, max_length=120)


class ServiceInterestReassignResult(BaseModel):
    updated: int


class LeadMergeRequest(BaseModel):
    # El lead de la URL es el destino (se conserva); este es el origen, que se
    # borra tras mover todo su historial al destino.
    other_id: str


class LeadCreate(BaseModel):
    phone: str
    name: str
    servicio_interes: str | None = None
    vendedor_id: int | None = None
    origen: str | None = None
    notas: str | None = None
    secondary_phone: str | None = None
    custom_fields: dict[str, Any] = Field(default_factory=dict)


class LeadUpdate(BaseModel):
    phone: str | None = None
    secondary_phone: str | None = None
    name: str | None = None
    apellidos: str | None = Field(default=None, max_length=200)
    # Solo dígitos: el DNI peruano tiene 8, pero un carné de extranjería
    # tiene 9 y no se quiere rechazar. Vacío o null lo borra.
    dni: str | None = Field(default=None, pattern=r"^\d{0,12}$")
    email: str | None = Field(default=None, max_length=254, pattern=r"^$|^[^@\s]+@[^@\s]+\.[^@\s]+$")
    servicio_interes: str | None = None
    vendedor_id: int | None = None
    origen: str | None = None
    notas: str | None = None
    con_especialista: bool | None = None
    automatizacion_pausada: bool | None = None
    conversacion_abierta: bool | None = None
    razon_perdido: str | None = Field(default=None, max_length=500)
    fecha_recontacto: date | None = None
    proxima_cita: datetime | None = None


class LeadRegister(BaseModel):
    """Lo que pide el botón "Registrar" del chat. Las mismas reglas de forma
    que LeadUpdate para el DNI y el correo."""
    nombres: str = Field(min_length=1, max_length=200)
    apellidos: str = Field(min_length=1, max_length=200)
    dni: str | None = Field(default=None, pattern=r"^\d{0,12}$")
    email: str | None = Field(default=None, max_length=254, pattern=r"^$|^[^@\s]+@[^@\s]+\.[^@\s]+$")
    # El número para llamar o, en un lead de Instagram, el único que hay. El de
    # WhatsApp es la identidad del lead y se cambia solo desde la ficha. Si no
    # viene (un cliente anterior a este campo) no se toca lo guardado.
    secondary_phone: str | None = None


class LeadRegistration(BaseModel):
    chat: Chat
    # Qué pasó con el LeadSubmitted para Meta, para que el chat lo diga: en
    # cola, ya enviado antes, el lead no vino de un anuncio, o la función
    # está apagada.
    meta_event: Literal["queued", "duplicate", "no_click", "disabled"]


class SellerItem(BaseModel):
    id: int
    name: str
    role: UserRole

class UnreadCount(BaseModel):
    count: int


class InboxCounts(BaseModel):
    """Chats en cada bandeja del panel lateral, con los filtros de la lista."""

    all: int
    unread: int
    mine: int
    unassigned: int
    open: int
    closed: int
    # Último mensaje del cliente: esperan respuesta.
    waiting: int
    # Por clave de etapa; una etapa sin chats no aparece.
    stages: dict[str, int]


class PhoneConfig(BaseModel):
    default_country_code: str


# --- Dashboard -----------------------------------------------------------
# Un bloque por panel; lo arma leads/dashboard/queries.py.

class DashboardMetricItem(BaseModel):
    name: str
    value: int


class DashboardPoint(BaseModel):
    date: str
    value: int


class DashboardFunnelStep(DashboardMetricItem):
    # Porcentaje sobre los leads creados en el período, o None si no hubo.
    rate: float | None = None


class DashboardFlowRow(DashboardMetricItem):
    rule_id: int
    trigger_type: str
    # Recorrió sus pasos y sus mensajes salieron (o no mandó ninguno).
    completed: int
    # Recorrió sus pasos pero algún mensaje no se entregó. Aparte de `completed`.
    undelivered: int
    failed: int
    skipped: int
    cancelled: int
    active: int
    # Las dos suman `value`.
    manual: int
    automatic: int
    # Parte de `manual` y de `automatic` que inició otro flujo.
    manual_chained: int
    automatic_chained: int
    last_at: str | None = None


class DashboardTagRow(DashboardMetricItem):
    id: int
    color: str


class DashboardUpcomingAppointment(BaseModel):
    id: int
    # None cuando el teléfono de la cita no identificó a un único lead.
    lead_id: str | None = None
    name: str
    date: str
    # Tal como se registró en el formulario: es texto, no un horario.
    time: str
    treatment: str | None = None


class DashboardSummary(BaseModel):
    total_leads: int
    new_leads: int
    awaiting_reply: int
    overdue_tasks: int
    completed_tasks: int
    avg_response_minutes: float | None = None
    appointments_created: int
    flows_started: int
    flows_active: int
    messages_sent: int
    tagged_leads: int


class DashboardPipeline(BaseModel):
    stale: list[DashboardMetricItem]
    conversations_open: int
    conversations_closed: int
    avg_close_hours: float | None = None


class DashboardFlowFailures(BaseModel):
    total: int
    failed: int
    rate: float | None = None
    top_errors: list[DashboardMetricItem]


class DashboardFlowOrigins(BaseModel):
    manual: int
    automatic: int
    # Parte de cada una que inició otro flujo; no se suman aparte.
    manual_chained: int
    automatic_chained: int


class DashboardAutomations(BaseModel):
    by_flow: list[DashboardFlowRow]
    origin_totals: DashboardFlowOrigins
    by_actor: list[DashboardMetricItem]
    by_source: list[DashboardMetricItem]
    by_trigger: list[DashboardMetricItem]
    trend: list[DashboardPoint]
    # `trend` partida en dos series que suman lo mismo.
    trend_manual: list[DashboardPoint]
    trend_automatic: list[DashboardPoint]
    failures: DashboardFlowFailures
    active_now: dict[str, int]


class DashboardCoverage(BaseModel):
    total: int
    tagged: int
    untagged: int
    rate: float | None = None


class DashboardTags(BaseModel):
    coverage: DashboardCoverage
    top: list[DashboardTagRow]
    by_user: list[DashboardMetricItem]
    trend: list[DashboardPoint]


class DashboardNoShows(BaseModel):
    leads: int
    total: int


class DashboardLinkage(BaseModel):
    total: int
    linked: int
    unlinked: int
    rate: float | None = None


class DashboardAppointmentTreatmentDay(BaseModel):
    """Citas agendadas de un tratamiento en un día (solo días con citas).
    ``key`` agrupa las variantes de escritura del formulario."""
    date: str
    key: str
    name: str
    count: int
    # Suma de adelantos de esas citas.
    amount: float


class DashboardSeparationTotals(BaseModel):
    count: int
    # Suma de adelantos (campo fijo o personalizado "adelanto").
    amount: float
    with_deposit: int
    # Promedio entre las separaciones que dejaron adelanto.
    avg_deposit: float | None = None
    clients: int


class DashboardSeparationPoint(BaseModel):
    date: str
    count: int
    amount: float


class DashboardSeparationSeller(BaseModel):
    name: str
    count: int
    amount: float
    with_deposit: int


class DashboardSeparationRow(BaseModel):
    id: int
    # None cuando el teléfono de la cita no identificó a un único lead.
    lead_id: str | None = None
    name: str
    treatment: str
    amount: float
    # Día y hora de la cita, tal como se registraron.
    date: str
    time: str
    created_at: str
    seller_name: str


class DashboardSeparations(BaseModel):
    """La venta del negocio medida como separación de cita con adelanto."""
    totals: DashboardSeparationTotals
    previous: DashboardSeparationTotals | None = None
    trend: list[DashboardSeparationPoint]
    previous_trend: list[DashboardSeparationPoint]
    # Rankings del equipo, no dependen del scope. by_seller: quién registró la
    # separación; by_owner: la vendedora asignada al lead. by_owner tiene
    # default porque las versiones guardadas de la app (PWA) no lo conocen.
    by_seller: list[DashboardSeparationSeller]
    by_owner: list[DashboardSeparationSeller] = []
    recent: list[DashboardSeparationRow]


class DashboardAppointments(BaseModel):
    by_status: list[DashboardMetricItem]
    by_user: list[DashboardMetricItem]
    by_owner: list[DashboardMetricItem]
    by_treatment: list[DashboardMetricItem]
    # Citas agendadas por tratamiento y día: el panel "Por tratamiento" las
    # usa en los negocios que registran la venta como cita.
    by_treatment_daily: list[DashboardAppointmentTreatmentDay]
    separations: DashboardSeparations
    trend: list[DashboardPoint]
    lost_reasons: list[DashboardMetricItem]
    upcoming: list[DashboardUpcomingAppointment]
    no_shows: DashboardNoShows
    linkage: DashboardLinkage


class DashboardMessagesByOrigin(BaseModel):
    date: str
    # Desde la app por una persona.
    app: int
    # Por un flujo de automatización.
    automation: int
    # Programados: los escribió una persona y salieron solos a su hora.
    scheduled: int
    # Escritos en el celular del negocio: llegan como eco, sin autor.
    phone: int


class DashboardMessages(BaseModel):
    # Solo los de la app (con autor); by_origin trae todos los del negocio.
    trend: list[DashboardPoint]
    by_user: list[DashboardMetricItem]
    by_origin: list[DashboardMessagesByOrigin] = []


class DashboardActivity(BaseModel):
    trend: list[DashboardPoint]
    by_type: list[DashboardMetricItem]
    by_user: list[DashboardMetricItem]
    messages: DashboardMessages


class DashboardHourCell(BaseModel):
    # 0 = lunes … 6 = domingo, en la hora local del negocio.
    weekday: int
    # Franja del día: 0 = primeras `slot_hours` horas.
    slot: int
    # Leads creados en esa franja.
    conversations: int
    # De esos, los que ya tuvieron su ventana completa: denominador de `engaged`.
    settled: int
    # Volvieron a escribir tras nuestra primera respuesta, dentro de la ventana.
    engaged: int
    flows_manual: int
    flows_automatic: int
    # Escritos y mandados en el momento desde el CRM: sin programados, flujos ni celular.
    messages: int
    # Salieron desde WhatsApp fuera del CRM, en todos los chats. Sin autora:
    # no se atribuyen a nadie, y al mirar a una sola persona van en cero.
    phone_messages: int
    # Citas separadas, por la hora en que se registraron (no la hora de la cita).
    separations: int


class DashboardHourPeaks(BaseModel):
    # La franja más cargada de la persona más activa del equipo, en el total
    # del período. Es el tope de color de los mapas por persona.
    messages: float
    flows_manual: float


class DashboardPersonHourCell(BaseModel):
    weekday: int
    slot: int
    # Lo que la persona escribió en el CRM, en cualquier chat.
    messages: int
    # Flujos que inició a mano.
    flows_manual: int


class DashboardPersonHours(BaseModel):
    user_id: int
    name: str
    # Solo las celdas con algo; vacía si no hizo nada en el período.
    cells: list[DashboardPersonHourCell]


class DashboardHours(BaseModel):
    slot_hours: int
    engagement_window_hours: int
    # Cuántas veces cayó cada día de la semana en el período (0 = lunes).
    weekday_occurrences: list[int]
    # Primer día del período, en la fecha local del negocio (AAAA-MM-DD).
    start_date: str
    person_peaks: DashboardHourPeaks
    # El equipo persona por persona; vacío al mirar a una sola.
    people: list[DashboardPersonHours] = []
    # Solo las celdas con algún movimiento.
    cells: list[DashboardHourCell]


class DashboardLegacySalesTotals(BaseModel):
    count: int = 0
    revenue: float = 0
    avg_ticket: float | None = None
    sessions: int = 0
    discount: float = 0
    discount_rate: float | None = None
    buyers: int = 0


class DashboardLegacySales(BaseModel):
    """El bloque de ventas como lo leen las versiones anteriores de la app,
    vacío: sin compras, con la moneda. Las versiones de antes de quitar
    "Registrar compra" leen `totals.count`, `previous` y las listas; con solo
    la moneda su dashboard fallaba (2026-11-10, Safari con la PWA vieja)."""
    currency: str | None = None
    totals: DashboardLegacySalesTotals = Field(default_factory=DashboardLegacySalesTotals)
    previous: DashboardLegacySalesTotals | None = None
    trend: list[dict] = Field(default_factory=list)
    previous_trend: list[dict] = Field(default_factory=list)
    by_package: list[dict] = Field(default_factory=list)
    by_service: list[dict] = Field(default_factory=list)
    by_service_daily: list[dict] = Field(default_factory=list)
    by_seller: list[dict] = Field(default_factory=list)
    recent: list[dict] = Field(default_factory=list)


class DashboardCallCause(BaseModel):
    cause: str
    label: str
    # Quién puede resolverlo: team, device, customer, account o system.
    group: str
    action: str
    count: int


class DashboardCallAgent(BaseModel):
    user_id: int
    name: str
    count: int


class DashboardCallHour(BaseModel):
    hour: int
    answered: int
    missed: int


class DashboardPendingCallback(BaseModel):
    chat_id: str
    ringing_at: datetime


class DashboardCalls(BaseModel):
    """Llamadas de WhatsApp del período. Perdidas (de operación) y fallidas
    (técnicas o de la cuenta) van separadas y nunca se suman."""

    total: int = 0
    inbound_answered: int = 0
    inbound_missed: int = 0
    # Colgaron en segundos: no cuentan contra la tasa de atención.
    quick_hangups: int = 0
    # None sin llamadas que atender en el período.
    answer_rate: float | None = None
    # La del período anterior de la misma duración; None si no hubo llamadas.
    previous_answer_rate: float | None = None
    outbound_total: int = 0
    outbound_answered: int = 0
    avg_duration_seconds: int | None = None
    missed_by_cause: list[DashboardCallCause] = []
    failed_total: int = 0
    failed_by_cause: list[DashboardCallCause] = []
    failed_by_agent: list[DashboardCallAgent] = []
    by_hour: list[DashboardCallHour] = []
    pending_callbacks: list[DashboardPendingCallback] = []


class DashboardMetrics(BaseModel):
    period_days: int
    scope: Literal["mine", "team"]
    summary: DashboardSummary
    stages: list[DashboardMetricItem]
    origins: list[DashboardMetricItem]
    services: list[DashboardMetricItem]
    sellers: list[DashboardMetricItem]
    new_leads_trend: list[DashboardPoint]
    funnel: list[DashboardFunnelStep]
    pipeline: DashboardPipeline
    # Código ISO 4217 del perfil del negocio, o None si no lo configuró o no
    # es un código válido: los importes van entonces sin moneda.
    currency: str | None = None
    # Compatibilidad con la versión anterior de la app, que leía la moneda de
    # `sales.currency`. Al borrar el bloque de ventas, quien tenía esa versión
    # guardada veía romperse la pestaña Ventas (2026-11-10). Solo trae la
    # moneda; se puede quitar cuando no quede nadie con esa versión.
    sales: "DashboardLegacySales"
    automations: DashboardAutomations
    tags: DashboardTags
    appointments: DashboardAppointments
    activity: DashboardActivity
    hours: DashboardHours
    calls: DashboardCalls = DashboardCalls()
    generated_at: str


class MetaConversionItem(BaseModel):
    """Un evento informado (o por informar) a la API de Conversiones."""

    id: int
    lead_id: str
    lead_name: str | None = None
    event_name: str
    status: Literal["pending", "sent", "failed", "skipped"]
    skip_reason: str | None = None
    value: float | None = None
    currency: str | None = None
    last_error: str | None = None
    created_at: datetime
    sent_at: datetime | None = None


class MetaConversionCounts(BaseModel):
    """Cuántos eventos de un tipo hubo en el período, por estado."""

    event_name: str
    sent: int
    pending: int
    skipped: int
    failed: int


class MetaConversionError(BaseModel):
    last_error: str
    event_name: str
    created_at: datetime


class MetaConversionsStatus(BaseModel):
    """El panel de la API de Conversiones de Meta."""

    enabled: bool
    # Quién aceptó las Condiciones de las herramientas comerciales de Meta y
    # cuándo: la política de datos promete que sin eso no se enciende.
    accepted_by: str | None = None
    accepted_at: datetime | None = None
    dataset_id: str | None = None
    test_event_code: str | None = None
    days: int
    events: list[MetaConversionCounts]
    last_error: MetaConversionError | None = None
    leads_total: int
    leads_with_click: int


class MetaConversionPage(BaseModel):
    """Una página del historial de eventos de la API de Conversiones."""

    items: list[MetaConversionItem]
    total: int
    page: int
    page_size: int


class MetaConversionsUpdate(BaseModel):
    enabled: bool
    # Obligatorio para encender: la clínica acepta las Condiciones de las
    # herramientas comerciales de Meta.
    accept_terms: bool = False
    # None deja el que estaba; "" lo borra.
    test_event_code: str | None = Field(default=None, max_length=64)
