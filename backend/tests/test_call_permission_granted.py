"""Cuando el cliente acepta que lo llamen, quien pidió el permiso se entera.

Antes la respuesta era un mensaje más del chat: con el CRM a la vista no
avisaba nada, con el CRM cerrado no llegaba a ningún lado y no quedaba en la
campanita para revisarlo después.
"""

import copy

import pytest

from app.modules.conversations.application.inbound import receive_provider_message
from app.modules.conversations.domain.calls import accepted_call_permission
from app.modules.conversations.domain.events import CallPermissionGranted
from app.modules.notifications import subscribers
from app.modules.notifications.types import NotificationType
from tests.meta_fixtures import inbound_message

REPLY = inbound_message("interactive_call_permission_reply")


def _reply(**changes) -> dict:
    message = copy.deepcopy(REPLY)
    message["interactive"]["call_permission_reply"].update(changes)
    return message


async def _receive(message: dict, *, sender: str = "cliente", event: str = "e1"):
    return await receive_provider_message(
        chat_id="lead-1", sender=sender, wa_message_id=message["id"], message_type=message["type"],
        message_subtype=message["interactive"]["type"], provider_payload=message, content="Aceptó que le llamen",
        sent_at=None, quoted_wa_message_id=None, webhook_event_id=event,
    )


def test_only_an_acceptance_counts_as_permission():
    assert accepted_call_permission("call_permission_reply", REPLY) is not None
    assert accepted_call_permission("call_permission_reply", _reply(response="reject")) is None
    assert accepted_call_permission("button_reply", REPLY) is None
    assert accepted_call_permission("call_permission_reply", None) is None
    assert accepted_call_permission("call_permission_reply", {"interactive": "roto"}) is None


async def test_accepting_announces_the_permission_once(in_memory_conversations):
    await _receive(REPLY)
    # Meta reintenta sus avisos: el mismo mensaje no avisa dos veces.
    await _receive(REPLY, event="e2")

    [granted] = in_memory_conversations.of(CallPermissionGranted)
    assert (granted.chat_id, granted.permanent) == ("lead-1", False)


async def test_a_permanent_permission_is_told_apart(in_memory_conversations):
    await _receive(_reply(is_permanent=True))

    [granted] = in_memory_conversations.of(CallPermissionGranted)
    assert granted.permanent is True


async def test_a_rejection_announces_nothing(in_memory_conversations):
    await _receive(_reply(response="reject"))

    assert in_memory_conversations.of(CallPermissionGranted) == []


async def test_an_echo_from_the_business_phone_is_not_a_permission(in_memory_conversations):
    await _receive(REPLY, sender="vendedor")

    assert in_memory_conversations.of(CallPermissionGranted) == []


@pytest.fixture
def bell(monkeypatch):
    """La campanita, el aviso en vivo y el push, en memoria."""
    sent = {"saved": [], "live": [], "push": [], "requester": None, "agents": [{"id": 1}, {"id": 2}], "lead": {"nombre": "Josefina"}}

    async def agents(_chat_id):
        return sent["agents"]

    async def requester(_chat_id):
        return sent["requester"]

    async def lead(_chat_id):
        return sent["lead"]

    async def save(user_id, kind, title, body, lead_id=None, source_id=None, metadata=None):
        notification = {"id": len(sent["saved"]) + 1, "notification_type": kind, "title": title, "body": body, "lead_id": lead_id}
        sent["saved"].append((user_id, kind, title, body, lead_id, source_id))
        return notification

    async def live(user_id, payload):
        sent["live"].append((user_id, payload["type"]))

    async def push(user_id, title, body, url, tag=None):
        sent["push"].append((user_id, url, tag))

    monkeypatch.setattr(subscribers, "call_agents_for", agents)
    monkeypatch.setattr(subscribers, "last_call_permission_requester", requester)
    monkeypatch.setattr(subscribers, "fetch_lead_raw", lead)
    monkeypatch.setattr(subscribers, "create_system_notification", save)
    monkeypatch.setattr(subscribers.manager, "send_to_user", live)
    monkeypatch.setattr(subscribers, "send_push_to_user", push)
    return sent


GRANTED = CallPermissionGranted(chat_id="lead-1", message_id=77, permanent=False)


async def test_who_asked_gets_it_in_the_bell_live_and_by_push(bell):
    bell["requester"] = 2

    await subscribers.notify_call_permission_granted(GRANTED)

    assert bell["saved"] == [(
        2, NotificationType.CALL_PERMISSION_GRANTED, "Ya puedes llamar por WhatsApp",
        "Josefina aceptó que le llames", "lead-1", "call-permission:77",
    )]
    assert bell["live"] == [(2, "notification_created")]
    # El push abre la conversación, donde el botón Llamar ya está activo.
    assert bell["push"] == [(2, "/chat/lead-1", "call-permission-77")]


async def test_without_a_requester_everyone_who_answers_calls_finds_out(bell):
    await subscribers.notify_call_permission_granted(GRANTED)

    assert [saved[0] for saved in bell["saved"]] == [1, 2]


async def test_a_requester_who_no_longer_answers_calls_does_not_swallow_it(bell):
    bell["requester"] = 9

    await subscribers.notify_call_permission_granted(GRANTED)

    assert [saved[0] for saved in bell["saved"]] == [1, 2]


async def test_it_says_when_the_permission_does_not_expire_and_names_a_lead_without_name(bell):
    bell["requester"] = 1
    bell["lead"] = {"nombre": None, "telefono": "51987654321"}

    await subscribers.notify_call_permission_granted(CallPermissionGranted(chat_id="lead-1", message_id=77, permanent=True))

    assert bell["saved"][0][3] == "51987654321 aceptó que le llames siempre"


async def test_a_failure_does_not_reach_whoever_stored_the_message(bell, monkeypatch):
    async def broken(_chat_id):
        raise RuntimeError("sin base")

    monkeypatch.setattr(subscribers, "call_agents_for", broken)

    await subscribers.notify_call_permission_granted(GRANTED)

    assert bell["saved"] == []
