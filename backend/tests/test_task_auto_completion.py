"""Cierre de tareas al responder y operación masiva desde Tareas."""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.modules.tasks import api as tasks
from app.core.events import dispatch_after_commit
from app.modules.conversations.domain.events import MessageSent, ProviderMessageStored
from app.modules.tasks import subscribers as task_subscribers
from app.modules.tasks import repository as task_service
from tests.conftest import patch_session_scope
from app.realtime import ws_manager


class _SessionContext:
    def __init__(self, session):
        self.session = session

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        return False


def _sessionmaker(session):
    return lambda: (lambda: _SessionContext(session))


def _capture_statements(monkeypatch, rowcount):
    statements = []
    session = AsyncMock()

    async def execute(statement):
        statements.append(statement)
        return SimpleNamespace(rowcount=rowcount)

    session.execute = execute
    patch_session_scope(monkeypatch, task_service, _sessionmaker(session))
    return statements, session


async def test_a_reply_from_anyone_completes_the_leads_follow_up_tasks(monkeypatch):
    """Cuenta la respuesta de cualquiera del equipo, no solo la del
    responsable: el cliente ya recibió atención."""
    statements, session = _capture_statements(monkeypatch, rowcount=2)

    completed = await task_service.complete_reply_tasks("lead-1", 7)

    assert completed == 2
    where = str(statements[0].whereclause)
    assert "assigned_user_id" not in where
    assert "lead_tasks.lead_id" in where
    params = statements[0].compile().params
    assert "lead-1" in params.values()
    assert params["completed_by_user_id"] == 7
    assert "pending" in params.values()
    assert "completed" in params.values()
    assert any(value == ["seguimiento", "whatsapp"] for value in params.values())
    session.flush.assert_awaited_once()


async def test_a_reply_from_the_phone_completes_without_attributing_it(monkeypatch):
    statements, _session = _capture_statements(monkeypatch, rowcount=1)

    assert await task_service.complete_reply_tasks("lead-1", None) == 1

    params = statements[0].compile().params
    assert params["completed_by_user_id"] is None
    assert "assigned_user_id" not in str(statements[0].whereclause)


async def test_successful_human_message_completes_tasks_and_broadcasts(monkeypatch):
    complete = AsyncMock(return_value=2)
    broadcast = AsyncMock()
    monkeypatch.setattr(task_subscribers, "complete_reply_tasks", complete)
    monkeypatch.setattr(task_subscribers.manager, "broadcast", broadcast)

    await task_subscribers.reply_sent_from_the_app(
        MessageSent(chat_id="lead-1", message_id=20, actor_user_id=7),
    )

    complete.assert_awaited_once_with("lead-1", 7)
    broadcast.assert_awaited_once_with({"type": "tasks_updated"})


async def test_automatic_message_does_not_complete_seller_tasks(monkeypatch):
    complete = AsyncMock()
    monkeypatch.setattr(task_subscribers, "complete_reply_tasks", complete)

    await task_subscribers.reply_sent_from_the_app(
        MessageSent(chat_id="lead-1", message_id=20, actor_user_id=None),
    )

    complete.assert_not_awaited()


async def test_task_completion_failure_does_not_fail_an_already_sent_message(monkeypatch):
    """Corre después del commit del envío: un error se registra y no deshace
    nada ni corta a los demás suscriptores."""
    monkeypatch.setattr(task_subscribers, "complete_reply_tasks", AsyncMock(side_effect=RuntimeError("db")))

    await dispatch_after_commit([MessageSent(chat_id="lead-1", message_id=20, actor_user_id=7)])


async def test_an_echo_from_the_phone_completes_tasks_but_a_client_message_does_not(monkeypatch):
    complete = AsyncMock(return_value=1)
    monkeypatch.setattr(task_subscribers, "complete_reply_tasks", complete)
    monkeypatch.setattr(task_subscribers.manager, "broadcast", AsyncMock())
    echo = ProviderMessageStored(chat_id="lead-1", message_id=3, wa_message_id="WA-3", inbound=False, conversational=True)
    inbound = ProviderMessageStored(chat_id="lead-1", message_id=4, wa_message_id="WA-4", inbound=True, conversational=True)

    await task_subscribers.reply_sent_from_the_phone(echo)
    await task_subscribers.reply_sent_from_the_phone(inbound)

    complete.assert_awaited_once_with("lead-1", None)


@pytest.mark.asyncio
async def test_admin_can_complete_current_team_filter(monkeypatch):
    complete = AsyncMock(return_value=4)
    monkeypatch.setattr(tasks, "complete_pending_tasks", complete)
    broadcast = AsyncMock()
    monkeypatch.setattr(ws_manager.manager, "broadcast", broadcast)
    admin = SimpleNamespace(id=1, role="admin")

    result = await tasks.post_complete_all_tasks(
        assigned_user_id=7,
        all_users=False,
        user=admin,
    )

    assert result == {"completed": 4}
    complete.assert_awaited_once_with(1, True, 7, False, owner_id=None)
    # El aviso lo registra el comando como TasksChanged (ver
    # test_completing_tasks_announces_it): la ruta ya no emite nada.
    broadcast.assert_not_awaited()


async def test_completing_tasks_announces_it(monkeypatch):
    from app.modules.tasks import service as task_service
    from app.modules.tasks.events import TasksChanged
    from tests.conversation_fakes import _FakeSession
    from app.db import uow

    published = []

    async def record(pending):
        published.extend(pending)

    monkeypatch.setattr(uow, "get_sessionmaker", lambda: _FakeSession)
    monkeypatch.setattr(uow, "dispatch_in_transaction", record)
    monkeypatch.setattr(task_service.repository, "complete_pending_tasks", AsyncMock(side_effect=[3, 0]))

    assert await task_service.complete_pending_tasks(1, True) == 3
    assert await task_service.complete_pending_tasks(1, True) == 0
    assert published == [TasksChanged()]


async def test_seller_cannot_bulk_complete_other_users(monkeypatch):
    monkeypatch.setattr(tasks, "complete_pending_tasks", AsyncMock())
    seller = SimpleNamespace(id=7, role="vendedor")

    with pytest.raises(HTTPException) as error:
        await tasks.post_complete_all_tasks(
            assigned_user_id=8,
            all_users=False,
            user=seller,
        )

    assert error.value.status_code == 403


async def test_only_tasks_older_than_the_cutoff_are_completed(monkeypatch):
    """Un flujo puede crear su propio seguimiento: su mensaje no lo cumple."""
    from datetime import datetime, timezone

    statements, _session = _capture_statements(monkeypatch, rowcount=1)
    started_at = datetime(2026, 12, 12, 15, 0, tzinfo=timezone.utc)

    await task_service.complete_reply_tasks("lead-1", 7, created_before=started_at)

    assert "lead_tasks.created_at <" in str(statements[0].whereclause)
    assert started_at in statements[0].compile().params.values()


class TestFlowStartedFromTheChat:
    """Lanzar una automatización desde el chat es responderle al cliente:
    cierra los seguimientos igual que escribir a mano. Los mensajes del flujo
    salen sin autor, así que manda quién lanzó la ejecución."""

    STARTED_AT = "2026-12-12T15:00:00+00:00"

    def _world(self, in_memory_automations, monkeypatch, *, started_by, completed=1):
        from datetime import datetime

        from app.modules.automations import subscribers
        from tests.automation_fakes import execution

        in_memory_automations.executions.add(execution(
            id=5, started_by_user_id=started_by, start_source="manual" if started_by else "system",
            created_at=datetime.fromisoformat(self.STARTED_AT),
        ))
        in_memory_automations.executions.messages[40] = (5, "pending")
        complete = AsyncMock(return_value=completed)
        broadcast = AsyncMock()
        monkeypatch.setattr(subscribers, "complete_reply_tasks", complete)
        monkeypatch.setattr(subscribers.manager, "broadcast", broadcast)
        return subscribers, complete, broadcast

    async def test_a_flow_the_seller_started_completes_the_follow_ups(self, in_memory_automations, monkeypatch):
        from datetime import datetime

        subscribers, complete, broadcast = self._world(in_memory_automations, monkeypatch, started_by=7)

        await subscribers.complete_follow_ups_of_a_flow_the_seller_started(
            MessageSent(chat_id="lead-1", message_id=40, actor_user_id=None),
        )

        complete.assert_awaited_once_with("lead-1", 7, created_before=datetime.fromisoformat(self.STARTED_AT))
        broadcast.assert_awaited_once_with({"type": "tasks_updated"})

    async def test_a_child_flow_keeps_the_seller_who_started_the_parent(self, in_memory_automations, monkeypatch):
        """Los flujos hijos heredan ``started_by_user_id`` del padre."""
        subscribers, complete, _broadcast = self._world(in_memory_automations, monkeypatch, started_by=None)
        from datetime import datetime

        from tests.automation_fakes import execution

        in_memory_automations.executions.add(execution(
            id=6, started_by_user_id=7, start_source="flow", created_at=datetime.fromisoformat(self.STARTED_AT),
        ))
        in_memory_automations.executions.messages[41] = (6, "pending")

        await subscribers.complete_follow_ups_of_a_flow_the_seller_started(
            MessageSent(chat_id="lead-1", message_id=41, actor_user_id=None),
        )

        assert complete.await_args.args == ("lead-1", 7)

    async def test_a_flow_the_system_started_does_not_complete_anything(self, in_memory_automations, monkeypatch):
        subscribers, complete, broadcast = self._world(in_memory_automations, monkeypatch, started_by=None)

        await subscribers.complete_follow_ups_of_a_flow_the_seller_started(
            MessageSent(chat_id="lead-1", message_id=40, actor_user_id=None),
        )

        complete.assert_not_awaited()
        broadcast.assert_not_awaited()

    async def test_a_message_outside_any_flow_does_not_complete_anything(self, in_memory_automations, monkeypatch):
        """Un programado tampoco tiene autor y no es de ninguna ejecución."""
        subscribers, complete, _broadcast = self._world(in_memory_automations, monkeypatch, started_by=7)

        await subscribers.complete_follow_ups_of_a_flow_the_seller_started(
            MessageSent(chat_id="lead-1", message_id=99, actor_user_id=None, scheduled=True),
        )

        complete.assert_not_awaited()

    async def test_a_message_with_an_author_is_left_to_the_tasks_module(self, in_memory_automations, monkeypatch):
        subscribers, complete, _broadcast = self._world(in_memory_automations, monkeypatch, started_by=7)

        await subscribers.complete_follow_ups_of_a_flow_the_seller_started(
            MessageSent(chat_id="lead-1", message_id=40, actor_user_id=7),
        )

        complete.assert_not_awaited()

    async def test_nothing_is_announced_when_there_was_nothing_to_complete(self, in_memory_automations, monkeypatch):
        subscribers, complete, broadcast = self._world(in_memory_automations, monkeypatch, started_by=7, completed=0)

        await subscribers.complete_follow_ups_of_a_flow_the_seller_started(
            MessageSent(chat_id="lead-1", message_id=40, actor_user_id=None),
        )

        complete.assert_awaited_once()
        broadcast.assert_not_awaited()
