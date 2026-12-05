"""Contrato de eventos publicados por WebSocket."""

from enum import StrEnum


class RealtimeEvent(StrEnum):
    CHATS_UPDATED = "chats_updated"
    LEAD_VISIBILITY_CHANGED = "lead_visibility_changed"
    TASKS_UPDATED = "tasks_updated"
    TASK_REMINDER = "task_reminder"
    SCHEDULED_MESSAGES_UPDATED = "scheduled_messages_updated"
    INTERNAL_NOTES_UPDATED = "internal_notes_updated"
    NOTIFICATION_CREATED = "notification_created"
    NOTIFICATIONS_UPDATED = "notifications_updated"
    ISSUE_REPORTS_UPDATED = "issue_reports_updated"
    TEMPLATES_UPDATED = "templates_updated"
    MEDIA_LIBRARY_UPDATED = "media_library_updated"
    AUTOMATIONS_UPDATED = "automations_updated"
    LEAD_STAGES_UPDATED = "lead_stages_updated"
    NOTICE_SENDER_UPDATED = "notice_sender_updated"
    CONTACTS_UPDATED = "contacts_updated"
    CONTACT_IMPORTS_UPDATED = "contact_imports_updated"
    # Llamadas de WhatsApp: suena, cambia (alguien atendió) o terminó. Nunca
    # llevan la oferta SDP: el bus entre procesos corta en 7500 bytes.
    CALL_INCOMING = "call_incoming"
    CALL_UPDATED = "call_updated"
    CALL_ENDED = "call_ended"


class ChatsUpdateReason(StrEnum):
    INBOUND_MESSAGE = "inbound_message"
    EXTERNAL_MESSAGE = "external_message"
    OUTBOUND_QUEUED = "outbound_queued"
    OUTBOUND_MESSAGE = "outbound_message"
    MESSAGE_STATUS = "message_status"
    MESSAGE_PINNED = "message_pinned"
    # Un mensaje se editó o se eliminó desde WhatsApp.
    MESSAGE_CHANGED = "message_changed"
    REACTION = "reaction"
    # El adjunto de un mensaje entrante terminó de bajarse de Meta.
    MEDIA_READY = "media_ready"
    READ = "read"
    UNREAD = "unread"
    LEAD_CREATED = "lead_created"
    LEAD_UPDATED = "lead_updated"
    LEAD_DELETED = "lead_deleted"
    STAGE_CHANGED = "stage_changed"
    TAG_CHANGED = "tag_changed"
    CONVERSATION_OPENED = "conversation_opened"
    CONVERSATION_CLOSED = "conversation_closed"
    # La conversación pasó a otra aplicación conectada al número, o volvió.
    THREAD_CONTROL = "thread_control"
    # Se registró o se eliminó una compra del lead.
