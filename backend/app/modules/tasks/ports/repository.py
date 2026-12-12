"""Consumer contract: only the operations used outside this capability."""

from app.modules.tasks.repository import (
    complete_reply_tasks,
    create_task,
)

__all__ = ['complete_reply_tasks', 'create_task']
