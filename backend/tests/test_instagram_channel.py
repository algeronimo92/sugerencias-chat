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


def test_instagram_changes_do_not_reach_the_whatsapp_handlers():
    """Instagram también llama ``messages`` a un campo: sin el prefijo caería
    en el handler de WhatsApp, que busca un ``phone_number_id``."""
    body = {"object": "instagram", "entry": [{"id": ACCOUNT, "changes": [{"field": "messages", "value": {}}]}]}

    assert [change["field"] for change in inbox.split_changes(body)] == ["instagram_messages"]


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
async def test_a_read_receipt_does_not_open_a_chat(received):
    event = {"sender": {"id": PERSON}, "recipient": {"id": ACCOUNT}, "timestamp": 1, "read": {"mid": "m1"}}

    await ig_webhook.instagram_messaging_change(_change(event), "evt-1")

    assert received.identities == [] and received.messages == []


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
