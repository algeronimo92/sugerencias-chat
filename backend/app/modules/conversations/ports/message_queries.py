"""Consumer contract: only the operations used outside this capability."""

from app.modules.conversations.message_queries import (
    chat_id_for_wa_message,
    chat_wa_message_ids,
    fetch_message_by_wa_id,
    last_call_permission_requester,
    phoneless_chats_mentioning,
)

__all__ = [
    'chat_id_for_wa_message', 'chat_wa_message_ids', 'fetch_message_by_wa_id', 'last_call_permission_requester',
    'phoneless_chats_mentioning',
]
