"""Modelos ORM del dominio appointments."""

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from sqlalchemy import BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, Numeric, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column
from app.db.base import Base


class Appointment(Base):
    """Registro de cada envío del formulario "Nueva Cita" del CRM (el que
    reemplazó al Form Trigger de n8n), con el resultado real que devolvió
    el workflow — se guarda incluso cuando n8n rechazó o duplicó la cita,
    para poder revisar fallos desde el Historial."""

    __tablename__ = "appointments"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    # Lead al que pertenece la cita, resuelto por teléfono al registrarla. NULL
    # cuando ese número no coincide con ningún lead o coincide con más de uno:
    # preferimos no vincularla antes que colgarla del lead equivocado.
    lead_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False), ForeignKey("leads.id", ondelete="SET NULL")
    )
    nombre_completo: Mapped[str] = mapped_column(Text)
    dni: Mapped[str] = mapped_column(Text, default="", server_default="")
    telefono: Mapped[str] = mapped_column(Text)
    tratamiento: Mapped[str] = mapped_column(Text)
    detalle: Mapped[str] = mapped_column(Text, default="", server_default="")
    fecha: Mapped[date] = mapped_column(Date)
    hora: Mapped[str] = mapped_column(Text)
    vendedor: Mapped[str] = mapped_column(Text)
    # El usuario que era ``vendedor`` al cargar la cita: el nombre sirve para
    # mostrar, el id para avisarle aunque después la renombren. Vacío en las
    # citas anteriores al 2026-12-03 y si se desactiva el usuario.
    vendedor_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    adelanto: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=0, server_default="0")
    comprobante_filename: Mapped[str | None] = mapped_column(Text)
    # El archivo del comprobante en el almacenamiento de media (``/media/...``).
    # Las citas anteriores al 2026-12-03 solo tienen el nombre: el archivo
    # viajaba a n8n y no se guardaba.
    comprobante_url: Mapped[str | None] = mapped_column(Text)
    test_mode: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    status: Mapped[str] = mapped_column(Text)
    message: Mapped[str | None] = mapped_column(Text)
    event_link: Mapped[str | None] = mapped_column(Text)
    duration_minutes: Mapped[int] = mapped_column(Integer, default=60, server_default="60")
    custom_fields: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    calendar_event_id: Mapped[str | None] = mapped_column(Text)
    calendar_sync_status: Mapped[str] = mapped_column(Text, default="not_configured", server_default="not_configured")
    calendar_sync_error: Mapped[str | None] = mapped_column(Text)
    # El evento ya no está en Google Calendar (alguien lo borró) y la cita
    # sigue vigente en el CRM: no tendrá recordatorios. Se avisa una vez.
    calendar_event_missing_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Envío de la cita al ERP del negocio, para que aparezca en su agenda
    # (appointments/application/erp_sync.py). ``erp_package_id`` es el id del
    # paquete EN el ERP (el ``external_id`` del catálogo sincronizado) y
    # ``package_name`` su nombre al agendar: el catálogo puede cambiar después.
    erp_package_id: Mapped[str | None] = mapped_column(Text)
    package_name: Mapped[str | None] = mapped_column(Text)
    # Cómo se pagó el adelanto: el ERP lo exige para registrar el pago.
    payment_method: Mapped[str | None] = mapped_column(Text)
    erp_appointment_id: Mapped[str | None] = mapped_column(Text)
    erp_link: Mapped[str | None] = mapped_column(Text)
    erp_sync_status: Mapped[str] = mapped_column(Text, default="not_configured", server_default="not_configured")
    erp_sync_error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Desestimada: la cita existió (se mandaron los avisos, quizá un evento a
    # Meta) pero no cuenta como cita ni como ingreso. Pensado para las pruebas
    # hechas en modo real, que el modo prueba no cubre porque no corre el
    # flujo completo. Se puede deshacer: por eso no se borra la fila.
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    dismissed_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    dismissed_reason: Mapped[str | None] = mapped_column(Text)
    # Identificador que el formulario manda en cada intento de guardar la misma
    # cita: un reintento con el mismo valor devuelve la cita ya guardada en vez
    # de crear otra. Guardar tarda varios segundos (calendario, n8n, avisos) y
    # cuando la conexión se cortaba en ese rato, el reintento creaba una
    # segunda cita con sus avisos y su evento: ~30 pares entre octubre y
    # noviembre de 2026 (las citas 425 y 426, entre otras). NULL en las citas
    # anteriores y en los clientes que no lo mandan.
    client_request_id: Mapped[str | None] = mapped_column(PG_UUID(as_uuid=False))
    # Lo que el worker vio en el evento de Google Calendar cuando su título ya
    # no era el que arma el CRM: el equipo reprograma o cambia el tratamiento
    # editando el evento, y la cita se quedaba con los datos viejos (2026-11-27, una
    # paciente: tres recordatorios de "HIFU 12D" por una cita de Botox).
    # Mientras ``calendar_change_detected_at`` tenga valor, el cambio espera
    # confirmación y los recordatorios de la cita no salen.
    calendar_change_summary: Mapped[str | None] = mapped_column(Text)
    calendar_change_starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    calendar_change_detected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # El título del evento que el equipo ya confirmó: no vuelve a pedirlo.
    calendar_confirmed_summary: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        CheckConstraint(
            "status IN ('created', 'duplicate', 'created_with_errors', 'error')",
            name="ck_appointments_status",
        ),
        CheckConstraint("duration_minutes BETWEEN 5 AND 1440", name="ck_appointments_duration"),
        CheckConstraint(
            "calendar_sync_status IN ('not_configured', 'pending', 'synced', 'error', 'skipped')",
            name="ck_appointments_calendar_sync",
        ),
        CheckConstraint(
            "erp_sync_status IN ('not_configured', 'pending', 'synced', 'error', 'skipped')",
            name="ck_appointments_erp_sync",
        ),
        CheckConstraint(
            "payment_method IS NULL OR payment_method IN ('cash', 'card', 'transfer', 'yape', 'plin')",
            name="ck_appointments_payment_method",
        ),
        Index("idx_appointments_created", created_at.desc()),
        Index("idx_appointments_date_time", fecha, hora),
        Index(
            "idx_appointments_lead_created",
            lead_id,
            created_at.desc(),
            postgresql_where=text("lead_id IS NOT NULL"),
        ),
        # Citas del período por quien las registró: lo que agrupa el
        # dashboard del vendedor (leads/dashboard/appointments_queries.py).
        Index("idx_appointments_creator_created", created_by_user_id, created_at.desc()),
        # Único: dos pedidos simultáneos con el mismo identificador no pueden
        # dejar dos filas. Los NULL no chocan entre sí.
        Index("uq_appointments_client_request_id", client_request_id, unique=True),
    )


class AppointmentNotice(Base):
    """Cada aviso de WhatsApp que generó una cita: al cliente (en el chat de
    su lead) o a alguien del equipo (directo a su número). Antes el aviso al
    equipo no dejaba rastro fuera de los logs y no se sabía si había llegado.

    ``provider_message_id`` es el id que devolvió Meta: con él los estados del
    webhook marcan el aviso como entregado o leído. Para el del cliente, que
    sale por el outbox y recibe ese id después, se guarda ``wsp_message_id``."""

    __tablename__ = "appointment_notices"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    appointment_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("appointments.id", ondelete="CASCADE"), nullable=False,
    )
    audience: Mapped[str] = mapped_column(Text, nullable=False)
    recipient_name: Mapped[str] = mapped_column(Text, nullable=False)
    user_id: Mapped[int | None] = mapped_column(Integer)
    phone: Mapped[str | None] = mapped_column(Text)
    template_id: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str | None] = mapped_column(Text)
    provider_message_id: Mapped[str | None] = mapped_column(Text)
    wsp_message_id: Mapped[int | None] = mapped_column(BigInteger)
    delivery_status: Mapped[str | None] = mapped_column(Text)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(),
    )

    __table_args__ = (
        CheckConstraint("audience IN ('client', 'staff')", name="ck_appointment_notices_audience"),
        CheckConstraint("status IN ('sent', 'failed', 'skipped')", name="ck_appointment_notices_status"),
        CheckConstraint(
            "delivery_status IS NULL OR delivery_status IN ('sent', 'delivered', 'read', 'failed')",
            name="ck_appointment_notices_delivery",
        ),
        Index("idx_appointment_notices_appointment", appointment_id),
        Index(
            "idx_appointment_notices_provider", provider_message_id, unique=True,
            postgresql_where=text("provider_message_id IS NOT NULL"),
        ),
        Index(
            "idx_appointment_notices_wsp_message", wsp_message_id,
            postgresql_where=text("wsp_message_id IS NOT NULL"),
        ),
    )


class AppointmentReminder(Base):
    """Cada recordatorio de cita que tocó mandar, leído de Google Calendar.

    La fila se reserva antes de enviar (``pending``) con la clave única
    evento + anticipación + inicio: dos workers que ven el mismo evento no lo
    mandan dos veces, y si la cita se mueve en el calendario, la hora nueva
    tiene su propio recordatorio. ``appointment_id`` es NULL en los eventos
    cargados a mano en el calendario."""

    __tablename__ = "appointment_reminders"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    calendar_event_id: Mapped[str] = mapped_column(Text, nullable=False)
    offset_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    appointment_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("appointments.id", ondelete="SET NULL"),
    )
    event_summary: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    recipient_name: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    phone: Mapped[str | None] = mapped_column(Text)
    template_id: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str | None] = mapped_column(Text)
    provider_message_id: Mapped[str | None] = mapped_column(Text)
    delivery_status: Mapped[str | None] = mapped_column(Text)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'sent', 'failed', 'skipped')", name="ck_appointment_reminders_status",
        ),
        CheckConstraint(
            "delivery_status IS NULL OR delivery_status IN ('sent', 'delivered', 'read', 'failed')",
            name="ck_appointment_reminders_delivery",
        ),
        Index(
            "uq_appointment_reminders_event_offset", calendar_event_id, offset_minutes, starts_at, unique=True,
        ),
        Index(
            "idx_appointment_reminders_provider", provider_message_id, unique=True,
            postgresql_where=text("provider_message_id IS NOT NULL"),
        ),
        Index("idx_appointment_reminders_created", created_at.desc()),
    )
