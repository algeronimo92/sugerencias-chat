"""Canal de DM de Instagram, fase 1: conectar la cuenta y recibir los mensajes.

docs/analisis/21-plan-canal-instagram.md. Los cuerpos siguen la forma de
``webhooks/examples`` de Meta para el objeto ``instagram``.
"""

from types import SimpleNamespace
from uuid import UUID

import pytest

from app.integrations.meta import client as meta_client
from app.integrations.meta import instagram as instagram_service
from app.integrations.meta_webhook import inbox, processor
from app.integrations.meta_webhook import instagram as ig_webhook
from app.integrations.whatsapp.channel import SendReceipt
from app.integrations.whatsapp.identity import (
    IGSID,
    ContactIdentity,
    Destination,
    InvalidWhatsAppIdentityError,
)
from app.modules.automations import subscribers as automation_subscribers
from app.modules.conversations.domain.events import ProviderMessageStored
from app.modules.conversations.message_serialization import serialize_message

ACCOUNT = "17841400000000001"
PERSON = "1254459154682919"


def _message_event(message: dict, *, sender: str = PERSON, recipient: str = ACCOUNT) -> dict:
    return {
        "sender": {"id": sender},
        "recipient": {"id": recipient},
        "timestamp": 1793641217000,
        "message": message,
    }


def _change(event: dict) -> dict:
    return {
        "object": "instagram", "entry_id": ACCOUNT, "entry_time": 1793641218,
        "field": inbox.INSTAGRAM_MESSAGING, "value": event,
    }


# --- Inbox ---------------------------------------------------------------------

def test_each_instagram_messaging_item_is_its_own_inbox_event():
    body = {
        "object": "instagram",
        "entry": [{
            "id": ACCOUNT, "time": 1793641218,
            "messaging": [
                _message_event({"mid": "m1", "text": "hola"}),
                _message_event({"mid": "m2", "text": "¿precio?"}),
            ],
        }],
    }

    changes = inbox.split_changes(body)

    assert [change["field"] for change in changes] == ["instagram_messaging", "instagram_messaging"]
    assert [change["value"]["message"]["mid"] for change in changes] == ["m1", "m2"]
    assert {change["entry_id"] for change in changes} == {ACCOUNT}


def test_a_dm_delivered_as_a_change_is_the_same_inbox_event():
    """Con el inicio de sesión unificado Meta manda los objetos de Facebook
    Login for Business: el DM llega en ``changes[]`` con el campo suscrito."""
    event = _message_event({"mid": "m1", "text": "hola"})
    seen = {"sender": {"id": PERSON}, "recipient": {"id": ACCOUNT}, "timestamp": 1793641219, "read": {"mid": "m0"}}
    body = {
        "object": "instagram",
        "entry": [{
            "id": ACCOUNT, "time": 1793641218,
            "changes": [{"field": "messages", "value": event}, {"field": "messaging_seen", "value": seen}],
        }],
    }

    changes = inbox.split_changes(body)

    assert [change["field"] for change in changes] == ["instagram_messaging", "instagram_messaging"]
    assert [change["value"] for change in changes] == [event, seen]
    assert {change["entry_id"] for change in changes} == {ACCOUNT}


def test_every_subscribed_messaging_field_has_a_handler():
    """Lo que se le pide a Meta al conectar tiene que tener quién lo procese."""
    for field in instagram_service.SUBSCRIBED_FIELDS:
        body = {"object": "instagram", "entry": [{"id": ACCOUNT, "changes": [{"field": field, "value": {}}]}]}
        (change,) = inbox.split_changes(body)
        assert change["field"] in processor.FIELD_HANDLERS, field


def test_other_instagram_changes_do_not_reach_the_whatsapp_handlers():
    """Un comentario no es un mensaje, y sin el prefijo un campo con nombre de
    WhatsApp caería en su handler, que busca un ``phone_number_id``."""
    body = {"object": "instagram", "entry": [{"id": ACCOUNT, "changes": [{"field": "comments", "value": {}}]}]}

    (change,) = inbox.split_changes(body)

    assert change["field"] == "instagram_comments"
    assert change["field"] not in processor.FIELD_HANDLERS


def test_whatsapp_bodies_are_split_as_before():
    body = {
        "object": "whatsapp_business_account",
        "entry": [{"id": "waba", "changes": [{"field": "messages", "value": {"x": 1}}], "messaging": [{"x": 2}]}],
    }

    assert [change["field"] for change in inbox.split_changes(body)] == ["messages"]


@pytest.mark.asyncio
async def test_instagram_events_are_routed_by_the_account(monkeypatch):
    calls = []

    async def by_account(account_id):
        calls.append(account_id)
        return SimpleNamespace(organization_id=UUID(int=1))

    monkeypatch.setattr(processor.settings, "multitenancy_enabled", True)
    monkeypatch.setattr(processor, "resolve_tenant_by_instagram_account_id", by_account)

    await processor._tenant_for(_change(_message_event({"mid": "m1", "text": "hola"})))

    assert calls == [ACCOUNT]


# --- Traducción de un mensaje ---------------------------------------------------

def test_a_text_is_one_text_row():
    parts = ig_webhook.message_parts({"mid": "m1", "text": "hola"})

    assert [(p.wa_message_id, p.message_type, p.content) for p in parts] == [("m1", "text", "hola")]


def test_several_photos_become_an_album_with_one_row_each():
    message = {
        "mid": "m1",
        "attachments": [
            {"type": "image", "payload": {"url": "https://cdn.example/a.jpg"}},
            {"type": "image", "payload": {"url": "https://cdn.example/b.jpg"}},
        ],
    }

    parts = ig_webhook.message_parts(message)

    assert [(p.wa_message_id, p.message_type, p.attachment_url) for p in parts] == [
        ("m1", "image", "https://cdn.example/a.jpg"),
        ("m1:1", "image", "https://cdn.example/b.jpg"),
    ]


def test_a_file_is_a_document_and_a_shared_reel_keeps_its_name_and_link():
    file_part, = ig_webhook.message_parts({"mid": "m1", "attachments": [{"type": "file", "payload": {"url": "https://cdn.example/x.pdf"}}]})
    reel_part, = ig_webhook.message_parts({"mid": "m2", "attachments": [{"type": "ig_reel", "payload": {"url": "https://www.instagram.com/reel/1"}}]})

    assert file_part.message_type == "document"
    assert (reel_part.message_type, reel_part.content, reel_part.attachment_url) == (
        "ig_reel", "https://www.instagram.com/reel/1", None,
    )


def test_an_echo_is_the_business_writing_to_the_recipient():
    people = ig_webhook.participants(
        ACCOUNT, _message_event({"mid": "m1", "text": "hola", "is_echo": True}, sender=ACCOUNT, recipient=PERSON),
    )

    assert people == ig_webhook.Participants(account_id=ACCOUNT, contact_id=PERSON, inbound=False)


@pytest.fixture
def received(monkeypatch):
    """El handler con la base, Meta y el almacenamiento reemplazados."""
    state = SimpleNamespace(identities=[], messages=[], media=[], reactions=[], revoked=[], profile_calls=[])

    async def resolve(identity):
        state.identities.append(identity)
        return SimpleNamespace(chat_id="lead-1", lead_created=True)

    async def receive(**values):
        stored = {"id": len(state.messages) + 1, "chat_id": values["chat_id"], "media_url": None, **values}
        state.messages.append(values)
        return stored, True

    async def known_lead(identifier, *, kind=None):
        return None

    async def profile(igsid):
        state.profile_calls.append(igsid)
        return {"name": "Ana Pérez", "username": "ana.perez"}

    async def download(url):
        return b"jpeg", "image/jpeg"

    async def attach(chat_id, message_id, media_url):
        state.media.append((message_id, media_url))

    async def reaction(**values):
        state.reactions.append(values)
        return True

    async def chat_for(mid):
        return None

    async def wa_ids(chat_id, limit=2000):
        return [(10, "m1"), (11, "m1:1"), (12, "otro")]

    async def revoke(chat_id, message_id, *, deleted_at):
        state.revoked.append(message_id)
        return True

    monkeypatch.setattr(ig_webhook, "resolve_whatsapp_identity", resolve)
    monkeypatch.setattr(ig_webhook, "receive_provider_message", receive)
    monkeypatch.setattr(ig_webhook, "lead_id_for_identifier", known_lead)
    monkeypatch.setattr(ig_webhook.instagram_service, "fetch_instagram_profile", profile)
    monkeypatch.setattr(ig_webhook.instagram_service, "download_attachment", download)
    monkeypatch.setattr(ig_webhook, "save_decoded_media", lambda content_type, content, filename=None: "/media/ig.jpg")
    monkeypatch.setattr(ig_webhook, "attach_media", attach)
    monkeypatch.setattr(ig_webhook, "record_provider_reaction", reaction)
    monkeypatch.setattr(ig_webhook, "chat_id_for_wa_message", chat_for)
    monkeypatch.setattr(ig_webhook, "chat_wa_message_ids", wa_ids)
    monkeypatch.setattr(ig_webhook, "record_provider_revoke", revoke)
    return state


@pytest.mark.asyncio
async def test_a_first_dm_creates_the_lead_with_its_instagram_profile(received):
    await ig_webhook.instagram_messaging_change(_change(_message_event({"mid": "m1", "text": "hola"})), "evt-1")

    identity, = received.identities
    assert (identity.phone_number_id, identity.igsid, identity.wa_id, identity.user_id) == (ACCOUNT, PERSON, None, None)
    assert (identity.profile_name, identity.username) == ("Ana Pérez", "ana.perez")
    message, = received.messages
    assert message["channel"] == "instagram"
    assert (message["sender"], message["wa_message_id"], message["message_type"], message["content"]) == (
        "cliente", "m1", "text", "hola",
    )
    assert message["sent_at"].isoformat() == "2026-11-02T17:40:17+00:00"


@pytest.mark.asyncio
async def test_a_dm_dated_in_seconds_keeps_its_date(received):
    event = {**_message_event({"mid": "m1", "text": "hola"}), "timestamp": "1793641217"}

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    assert received.messages[0]["sent_at"] == ig_webhook._timestamp_ms(1793641217000)
    assert received.messages[0]["sent_at"].year == 2026


@pytest.mark.asyncio
async def test_a_known_person_is_not_asked_to_meta_again(received, monkeypatch):
    async def known_lead(identifier, *, kind=None):
        assert kind == IGSID
        return "lead-1"

    monkeypatch.setattr(ig_webhook, "lead_id_for_identifier", known_lead)

    await ig_webhook.instagram_messaging_change(_change(_message_event({"mid": "m1", "text": "hola"})), "evt-1")

    assert received.profile_calls == []


@pytest.mark.asyncio
async def test_a_reply_from_the_instagram_app_is_stored_as_the_sellers(received):
    event = _message_event({"mid": "m9", "text": "Te esperamos", "is_echo": True}, sender=ACCOUNT, recipient=PERSON)

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    message, = received.messages
    assert (message["sender"], message["human_outbound"]) == ("vendedor", True)
    assert received.identities[0].igsid == PERSON
    assert received.profile_calls == []


@pytest.mark.asyncio
async def test_photos_are_downloaded_into_own_storage(received):
    event = _message_event({
        "mid": "m1",
        "attachments": [{"type": "image", "payload": {"url": "https://cdn.example/a.jpg"}}],
    })

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    assert received.media == [(1, "/media/ig.jpg")]


@pytest.mark.asyncio
async def test_a_reply_points_to_the_quoted_dm(received):
    event = _message_event({"mid": "m2", "text": "sí", "reply_to": {"mid": "m1"}})

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    assert received.messages[0]["quoted_wa_message_id"] == "m1"


@pytest.mark.asyncio
async def test_a_deleted_dm_marks_every_row_of_it(received):
    event = _message_event({"mid": "m1", "is_deleted": True})

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    assert received.revoked == [10, 11]
    assert received.messages == []


@pytest.mark.asyncio
async def test_a_reaction_goes_to_its_message(received):
    event = {
        "sender": {"id": PERSON}, "recipient": {"id": ACCOUNT}, "timestamp": 1793641217000,
        "reaction": {"mid": "m1", "action": "react", "reaction": "love", "emoji": "❤"},
    }

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    reaction, = received.reactions
    assert (reaction["target_wa_message_id"], reaction["emoji"], reaction["actor"]) == ("m1", "❤", "customer")
    assert reaction["chat_id"] == "lead-1"


@pytest.mark.asyncio
async def test_a_seen_receipt_marks_the_message_read_without_storing_a_message(received, monkeypatch):
    """``messaging_seen`` es el único estado que da Instagram: queda como el
    ``read`` de WhatsApp sobre el mensaje que la persona vio."""
    statuses = []

    async def record_status(status, *, occurred_at, webhook_event_id):
        statuses.append((status, webhook_event_id))
        return None

    monkeypatch.setattr(ig_webhook, "record_provider_status", record_status)
    event = {"sender": {"id": PERSON}, "recipient": {"id": ACCOUNT}, "timestamp": 1793641217000, "read": {"mid": "m1"}}

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    assert received.messages == []
    [(status, event_id)] = statuses
    assert (status["id"], status["status"], event_id) == ("m1", "read", "evt-1")


# --- Identidad y envío ---------------------------------------------------------

def test_an_instagram_contact_is_identified_by_its_igsid_alone():
    identity = ContactIdentity(phone_number_id=ACCOUNT, wa_id=None, user_id=None, igsid=PERSON)

    assert identity.aliases() == [(IGSID, PERSON)]


def test_a_contact_without_any_identifier_is_still_rejected():
    with pytest.raises(InvalidWhatsAppIdentityError):
        ContactIdentity(phone_number_id=ACCOUNT, wa_id=None, user_id=None)


@pytest.mark.asyncio
async def test_replying_by_whatsapp_to_an_instagram_only_lead_explains_why_not(monkeypatch):
    async def destination(chat_id):
        return Destination(wa_id=None, user_id=None, igsid=PERSON)

    monkeypatch.setattr(meta_client, "resolve_whatsapp_destination", destination)

    with pytest.raises(meta_client.MetaApiError, match="Instagram"):
        await meta_client._recipient("lead-1")


@pytest.mark.asyncio
async def test_automations_do_not_run_on_instagram_messages(monkeypatch):
    """Sus acciones salen por WhatsApp: le escribirían a quien no lo tiene."""
    calls = []

    async def fetch(wa_message_id):
        calls.append(wa_message_id)
        return None

    monkeypatch.setattr(automation_subscribers, "fetch_message_by_wa_id", fetch)
    event = ProviderMessageStored(
        chat_id="lead-1", message_id=1, wa_message_id="m1", inbound=True, conversational=True, channel="instagram",
    )

    await automation_subscribers.follow_provider_message(event)

    assert calls == []


def test_the_thread_says_by_which_channel_each_message_came():
    assert serialize_message({"id": 1, "channel": "instagram"})["channel"] == "instagram"
    # Las consultas que no la seleccionan son de filas de WhatsApp.
    assert serialize_message({"id": 1})["channel"] == "whatsapp"


# --- Conectar la cuenta --------------------------------------------------------

@pytest.fixture
def meta(monkeypatch):
    state = SimpleNamespace(requests=[], saved={}, synced=[], accounts=[{"id": ACCOUNT, "username": "dermicapro"}])

    async def exchange(code):
        assert code == "code-1"
        return "token-1"

    async def graph(method, path, token, *, params=None, data=None):
        state.requests.append((method, path, token, data))
        if path == "me/assigned_instagram_accounts":
            return {"data": state.accounts}
        return {"success": True}

    async def update(values):
        state.saved.update(values)

    async def effective(keys):
        return {key: state.saved.get(key, "") for key in keys}

    monkeypatch.setattr(instagram_service, "_exchange_code", exchange)
    monkeypatch.setattr(instagram_service, "_graph", graph)
    monkeypatch.setattr(instagram_service, "update_settings", update)
    monkeypatch.setattr(instagram_service, "get_effective_many", effective)
    monkeypatch.setattr(instagram_service, "get_current_tenant", lambda: None)
    return state


@pytest.mark.asyncio
async def test_connecting_subscribes_the_account_and_saves_it(meta):
    account = await instagram_service.complete_instagram_signup("code-1")

    assert account == {"id": ACCOUNT, "username": "dermicapro"}
    method, path, token, data = meta.requests[-1]
    assert (method, path, token) == ("POST", f"{ACCOUNT}/subscribed_apps", "token-1")
    assert data["subscribed_fields"].split(",")[0] == "messages"
    assert (meta.saved["instagram_access_token"], meta.saved["instagram_account_id"]) == ("token-1", ACCOUNT)
    status = await instagram_service.instagram_status()
    assert (status["connected"], status["username"]) == (True, "dermicapro")


@pytest.mark.asyncio
async def test_choosing_two_accounts_is_refused_before_saving_anything(meta):
    meta.accounts = [{"id": "1", "username": "a"}, {"id": "2", "username": "b"}]

    with pytest.raises(instagram_service.InstagramApiError, match="solo una"):
        await instagram_service.complete_instagram_signup("code-1")

    assert meta.saved == {}
    assert not any(path.endswith("subscribed_apps") for _m, path, _t, _d in meta.requests)


@pytest.mark.asyncio
async def test_disconnecting_forgets_the_token(meta):
    await instagram_service.complete_instagram_signup("code-1")

    await instagram_service.disconnect_instagram()

    assert (await instagram_service.instagram_status())["connected"] is False
    assert meta.saved["instagram_access_token"] == ""


# --- Fase 2: responder por Instagram -------------------------------------------

from datetime import datetime, timedelta, timezone  # noqa: E402

import httpx  # noqa: E402

from app.modules.conversations.application import outbound  # noqa: E402
from app.modules.conversations.domain import service_window as window_rules  # noqa: E402
from app.modules.conversations.domain.errors import NotSendableOnChannel  # noqa: E402
from app.modules.conversations.infrastructure import outbox_worker  # noqa: E402
from tests.conversation_fakes import in_memory_conversations  # noqa: E402,F401

NOW = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)


def test_an_instagram_window_lasts_24_hours_from_the_last_message():
    expires, human_agent = window_rules.instagram_window(NOW, None, NOW)

    assert expires == NOW + timedelta(hours=24)
    assert human_agent == NOW + timedelta(days=7)


def test_a_conversation_from_a_click_to_direct_ad_stays_open_7_days():
    ad_at = NOW - timedelta(days=3)

    expires, _human_agent = window_rules.instagram_window(ad_at + timedelta(hours=1), ad_at, NOW)

    assert expires == ad_at + timedelta(days=7)


def test_human_agent_only_counts_for_a_person_once_the_normal_window_closed():
    closed = {"is_open": False, "human_agent_open": True}

    assert window_rules.human_agent_applies(closed)
    assert window_rules.window_is_open_for_person(closed)
    assert not window_rules.window_is_open(closed)
    assert not window_rules.human_agent_applies({"is_open": True, "human_agent_open": True})
    assert not window_rules.window_is_open_for_person({"is_open": False, "human_agent_open": False})


@pytest.mark.asyncio
async def test_a_reply_to_an_instagram_lead_is_queued_for_instagram(in_memory_conversations):  # noqa: F811
    in_memory_conversations.channels["lead-ig"] = "instagram"

    await outbound.queue_text("lead-ig", "hola", actor_user_id=7)
    await outbound.queue_text("lead-wa", "hola", actor_user_id=7)

    ig, wa = in_memory_conversations.outbox.queued
    assert (ig["job"]["channel"], wa["job"]["channel"]) == ("instagram", "whatsapp")


@pytest.mark.asyncio
async def test_what_instagram_cannot_carry_is_refused_before_queueing(in_memory_conversations):  # noqa: F811
    in_memory_conversations.channels["lead-ig"] = "instagram"
    image = {"message": {"type": "image", "image": {"link": "x"}}, "content": None}

    with pytest.raises(NotSendableOnChannel):
        await outbound.queue_messages("lead-ig", [image], actor_user_id=7)

    assert in_memory_conversations.outbox.queued == []


@pytest.mark.asyncio
async def test_reactions_are_not_sent_to_instagram(in_memory_conversations):  # noqa: F811
    in_memory_conversations.channels["lead-ig"] = "instagram"

    with pytest.raises(NotSendableOnChannel):
        await outbound.send_reaction("lead-ig", "m1", "")

    assert in_memory_conversations.sender.calls == []


def test_only_text_is_translated_for_instagram():
    assert instagram_service.instagram_message({"type": "text", "text": {"body": "hola"}}) == {"text": "hola"}
    with pytest.raises(instagram_service.InstagramUnsupportedMessageError):
        instagram_service.instagram_message({"type": "image", "image": {"id": "1"}})
    with pytest.raises(instagram_service.InstagramUnsupportedMessageError) as long_text:
        instagram_service.instagram_message({"type": "text", "text": {"body": "á" * 501}})
    assert "1000" in long_text.value.user_message


@pytest.fixture
def graph_send(monkeypatch):
    """El envío con la Graph API y la base reemplazadas."""
    state = SimpleNamespace(requests=[], response=httpx.Response(200, json={"recipient_id": PERSON, "message_id": "mid-1"}))

    class Client:
        async def post(self, url, *, json, headers, timeout):
            state.requests.append((url, json, headers))
            return state.response

    async def effective(keys):
        return {"instagram_access_token": "token-1", "instagram_account_id": ACCOUNT}

    async def destination(chat_id):
        return Destination(wa_id=None, user_id=None, igsid=PERSON)

    monkeypatch.setattr(instagram_service, "_client", lambda: Client())
    monkeypatch.setattr(instagram_service, "get_effective_many", effective)
    monkeypatch.setattr("app.integrations.whatsapp.identity.resolve_whatsapp_destination", destination)
    return state


@pytest.mark.asyncio
async def test_a_dm_goes_to_the_account_messages_edge_with_the_igsid(graph_send):
    receipt = await instagram_service.instagram_sender.send("lead-1", {"type": "text", "text": {"body": "hola"}})

    [(url, body, headers)] = graph_send.requests
    assert url == f"https://graph.facebook.com/v27.0/{ACCOUNT}/messages"
    assert body == {"recipient": {"id": PERSON}, "message": {"text": "hola"}}
    assert headers["Authorization"] == "Bearer token-1"
    assert receipt.provider_message_id == "mid-1"


@pytest.mark.asyncio
async def test_a_human_agent_reply_carries_the_tag(graph_send):
    await instagram_service.instagram_sender.send("lead-1", {"type": "text", "text": {"body": "hola"}}, human_agent=True)

    [(_url, body, _headers)] = graph_send.requests
    assert (body["messaging_type"], body["tag"]) == ("MESSAGE_TAG", "HUMAN_AGENT")


@pytest.mark.asyncio
async def test_a_closed_window_rejection_is_explained_and_not_retried(graph_send):
    graph_send.response = httpx.Response(400, json={"error": {"code": 10, "error_subcode": 2534022, "message": "x"}})

    with pytest.raises(instagram_service.InstagramSendError) as rejected:
        await instagram_service.instagram_sender.send("lead-1", {"type": "text", "text": {"body": "hola"}})

    assert "ventana" in rejected.value.user_message
    assert outbox_worker.classify_send_failure(rejected.value) == outbox_worker.SendOutcome.DEFINITIVE


@pytest.mark.asyncio
async def test_a_rate_limit_is_retried(graph_send):
    graph_send.response = httpx.Response(400, json={"error": {"code": 613, "message": "Calls exceeded"}})

    with pytest.raises(instagram_service.InstagramSendError) as rejected:
        await instagram_service.instagram_sender.send("lead-1", {"type": "text", "text": {"body": "hola"}})

    assert outbox_worker.classify_send_failure(rejected.value) == outbox_worker.SendOutcome.RETRYABLE


@pytest.fixture
def instagram_job(monkeypatch):
    state = SimpleNamespace(window={"is_open": True, "human_agent_open": True}, sent=[], whatsapp=[])

    async def window(chat_id):
        return state.window

    async def send(chat_id, message, *, human_agent=False):
        state.sent.append((chat_id, message, human_agent))
        return SendReceipt("mid-1", sent_body={"recipient": {"id": PERSON}})

    async def whatsapp_send(chat_id, message):
        state.whatsapp.append(chat_id)

    monkeypatch.setattr(outbox_worker, "get_customer_service_window", window)
    monkeypatch.setattr(outbox_worker.instagram_sender, "send", send)
    channel = SimpleNamespace(sender=SimpleNamespace(send=whatsapp_send))
    monkeypatch.setattr(outbox_worker, "current_channel", lambda: channel)
    return state


def _job(actor_user_id=7):
    return {
        "id": 1, "message_id": 1, "chat_id": "lead-1", "attempts": 0,
        "payload": {"message": {"type": "text", "text": {"body": "hola"}}, "channel": "instagram",
                    "actor_user_id": actor_user_id},
    }


@pytest.mark.asyncio
async def test_the_worker_sends_instagram_jobs_through_instagram(instagram_job):
    await outbox_worker._send(_job())

    assert instagram_job.sent == [("lead-1", {"type": "text", "text": {"body": "hola"}}, False)]
    assert instagram_job.whatsapp == []


@pytest.mark.asyncio
async def test_a_person_replying_after_24_hours_uses_human_agent(instagram_job):
    instagram_job.window = {"is_open": False, "human_agent_open": True}

    await outbox_worker._send(_job(actor_user_id=7))

    assert instagram_job.sent[0][2] is True


@pytest.mark.asyncio
async def test_an_automation_after_24_hours_is_rejected_without_calling_meta(instagram_job):
    instagram_job.window = {"is_open": False, "human_agent_open": True}

    with pytest.raises(outbox_worker.InstagramWindowClosed):
        await outbox_worker._send(_job(actor_user_id=None))

    assert instagram_job.sent == []
