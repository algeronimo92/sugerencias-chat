"""Puertos de las citas: dónde se guardan, el calendario externo, cómo se
encuentra el lead de un teléfono y cómo se le escribe al cliente."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Protocol

from app.modules.appointments.domain.calendar_event import EventContent
from app.modules.appointments.domain.reminders import CalendarEvent
from app.modules.appointments.domain.erp_push import Receipt


class AppointmentRepository(Protocol):
    async def add(self, values: dict) -> dict | None:
        """La cita guardada, o None si ya había una con el mismo
        ``client_request_id`` (otro intento de guardar la misma cita)."""

    async def get(self, appointment_id: int) -> dict | None: ...

    async def by_client_request(self, client_request_id: str) -> dict | None:
        """La cita que se guardó con ese identificador de intento, si existe."""

    async def latest_real(self) -> dict | None:
        """La última cita que no es de prueba ni está desestimada (para las
        vistas previas)."""

    async def set_dismissed(self, appointment_id: int, *, user_id: int | None, reason: str | None) -> dict | None:
        """Desestima la cita a nombre de ``user_id``, o la restaura si es
        None. Devuelve la cita actualizada, o None si no existe."""

    async def get_many(self, appointment_ids: set[int]) -> dict[int, dict]:
        """Las citas pedidas que existen, por id."""

    async def flag_calendar_change(
        self, appointment_id: int, *, summary: str, starts_at: datetime, at: datetime,
    ) -> bool:
        """Anota el cambio que se vio en el calendario. True si es nuevo."""

    async def clear_calendar_change(self, appointment_id: int) -> None:
        """Olvida el cambio pendiente (el evento volvió a decir lo del CRM)."""

    async def confirm_calendar_change(
        self, appointment_id: int, *, tratamiento: str, fecha: date | None, hora: str | None,
    ) -> dict | None:
        """Confirma el cambio pendiente; None si no había ninguno."""

    async def record_integrations(self, appointment_id: int, **values) -> dict:
        """Guarda el resultado de las integraciones. ``clear_calendar_sync_error``
        y ``clear_erp_sync_error`` borran un error anterior de cada una."""

    async def reschedule(self, appointment_id: int, *, fecha: date, hora: str) -> None:
        """La cita con la fecha y hora que tiene hoy su evento."""

    async def synced_between(self, first: date, last: date) -> list[dict]:
        """Las citas reales y vigentes con evento en el calendario entre esas
        fechas (ambas incluidas) cuyo evento no está marcado como borrado."""

    async def flag_event_missing(self, appointment_id: int, *, at: datetime) -> bool:
        """Anota que el evento de la cita ya no está en el calendario. True si
        no estaba anotado: solo entonces se avisa."""

    async def clear_event_missing(self, appointment_id: int) -> None:
        """El evento volvió a aparecer (o se creó otro)."""


class CalendarProvider(Protocol):
    async def create_event(self, appointment: dict, content: EventContent, *, reuse_existing: bool = False) -> dict:
        """El evento de la cita con el título y la descripción ya armados.
        Con ``reuse_existing`` devuelve el que ya exista para esa cita.
        ``{status, event_id, event_link, error}``; ``status`` es
        ``synced``, ``not_configured`` o ``error``. Nunca levanta."""

    async def find_event(self, event_id: str) -> CalendarEvent | None:
        """El evento por su id, o None si se borró o se canceló. Levanta
        ``CalendarUnavailable`` si Google no respondió o no está conectado."""

    async def upcoming_events(self, time_min: datetime, time_max: datetime) -> list[CalendarEvent] | None:
        """Los eventos con hora del calendario del negocio entre las dos
        fechas, sin los cancelados. ``None`` si el calendario no está
        conectado. Levanta ``CalendarUnavailable`` si Google no respondió."""


class ErpAppointments(Protocol):
    """El ERP del negocio, que recibe la cita para ponerla en su agenda."""

    async def active(self) -> bool:
        """El negocio activó el envío y tiene con qué hacerlo (dirección,
        token y el catálogo del ERP conectado, de donde salen los paquetes)."""

    async def config(self) -> dict:
        """``{enabled, url, token_configured, catalog_connected}``. El token
        nunca sale: solo si está cargado."""

    async def save_config(self, *, enabled: bool, url: str, token: str | None) -> None:
        """Guarda la conexión. ``token`` None conserva el que ya estaba.
        Levanta ``ValueError`` si la dirección no es válida."""

    async def external_id(self, appointment_id: int) -> str:
        """Con qué identificador conoce el ERP a esa cita: repetir un envío
        con el mismo le devuelve la cita que ya creó, sin duplicarla."""

    async def push(self, form: dict[str, str], receipt: Receipt | None) -> dict:
        """Manda la cita. ``{status, erp_appointment_id, erp_link, error}``;
        ``status`` es ``synced``, ``not_configured`` o ``error``. Nunca levanta."""

    async def ping(self, url: str | None, token: str | None) -> dict:
        """Prueba la dirección y el token sin crear nada: ``{ok, error}``.
        Lo que venga vacío se toma de lo guardado. Nunca levanta."""


class PackageCatalog(Protocol):
    async def packages(self, service_name: str) -> list[dict]:
        """Los paquetes activos del servicio con ese nombre:
        ``{id, name, sessions, position, external_id}``. ``external_id`` es
        su id en el ERP, None si el paquete se cargó a mano en el CRM."""


class ReceiptStore(Protocol):
    async def save(self, receipt: Receipt) -> str | None:
        """Guarda el comprobante y devuelve dónde quedó, o None si no se
        pudo: la cita no se pierde por eso."""

    async def load(self, url: str, filename: str | None) -> Receipt | None:
        """El comprobante guardado, o None si ya no está."""


class AppointmentLeads(Protocol):
    async def by_whatsapp_identity(self, e164: str) -> str | None: ...

    async def by_phone_tail(self, tail: str) -> list[str]:
        """Los leads cuyo teléfono termina en ``tail``, hasta dos: con uno se
        vincula, con dos no se adivina y con ninguno se puede crear."""

    async def by_phone_in_chat(self, tail: str) -> list[str]:
        """Los leads sin teléfono (solo conocidos por su usuario de WhatsApp)
        en cuyo chat el cliente escribió hace poco un número que termina en
        ``tail``, hasta dos."""

    async def exists(self, lead_id: str) -> bool: ...

    async def create(self, *, phone: str, name: str, actor_user_id: int, seller_name: str) -> str:
        """Da de alta el lead de ese ``wa_id`` (E.164 en dígitos), como el alta
        manual, y devuelve su id. Queda asignado a ``seller_name``, el
        responsable de la cita. Si en el medio otro alta tomó ese número,
        devuelve el de ese lead."""

    async def snapshot(self, lead_id: str) -> dict | None:
        """La fila del lead (nombre, teléfono, campos personalizados…), o None."""

    async def register(
        self, lead_id: str, *, actor_user_id: int, appointment: dict,
        starts_at: datetime | None, updates: dict[str, Any], custom_fields: dict[str, Any],
        note: str,
    ) -> None:
        """Le cuenta al lead que se le agendó la cita, dentro de la
        transacción en curso (ver ``leads.register_appointment``), y le deja
        ``note`` como nota interna a nombre de quien agendó."""

    async def move_next_appointment(
        self, lead_id: str, *, appointment_id: int, previous: datetime | None, starts_at: datetime | None,
    ) -> None:
        """La próxima cita del lead pasa a ``starts_at`` (None: ya no tiene)
        si todavía era la de esta cita (``previous``)."""

    async def withdraw_conversion(self, lead_id: str, appointment_id: int) -> None:
        """La venta de la cita no se manda a Meta si todavía no salió."""


class NoticeMessenger(Protocol):
    async def send_to_lead(
        self, *, chat_id: str, template_id: int, parameters: list[str], user_id: int, dedupe_key: str,
    ) -> int | None:
        """Encola la plantilla oficial en el chat del lead y devuelve el id
        del mensaje en el CRM. Levanta ``NoticeNotSent`` si no se pudo."""

    async def send_to_phone(
        self, *, phone: str, template: dict, parameters: list[str], sender: str | None = None,
    ) -> str | None:
        """Manda la plantilla directo a un número del equipo, sin abrir un
        chat en el CRM, y devuelve el id que le dio Meta. ``sender`` es el
        número de avisos (su phone number id); sin él sale del número del
        CRM. Levanta ``NoticeNotSent`` si Meta no la aceptó."""

    async def send_to_lead_from(
        self, *, chat_id: str, template: dict, parameters: list[str], sender: str,
    ) -> str | None:
        """Manda la plantilla al WhatsApp del lead desde el número de avisos,
        sin pasar por su chat (el cliente la recibe de otro número: en el
        chat del CRM sería una conversación que no existe). Devuelve el id
        que le dio Meta. Levanta ``NoticeNotSent`` si no salió."""


class NoticeSenders(Protocol):
    async def numbers(self, extra_waba_id: str | None = None) -> list[dict]:
        """Los números de la WABA del CRM y, si se pasa, los de la WABA del
        número de avisos: ``{id, display_phone_number, verified_name,
        waba_id, is_crm}``. Levanta ``NoticeAccountUnavailable`` si Meta no respondió
        por la WABA del CRM."""

    async def account_name(self, waba_id: str) -> str:
        """El nombre de la cuenta de WhatsApp Business en Meta ("" si no se
        pudo leer)."""

    async def register(self, phone_number_id: str, waba_id: str | None = None) -> None:
        """Deja que los estados de entrega de ese número (y los eventos de
        plantillas de su WABA) lleguen al negocio."""

    async def unregister(self, phone_number_id: str) -> None:
        """Deja de recibir los webhooks del número que dejó de ser el de avisos."""

    async def complete_signup(
        self, code: str, waba_id: str, phone_number_id: str | None, *, mode: str = "business_app",
    ) -> dict[str, str]:
        """Cierra el Embedded Signup (con coexistencia o sin ella) de un número
        nuevo sin tocar las credenciales del CRM, y devuelve
        ``{phone_number_id, waba_id}``. Levanta ``NoticeSenderNotLinked`` si
        Meta no lo dejó vinculado en el portfolio del negocio."""

    async def templates(self, waba_id: str) -> list[dict]:
        """Las plantillas de una WABA en Meta: ``{id, name, language, status}``.
        Levanta ``NoticeAccountUnavailable`` si Meta no respondió."""

    async def copy_template(self, meta_template_id: str, waba_id: str) -> None:
        """Crea en esa WABA una copia de una plantilla de la WABA del CRM, que
        Meta revisa de nuevo. Levanta ``NoticeAccountUnavailable`` si Meta la rechazó."""


class StaffDirectory(Protocol):
    async def recipients(self, seller_name: str, seller_user_id: int | None = None) -> list[dict]:
        """``{id, name, phone}`` del responsable de la cita (por su id si la
        cita lo guardó, si no por nombre) y de los admins activos, sin repetir. ``phone`` es None si no lo cargaron:
        el aviso queda registrado como no enviado por eso."""

    async def email_for(self, seller_name: str, fallback_user_id: int | None) -> str | None:
        """El correo del responsable de la cita (por nombre) o, si ya no está
        en el equipo, el de quien la registró. El ERP busca con él a su
        propio usuario para atribuirle la cita."""


class NoticeLog(Protocol):
    async def record(self, appointment_id: int, notices: list[dict]) -> None:
        """Guarda los avisos que generó la cita (ver ``AppointmentNotice``)."""

    async def failed(self, appointment_id: int) -> list[dict]:
        """Los avisos de la cita que fallaron al enviarse o que Meta informó
        como no entregados: ``{id, audience, recipient_name, user_id, phone,
        template_id}``, en el orden en que se registraron."""

    async def record_retries(self, appointment_id: int, attempts: list[tuple[int, dict]]) -> None:
        """Deja en cada aviso fallido (por id) el resultado de su reintento,
        con la fecha del reintento y sin el estado de entrega anterior. Se
        actualiza en vez de borrar: los roles de base de las citas no tienen
        ``DELETE``."""

    async def record_delivery(
        self, *, provider_message_id: str | None, wsp_message_id: int | None, status: str, at: datetime | None,
    ) -> int:
        """Marca como enviado, entregado, leído o fallido el aviso de ese
        mensaje, sin volver atrás (un leído no pasa a entregado). Devuelve
        cuántos avisos cambiaron."""


class ReminderLog(Protocol):
    async def claim(self, event: CalendarEvent, offset_minutes: int) -> int | None:
        """Reserva el recordatorio de ese evento, anticipación e inicio
        (``pending``) y devuelve su id, o None si ya estaba reservado: así
        nunca sale dos veces. Una reserva que terminó retenida por un cambio
        de calendario sin confirmar (``PENDING_REASON``) se puede volver a
        reservar: ese recordatorio todavía no salió."""

    async def expire_stale(self, cutoff: datetime) -> int:
        """Pasa a ``failed`` (``STALE_REASON``) las reservas ``pending``
        anteriores a ``cutoff``: son de una pasada que se cortó. Devuelve
        cuántas."""

    async def finish(self, reminder_id: int, result: dict) -> None:
        """Deja en la reserva cómo salió: ``status`` (``sent``, ``failed``,
        ``skipped``), ``reason``, ``recipient_name``, ``phone``,
        ``template_id`` y ``provider_message_id``."""

    async def get(self, reminder_id: int) -> dict | None:
        """El registro con ``calendar_event_id``, o None si no existe."""

    async def reclaim_failed(self, reminder_id: int) -> bool:
        """Vuelve a poner en cola uno fallido. False si ya no estaba fallido
        (otro lo reintentó a la vez)."""

    async def history(self, *, page: int, page_size: int, status: str | None = None) -> tuple[list[dict], int]:
        """Una página de los recordatorios, el más nuevo primero, y cuántos
        hay en total. ``page`` empieza en 1."""

    async def record_delivery(self, *, provider_message_id: str, status: str, at: datetime | None) -> int:
        """Como ``NoticeLog.record_delivery``, para los recordatorios."""


@dataclass(frozen=True)
class AppointmentPorts:
    repository: AppointmentRepository
    calendar: CalendarProvider
    leads: AppointmentLeads
    messenger: NoticeMessenger
    staff: StaffDirectory
    notices: NoticeLog
    senders: NoticeSenders
    reminders: ReminderLog
    erp: ErpAppointments
    catalog: PackageCatalog
    receipts: ReceiptStore


_ports: AppointmentPorts | None = None


def provide_appointment_ports(ports: AppointmentPorts) -> None:
    global _ports
    _ports = ports


def appointment_ports() -> AppointmentPorts:
    if _ports is None:
        raise RuntimeError("Los puertos de citas no están configurados (app.composition)")
    return _ports
