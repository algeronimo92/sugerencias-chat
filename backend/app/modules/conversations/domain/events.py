"""Eventos de la conversación. Tiempo real, tareas y automatizaciones los
siguen sin que la conversación los conozca."""

from __future__ import annotations

from dataclasses import dataclass

from app.core.events import DomainEvent


@dataclass(frozen=True, kw_only=True)
class ConversationEvent(DomainEvent):
    chat_id: str


@dataclass(frozen=True, kw_only=True)
class OutboundQueued(ConversationEvent):
    """Mensajes nuevos (o reintentados) esperando al worker del outbox."""

    message_ids: tuple[int, ...]


@dataclass(frozen=True, kw_only=True)
class MessageSent(ConversationEvent):
    message_id: int
    # Quién lo mandó desde la app; None si fue una automatización o un programado.
    actor_user_id: int | None
    scheduled: bool = False


@dataclass(frozen=True, kw_only=True)
class MessageFailed(ConversationEvent):
    """Se agotaron los intentos o el fallo fue definitivo."""

    message_id: int
    scheduled: bool = False


@dataclass(frozen=True, kw_only=True)
class MessageDiscarded(ConversationEvent):
    message_id: int


@dataclass(frozen=True, kw_only=True)
class ProviderMessageStored(ConversationEvent):
    """Llegó por el webhook un mensaje nuevo: del cliente, o un eco de lo que
    el negocio mandó desde el teléfono."""

    message_id: int
    wa_message_id: str
    inbound: bool
    # Los avisos de sistema de Meta no son algo que dijo una persona: no
    # disparan automatizaciones.
    conversational: bool
    # ``whatsapp`` o ``instagram``: por dónde llegó.
    channel: str = "whatsapp"
    # Llegó como copia: la conversación la atiende otra aplicación conectada
    # al mismo número, que es la que le va a contestar al cliente.
    standby: bool = False


@dataclass(frozen=True, kw_only=True)
class ThreadControlChanged(ConversationEvent):
    """Meta avisó que la conversación pasó a otra aplicación conectada al
    número, o que volvió al CRM. Cambia si se puede mandar texto libre."""

    other_app: bool


@dataclass(frozen=True, kw_only=True)
class ExternalMessageDetected(ConversationEvent):
    """Un mensaje que no entró por el webhook ni por la app (lo insertó otro
    sistema) y que el vigilante de chats descubrió."""

    message: dict


@dataclass(frozen=True, kw_only=True)
class ExternalMessagesSynced(ConversationEvent):
    """Fin de una pasada del vigilante: ``latest`` es el último mensaje."""

    latest: dict


@dataclass(frozen=True, kw_only=True)
class MessageStatusChanged(ConversationEvent):
    message_id: int
    meta_status: str
    # Meta rechazó el mensaje porque no deja escribir al país del cliente:
    # tampoco le va a llegar ninguno de los que sigan.
    country_restricted: bool = False


@dataclass(frozen=True, kw_only=True)
class ReactionChanged(ConversationEvent):
    pass


@dataclass(frozen=True, kw_only=True)
class MessageMediaReady(ConversationEvent):
    message_id: int


@dataclass(frozen=True, kw_only=True)
class ProviderMessageChanged(ConversationEvent):
    """Un mensaje ya guardado se editó o se eliminó desde WhatsApp, o llegó
    el contenido del aviso de "mensaje no disponible"."""

    message_id: int
    change: str  # edited | deleted | filled


@dataclass(frozen=True, kw_only=True)
class MessagePinChanged(ConversationEvent):
    message_id: int


@dataclass(frozen=True, kw_only=True)
class ChatRead(ConversationEvent):
    pass


@dataclass(frozen=True, kw_only=True)
class ChatMarkedUnread(ConversationEvent):
    pass


@dataclass(frozen=True, kw_only=True)
class ScheduledMessageChanged(ConversationEvent):
    status: str


@dataclass(frozen=True, kw_only=True)
class InternalNotesChanged(ConversationEvent):
    pass


@dataclass(frozen=True, kw_only=True)
class InternalNoteWritten(ConversationEvent):
    """Se creó, editó o borró una nota: queda en la auditoría del lead."""

    note_id: int
    action: str  # created | updated | deleted
    actor_user_id: int
    old_content: str | None
    new_content: str | None
    mention_ids: tuple[int, ...]


@dataclass(frozen=True, kw_only=True)
class NoteMentionsAdded(ConversationEvent):
    note: dict
    user_ids: tuple[int, ...]
    author_id: int
    author_name: str


@dataclass(frozen=True, kw_only=True)
class NoteMentionsRead(ConversationEvent):
    user_id: int
    mentions_changed: bool


@dataclass(frozen=True, kw_only=True)
class CallEvent(ConversationEvent):
    """Algo cambió en una llamada de WhatsApp."""

    call_id: int


@dataclass(frozen=True, kw_only=True)
class CallRinging(CallEvent):
    """Un cliente está llamando: les suena a quienes atienden llamadas."""

    caller_name: str | None = None


@dataclass(frozen=True, kw_only=True)
class CallClaimed(CallEvent):
    """Alguien pulsó Atender: a los demás deja de sonarles."""

    user_id: int


@dataclass(frozen=True, kw_only=True)
class CallReleased(CallEvent):
    """Meta rechazó el atender: vuelve a sonar para todos."""


@dataclass(frozen=True, kw_only=True)
class CallAnswered(CallEvent):
    user_id: int


@dataclass(frozen=True, kw_only=True)
class CallDismissed(CallEvent):
    """Una persona la ignoró: deja de sonarle solo a ella."""

    user_id: int


@dataclass(frozen=True, kw_only=True)
class CallPermissionGranted(ConversationEvent):
    """El cliente aceptó que el negocio lo llame por WhatsApp."""

    message_id: int
    # Meta distingue el permiso por unos días del que no vence.
    permanent: bool


@dataclass(frozen=True, kw_only=True)
class CallEnded(CallEvent):
    status: str
    cause: str | None
    handled_by_user_id: int | None
    caller_name: str | None = None
