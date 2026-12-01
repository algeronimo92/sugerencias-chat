"""Tests de la ejecución de acciones, con Meta y la base sustituidas.

Cubre sobre todo el envío de plantillas: es la única acción que produce un
efecto irreversible hacia afuera (un WhatsApp al cliente).
"""

import dataclasses
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.integrations.whatsapp.channel import ChannelError
from app.modules.automations.ports.types import AutomationActionType, AutomationExecutionStatus, AutomationRecipient, AutomationTrigger
from app.modules.automations.application.actions import execute_action
from app.modules.automations.application.engine import run_visual_execution
from app.modules.automations.domain.events import (
    AutomationMessagesQueued,
    AutomationNotificationCreated,
    AutomationTaskCreated,
)
from app.modules.automations.domain.execution import resolve_recipient
from tests.automation_fakes import validated_actions
from tests.conftest import make_chat, make_execution, make_rule


def template(**overrides):
    defaults = {
        "id": 5, "content": "Hola {{nombre}}", "is_active": True,
        "template_type": "internal", "interactive_type": "none",
    }
    return {**defaults, **overrides}


def official_template(**overrides):
    """Una plantilla de Meta aprobada, como la arma Plantillas: variables
    posicionales y el valor de cada una configurado con variables del lead."""
    return {
        "template_type": "official", "content": "Hola {{1}}, ¿seguimos con {{2}}?",
        "official_name": "seguimiento", "official_language": "es",
        "official_status": "APPROVED", "official_parameter_values": ["{{ nombre }}", "{{servicio}}"],
        "official_header_type": "none", "official_header_text": None,
        "official_header_media_url": None, "official_header_media_filename": None,
        "official_footer": None, "official_buttons": [],
        **overrides,
    }


def attachment(**overrides):
    defaults = {
        "id": 1, "media_url": "/media/foto.jpg", "content_type": "image/jpeg",
        "filename": "foto.jpg",
    }
    return {**defaults, **overrides}


def media_asset(**overrides):
    defaults = {
        "id": 9, "media_url": "/media/audio.ogg", "content_type": "audio/ogg",
        "filename": "audio.ogg",
    }
    return {**defaults, **overrides}


def two_message_flow():
    def message(node_id, text):
        return {"id": node_id, "type": "action", "position": {"x": 0, "y": 0}, "data": {
            "action": {"type": AutomationActionType.SEND_MESSAGE, "text": text},
        }}

    return {
        "conditions": {},
        "nodes": [
            {"id": "t", "type": "trigger", "position": {"x": 0, "y": 0}, "data": {"trigger_type": "manual"}},
            message("m1", "Primero"),
            message("m2", "Segundo"),
            {"id": "e", "type": "end", "position": {"x": 0, "y": 0}, "data": {"label": "Fin"}},
        ],
        "edges": [
            {"id": "1", "source": "t", "target": "m1", "source_handle": "next"},
            {"id": "2", "source": "m1", "target": "m2", "source_handle": "next"},
            {"id": "3", "source": "m2", "target": "e", "source_handle": "next"},
        ],
    }


def deps_with_media_asset(deps, asset):
    """La librería de medios devuelve el recurso indicado (o None, para
    simular que ya no existe)."""
    return dataclasses.replace(deps, load_media_asset=AsyncMock(return_value=asset))


def deps_with_template(deps, tpl, attachments=()):
    """El catálogo devuelve la plantilla indicada con sus adjuntos."""
    return dataclasses.replace(deps, load_template=AsyncMock(return_value={**tpl, "attachments": list(attachments)}))


class TestSendMediaValidation:
    async def test_rule_accepts_and_preserves_caption(self, in_memory_automations):
        actions = await validated_actions([{
                "type": AutomationActionType.SEND_MEDIA,
                "media_asset_id": 9,
                "caption": "  Hola {{nombre}}  ",
            }])

        assert actions == [{
            "type": AutomationActionType.SEND_MEDIA,
            "media_asset_id": 9,
            "caption": "Hola {{nombre}}",
        }]

    async def test_rule_rejects_caption_over_limit(self, in_memory_automations):
        with pytest.raises(ValueError, match="puede tener hasta 1024"):
            await validated_actions([{
                    "type": AutomationActionType.SEND_MEDIA,
                    "media_asset_id": 9,
                    "caption": "x" * 1025,
                }])


class TestCreateTask:
    async def test_creates_task_with_rendered_title_and_due_date(self, deps, recorder, frozen_now):
        action = {
            "type": AutomationActionType.CREATE_TASK,
            "title": "Seguir a {{nombre}}", "description": None,
            "task_type": "seguimiento", "priority": "normal",
            "due_minutes": 60, "remind_minutes_before": 15,
            "assigned_user_id": None,
        }
        result = await execute_action(action, make_chat(), make_execution(), make_rule(), deps)

        assert result["status"] == AutomationExecutionStatus.COMPLETED
        assert recorder.tasks[0]["title"] == "Seguir a Ana"
        assert recorder.tasks[0]["due_at"] == frozen_now + timedelta(minutes=60)
        assert recorder.tasks[0]["remind_at"] == frozen_now + timedelta(minutes=45)
        assert recorder.of(AutomationTaskCreated) == [AutomationTaskCreated(task_id=1)]

    async def test_falls_back_to_lead_seller_when_no_assignee(self, deps, recorder):
        action = {
            "type": AutomationActionType.CREATE_TASK, "title": "X", "description": None,
            "task_type": "seguimiento", "priority": "normal",
            "due_minutes": 30, "remind_minutes_before": 0, "assigned_user_id": None,
        }
        await execute_action(action, make_chat(vendedor_id=7), make_execution(), make_rule(), deps)
        assert recorder.tasks[0]["assigned_user_id"] == 7

    async def test_fails_when_nobody_can_be_assigned(self, deps):
        action = {
            "type": AutomationActionType.CREATE_TASK, "title": "X", "description": None,
            "task_type": "seguimiento", "priority": "normal",
            "due_minutes": 30, "remind_minutes_before": 0, "assigned_user_id": None,
        }
        with pytest.raises(ValueError, match="no tiene vendedor"):
            await execute_action(action, make_chat(vendedor_id=None), make_execution(), make_rule(), deps)


class TestTagsAndStage:
    async def test_add_tag(self, deps, recorder):
        action = {"type": AutomationActionType.ADD_TAG, "tag_id": 3}
        result = await execute_action(action, make_chat(), make_execution(), make_rule(), deps)
        assert result["status"] == AutomationExecutionStatus.COMPLETED
        assert recorder.tags_added == [("4316bc30-f78c-57a2-8f98-bff9087678d6", 3)]

    async def test_manual_flow_attributes_lead_change_to_its_initiator(self, deps):
        received = None

        async def update_lead(chat_id, values, actor_type="system", actor_user_id=None):
            nonlocal received
            received = (chat_id, values, actor_type, actor_user_id)
            return values

        action = {"type": AutomationActionType.CHANGE_SERVICE, "service": "Botox premium"}
        await execute_action(
            action,
            make_chat(),
            make_execution(started_by_user_id=7),
            make_rule(),
            dataclasses.replace(deps, update_lead=update_lead),
        )

        assert received == (
            "4316bc30-f78c-57a2-8f98-bff9087678d6",
            {"servicio_interes": "Botox premium"},
            "user",
            7,
        )

    async def test_remove_tag_that_was_not_assigned_is_skipped_not_failed(self, deps):
        async def remove_nothing(chat_id, tag_id, user_id):
            return False

        action = {"type": AutomationActionType.REMOVE_TAG, "tag_id": 3}
        result = await execute_action(
            action, make_chat(), make_execution(), make_rule(),
            dataclasses.replace(deps, remove_tag=remove_nothing),
        )
        assert result["status"] == AutomationExecutionStatus.SKIPPED

    async def test_change_stage_updates_local_chat_for_later_actions(self, deps, recorder):
        chat = make_chat(stage="nuevo")
        action = {"type": AutomationActionType.CHANGE_STAGE, "stage": "oferta_presentada"}
        await execute_action(action, chat, make_execution(), make_rule(), deps)
        assert recorder.stage_changes == [("4316bc30-f78c-57a2-8f98-bff9087678d6", "oferta_presentada")]
        # El chat en memoria se actualiza para que una acción posterior de la
        # misma ejecución vea la etapa nueva.
        assert chat["stage"] == "oferta_presentada"

    async def test_change_service_sets_the_new_value(self, deps, recorder):
        chat = make_chat(servicio_interes="Botox")
        action = {"type": AutomationActionType.CHANGE_SERVICE, "service": "Hollywood Peel"}
        await execute_action(action, chat, make_execution(), make_rule(), deps)
        assert recorder.lead_updates == [("4316bc30-f78c-57a2-8f98-bff9087678d6", {"servicio_interes": "Hollywood Peel"})]
        assert chat["servicio_interes"] == "Hollywood Peel"

    async def test_change_service_with_none_clears_it(self, deps, recorder):
        action = {"type": AutomationActionType.CHANGE_SERVICE, "service": None}
        await execute_action(action, make_chat(), make_execution(), make_rule(), deps)
        assert recorder.lead_updates == [("4316bc30-f78c-57a2-8f98-bff9087678d6", {"servicio_interes": None})]

    async def test_change_service_fails_when_lead_is_gone(self, deps):
        async def not_found(chat_id, values, actor_type="system", actor_user_id=None):
            return None

        action = {"type": AutomationActionType.CHANGE_SERVICE, "service": "Botox"}
        with pytest.raises(ValueError, match="Lead no encontrado"):
            await execute_action(
                action, make_chat(), make_execution(), make_rule(),
                dataclasses.replace(deps, update_lead=not_found),
            )


class TestConversationState:
    async def test_rule_accepts_and_preserves_state(self, in_memory_automations):
        actions = await validated_actions([{
                "type": AutomationActionType.SET_CONVERSATION_STATE,
                "state": "closed",
            }])

        assert actions == [{
            "type": AutomationActionType.SET_CONVERSATION_STATE,
            "state": "closed",
        }]

    async def test_rule_rejects_unknown_state(self, in_memory_automations):
        with pytest.raises(ValueError, match="se abre o se cierra"):
            await validated_actions([{
                    "type": AutomationActionType.SET_CONVERSATION_STATE,
                    "state": "toggle",
                }])

    async def test_opens_a_closed_conversation(self, deps, recorder):
        chat = make_chat(conversacion_abierta=False)
        action = {
            "type": AutomationActionType.SET_CONVERSATION_STATE,
            "state": "open",
        }

        result = await execute_action(
            action, chat, make_execution(), make_rule(), deps,
        )

        assert result["status"] == AutomationExecutionStatus.COMPLETED
        assert recorder.lead_updates == [(
            "4316bc30-f78c-57a2-8f98-bff9087678d6", {"conversacion_abierta": True},
        )]
        assert chat["conversacion_abierta"] is True
        # El aviso por WebSocket lo emite el suscriptor de leads.

    async def test_closes_an_open_conversation(self, deps, recorder):
        chat = make_chat(conversacion_abierta=True)
        action = {
            "type": AutomationActionType.SET_CONVERSATION_STATE,
            "state": "closed",
        }

        result = await execute_action(
            action, chat, make_execution(), make_rule(), deps,
        )

        assert result["status"] == AutomationExecutionStatus.COMPLETED
        assert recorder.lead_updates == [(
            "4316bc30-f78c-57a2-8f98-bff9087678d6", {"conversacion_abierta": False},
        )]
        assert chat["conversacion_abierta"] is False
        # El aviso por WebSocket lo emite el suscriptor de leads.

    async def test_same_state_is_idempotent(self, deps, recorder):
        action = {
            "type": AutomationActionType.SET_CONVERSATION_STATE,
            "state": "open",
        }

        result = await execute_action(
            action,
            make_chat(conversacion_abierta=True),
            make_execution(),
            make_rule(),
            deps,
        )

        assert result["status"] == AutomationExecutionStatus.SKIPPED
        assert recorder.lead_updates == []
        assert recorder.events == []


class TestNotify:
    async def test_notifies_lead_seller_by_default(self, deps, recorder):
        action = {
            "type": AutomationActionType.NOTIFY, "recipient": AutomationRecipient.SELLER,
            "user_id": None, "title": "Revisa {{nombre}}", "body": "Pendiente",
        }
        await execute_action(action, make_chat(vendedor_id=7), make_execution(), make_rule(), deps)
        assert recorder.notifications[0]["user_id"] == 7
        assert recorder.notifications[0]["title"] == "Revisa Ana"
        [announced] = recorder.of(AutomationNotificationCreated)
        assert announced.user_id == 7

    def test_specific_recipient_wins_over_lead_seller(self):
        action = {"recipient": AutomationRecipient.SPECIFIC, "user_id": 99}
        assert resolve_recipient(action, make_chat(vendedor_id=7), {}) == 99

    def test_falls_back_to_payload_assignee(self):
        action = {"recipient": AutomationRecipient.SELLER}
        assert resolve_recipient(action, make_chat(vendedor_id=None), {"assigned_user_id": 4}) == 4

    def test_raises_when_no_recipient_can_be_resolved(self):
        with pytest.raises(ValueError, match="no tiene vendedor"):
            resolve_recipient({"recipient": AutomationRecipient.SELLER}, make_chat(vendedor_id=None), {})


class TestSendTemplate:
    async def test_sends_rendered_text_and_records_message(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        result = await execute_action(
            action, make_chat(), make_execution(), make_rule(), deps_with_template(deps, template()),
        )
        assert outbox.enqueued == [(
            "4316bc30-f78c-57a2-8f98-bff9087678d6",
            [{"content": "Hola Ana", "message": {"type": "text", "text": {"body": "Hola Ana"}}}],
        )]
        assert result["message_ids"] == [1]

    async def test_refuses_to_send_when_window_is_closed(self, deps, outbox):
        async def closed_window(chat_id):
            return {"is_open": False, "seconds_remaining": 0}

        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        closed = dataclasses.replace(deps_with_template(deps, template()), get_customer_service_window=closed_window)
        with pytest.raises(ValueError, match="ventana de 24 horas"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), closed)
        assert outbox.enqueued == []

    async def test_a_manual_permit_does_not_send_what_another_app_handles(self, deps, outbox):
        """El permiso de "enviar igual" es para una ventana vencida. Con la
        conversación en manos de otra aplicación Meta rechaza el texto libre
        (131070) lo autorice quien lo autorice."""
        async def other_app(chat_id):
            return {"is_open": False, "other_app_in_control": True, "seconds_remaining": 3600}

        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        handled_elsewhere = dataclasses.replace(deps_with_template(deps, template()), get_customer_service_window=other_app)
        with pytest.raises(ValueError, match="otra aplicación") as exc:
            await execute_action(
                action, make_chat(), make_execution(window_override_by_user_id=3), make_rule(), handled_elsewhere,
            )
        # Sin el código de "ventana cerrada": la alerta no ofrece autorizarlo.
        assert exc.value.execution_error is None
        assert outbox.enqueued == []

    async def test_sends_text_as_caption_of_first_compatible_attachment(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        with_media = deps_with_template(
            deps, template(),
            [attachment(filename="foto.jpg"), attachment(id=2, filename="guia.pdf", content_type="application/pdf")],
        )
        await execute_action(action, make_chat(), make_execution(), make_rule(), with_media)

        # El texto se integra al primer adjunto y todo queda en una única
        # llamada a enqueue_messages.
        assert len(outbox.enqueued) == 1
        chat_id, items = outbox.enqueued[0]
        assert chat_id == "4316bc30-f78c-57a2-8f98-bff9087678d6"
        assert len(items) == 2
        assert items[0]["content"] == "Hola Ana"
        assert items[0]["message"] == {"type": "image", "image": {"caption": "Hola Ana"}}
        assert items[0]["media"]["media_url"] == "/media/foto.jpg"
        assert items[1]["message"] == {"type": "document", "document": {"filename": "guia.pdf"}}

    async def test_audio_only_template_keeps_text_as_separate_message(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        audio = attachment(content_type="audio/ogg", filename="indicacion.ogg")
        await execute_action(
            action, make_chat(), make_execution(), make_rule(),
            deps_with_template(deps, template(), [audio]),
        )

        _, items = outbox.enqueued[0]
        assert items[0] == {"content": "Hola Ana", "message": {"type": "text", "text": {"body": "Hola Ana"}}}
        # Meta no admite epígrafe en audio: el texto va aparte.
        assert items[1]["message"] == {"type": "audio", "audio": {"voice": True}}

    async def test_attachment_only_template_needs_no_text(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        only_media = deps_with_template(deps, template(content="  "), [attachment()])
        await execute_action(action, make_chat(), make_execution(), make_rule(), only_media)
        _, items = outbox.enqueued[0]
        assert len(items) == 1
        assert items[0]["message"]["type"] == "image"

    @pytest.mark.parametrize(("bad", "reason"), [
        ({"is_active": False}, "desactivada"),
        ({"interactive_type": "button"}, "botones o lista"),
        (official_template(official_status="PAUSED"), "no está aprobada"),
        (official_template(official_parameter_values=["{{nombre}}", "{{cita.fecha}}"]), "datos de la cita"),
        (official_template(official_parameter_values=[]), "Falta configurar"),
    ])
    async def test_rejects_templates_that_are_no_longer_automatable(self, deps, outbox, bad, reason):
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        invalid = deps_with_template(deps, template(**bad))
        with pytest.raises(ValueError, match=reason):
            await execute_action(action, make_chat(), make_execution(), make_rule(), invalid)
        assert outbox.enqueued == []

    async def test_rejects_text_over_whatsapp_limit(self, deps):
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        huge = deps_with_template(deps, template(content="x" * 5000))
        with pytest.raises(ValueError, match="no es válido"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), huge)


class TestSendOfficialTemplate:
    """Una plantilla de Meta aprobada sale aunque la ventana esté cerrada, con
    el mismo armado que el envío manual desde el chat."""

    @staticmethod
    def closed(deps):
        async def closed_window(chat_id):
            return {"is_open": False, "seconds_remaining": 0}

        return dataclasses.replace(
            deps_with_template(deps, template(**official_template())), get_customer_service_window=closed_window,
        )

    async def test_does_not_send_while_another_app_handles_the_conversation(self, deps, outbox):
        """Meta aceptaría la plantilla, pero la conversación la atiende otra
        aplicación conectada al número: el cliente recibiría dos sistemas."""
        async def other_app(chat_id):
            return {"is_open": False, "other_app_in_control": True, "seconds_remaining": 3600}

        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        handled_elsewhere = dataclasses.replace(
            deps_with_template(deps, template(**official_template())), get_customer_service_window=other_app,
        )
        with pytest.raises(ValueError, match="otra aplicación"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), handled_elsewhere)
        assert outbox.enqueued == []

    async def test_sends_with_the_window_closed_and_lead_values(self, deps, outbox, recorder):
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        result = await execute_action(
            action, make_chat(servicio_interes="Limpieza facial"), make_execution(), make_rule(), self.closed(deps),
        )

        [(_chat_id, [item])] = outbox.enqueued
        assert item["message"]["type"] == "template"
        assert item["message"]["template"]["name"] == "seguimiento"
        assert item["message"]["template"]["components"] == [{"type": "body", "parameters": [
            {"type": "text", "text": "Ana"}, {"type": "text", "text": "Limpieza facial"},
        ]}]
        assert item["content"] == "Hola Ana, ¿seguimos con Limpieza facial?"
        assert result["template_id"] == 5
        assert recorder.of(AutomationMessagesQueued)

    async def test_fails_when_a_variable_is_empty_for_the_lead(self, deps, outbox):
        # Meta rechaza un parámetro vacío: mejor fallar con un motivo claro.
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        with pytest.raises(ValueError, match="quedó vacía"):
            await execute_action(
                action, make_chat(servicio_interes=None), make_execution(), make_rule(), self.closed(deps),
            )
        assert outbox.enqueued == []

    async def test_carries_the_step_dedupe_key(self, deps, outbox):
        # Un reintento tras un crash no le manda (ni le cobra) dos veces.
        action = {"type": AutomationActionType.SEND_TEMPLATE, "template_id": 5}
        await execute_action(
            action, make_chat(servicio_interes="Limpieza facial"), make_execution(), make_rule(),
            self.closed(deps), position=2,
        )
        [(_chat_id, [item])] = outbox.enqueued
        assert item["dedupe_key"].startswith("automation:")


class TestSendMessage:
    """Enviar texto libre sin plantilla — mismo circuito que SendTemplate
    pero sin buscar plantilla ni adjuntos."""

    async def test_sends_rendered_text_and_records_message(self, deps, outbox, recorder):
        action = {"type": AutomationActionType.SEND_MESSAGE, "text": "Hola {{nombre}}, ¿seguimos?"}
        result = await execute_action(action, make_chat(), make_execution(), make_rule(), deps)
        assert recorder.of(AutomationMessagesQueued) == [
            AutomationMessagesQueued(chat_id="4316bc30-f78c-57a2-8f98-bff9087678d6"),
        ]
        assert outbox.enqueued == [(
            "4316bc30-f78c-57a2-8f98-bff9087678d6",
            [{"content": "Hola Ana, ¿seguimos?", "message": {"type": "text", "text": {"body": "Hola Ana, ¿seguimos?"}}}],
        )]
        assert result["message_ids"] == [1]

    async def test_refuses_to_send_when_window_is_closed(self, deps, outbox):
        async def closed_window(chat_id):
            return {"is_open": False, "seconds_remaining": 0}

        action = {"type": AutomationActionType.SEND_MESSAGE, "text": "Hola"}
        closed = dataclasses.replace(deps, get_customer_service_window=closed_window)
        with pytest.raises(ValueError, match="ventana de 24 horas"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), closed)
        assert outbox.enqueued == []

    async def test_rejects_text_that_renders_empty(self, deps):
        action = {"type": AutomationActionType.SEND_MESSAGE, "text": "   "}
        with pytest.raises(ValueError, match="no tiene contenido"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), deps)

    async def test_rejects_text_over_whatsapp_limit(self, deps):
        action = {"type": AutomationActionType.SEND_MESSAGE, "text": "x" * 5000}
        with pytest.raises(ValueError, match="no es válido"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), deps)


class TestReactToLastCustomerMessage:
    async def test_reacts_to_latest_customer_message_and_updates_chat(self, deps, recorder, whatsapp):
        action = {
            "type": AutomationActionType.REACT_TO_LAST_CUSTOMER_MESSAGE,
            "emoji": "❤️",
        }

        result = await execute_action(action, make_chat(), make_execution(), make_rule(), deps)

        assert whatsapp.reactions == [("4316bc30-f78c-57a2-8f98-bff9087678d6", "CLIENT-WA-42", "❤️")]
        assert result["message_id"] == 1
        assert result["emoji"] == "❤️"
        # El aviso a los paneles lo da conversations al registrar la reacción.
        assert recorder.events == []

    async def test_fails_clearly_when_customer_has_no_confirmed_message(self, deps, whatsapp):
        async def no_target(chat_id):
            return None

        action = {
            "type": AutomationActionType.REACT_TO_LAST_CUSTOMER_MESSAGE,
            "emoji": "👍",
        }
        without_target = dataclasses.replace(
            deps, fetch_latest_customer_message_target=no_target,
        )

        with pytest.raises(ValueError, match="No hay un mensaje confirmado del cliente"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), without_target)
        assert whatsapp.reactions == []

    async def test_does_not_persist_if_whatsapp_rejects_reaction(self, deps, recorder, whatsapp):
        whatsapp.fail_with = RuntimeError("Meta no disponible")
        action = {
            "type": AutomationActionType.REACT_TO_LAST_CUSTOMER_MESSAGE,
            "emoji": "😂",
        }

        with pytest.raises(RuntimeError, match="Meta no disponible"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), deps)
        assert whatsapp.reactions == []
        assert recorder.events == []

    async def test_meta_still_down_after_retries_skips_the_step_instead_of_failing_the_flow(self, deps, whatsapp):
        # Lo que pasó con el flujo "Yape": un 131000 de Meta al reaccionar
        # al comprobante marcaba toda la ejecución como fallida.
        whatsapp.fail_with = ChannelError("Meta Graph API respondió 500: (#131000) Something went wrong", status_code=500)
        action = {"type": AutomationActionType.REACT_TO_LAST_CUSTOMER_MESSAGE, "emoji": "✅"}

        result = await execute_action(action, make_chat(), make_execution(), make_rule(), deps)

        assert result["status"] == AutomationExecutionStatus.SKIPPED
        assert "131000" in result["detail"]
        assert whatsapp.reactions == []

    async def test_a_definitive_rejection_still_fails_the_step(self, deps, whatsapp):
        whatsapp.fail_with = ChannelError("Meta Graph API respondió 400: Invalid parameter", status_code=400)
        action = {"type": AutomationActionType.REACT_TO_LAST_CUSTOMER_MESSAGE, "emoji": "✅"}

        with pytest.raises(ChannelError):
            await execute_action(action, make_chat(), make_execution(), make_rule(), deps)


class TestSendAudio:
    async def test_sends_audio_from_media_library(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_AUDIO, "media_asset_id": 9}
        result = await execute_action(
            action, make_chat(), make_execution(), make_rule(),
            deps_with_media_asset(deps, media_asset()),
        )
        chat_id, items = outbox.enqueued[0]
        assert chat_id == "4316bc30-f78c-57a2-8f98-bff9087678d6"
        assert [item["message"] for item in items] == [{"type": "audio", "audio": {"voice": True}}]
        assert items[0]["media"]["media_url"] == "/media/audio.ogg"
        assert result["message_ids"] == [1]

    async def test_rejects_when_asset_is_not_audio(self, deps):
        action = {"type": AutomationActionType.SEND_AUDIO, "media_asset_id": 9}
        not_audio = deps_with_media_asset(deps, media_asset(content_type="image/png"))
        with pytest.raises(ValueError, match="ya no es un audio"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), not_audio)

    async def test_refuses_to_send_when_window_is_closed(self, deps):
        async def closed_window(chat_id):
            return {"is_open": False, "seconds_remaining": 0}

        action = {"type": AutomationActionType.SEND_AUDIO, "media_asset_id": 9}
        closed = dataclasses.replace(deps_with_media_asset(deps, media_asset()), get_customer_service_window=closed_window)
        with pytest.raises(ValueError, match="ventana de 24 horas"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), closed)

    async def test_fails_when_asset_no_longer_exists(self, deps):
        action = {"type": AutomationActionType.SEND_AUDIO, "media_asset_id": 9}
        gone = deps_with_media_asset(deps, None)
        with pytest.raises(ValueError, match="ya no existe"):
            await execute_action(action, make_chat(), make_execution(), make_rule(), gone)


class TestSendAttachment:
    async def test_sends_image_attachment_without_text(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_ATTACHMENT, "media_asset_id": 9}
        asset = media_asset(content_type="image/jpeg", filename="foto.jpg")
        await execute_action(action, make_chat(), make_execution(), make_rule(), deps_with_media_asset(deps, asset))
        _, items = outbox.enqueued[0]
        assert items[0]["content"] is None
        assert items[0]["message"] == {"type": "image", "image": {}}
        assert items[0]["media"]["filename"] == "foto.jpg"

    async def test_sends_document_with_filename_in_payload(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_ATTACHMENT, "media_asset_id": 9}
        asset = media_asset(content_type="application/pdf", filename="guia.pdf")
        await execute_action(action, make_chat(), make_execution(), make_rule(), deps_with_media_asset(deps, asset))
        _, items = outbox.enqueued[0]
        assert items[0]["message"] == {"type": "document", "document": {"filename": "guia.pdf"}}


class TestSendMedia:
    async def test_sends_video_with_rendered_native_caption(self, deps, outbox):
        action = {
            "type": AutomationActionType.SEND_MEDIA,
            "media_asset_id": 9,
            "caption": "Hola {{nombre}}, mira este video",
        }
        asset = media_asset(
            media_url="/media/demo.mp4",
            content_type="video/mp4",
            filename="demo.mp4",
        )

        result = await execute_action(
            action, make_chat(name="Ana"), make_execution(), make_rule(),
            deps_with_media_asset(deps, asset),
        )

        _, items = outbox.enqueued[0]
        assert [(item["content"], item["media_url"], item["message"]) for item in items] == [(
            "Hola Ana, mira este video",
            "/media/demo.mp4",
            {"type": "video", "video": {"caption": "Hola Ana, mira este video"}},
        )]
        assert result["message_ids"] == [1]

    async def test_sends_audio_then_companion_text(self, deps, outbox):
        action = {
            "type": AutomationActionType.SEND_MEDIA,
            "media_asset_id": 9,
            "caption": "Escucha esta indicación",
        }

        result = await execute_action(
            action, make_chat(), make_execution(), make_rule(),
            deps_with_media_asset(deps, media_asset()),
        )

        _, items = outbox.enqueued[0]
        assert [item["message"] for item in items] == [
            {"type": "audio", "audio": {"voice": True}},
            {"type": "text", "text": {"body": "Escucha esta indicación"}},
        ]
        assert result["message_ids"] == [1, 2]

    async def test_allows_media_without_caption(self, deps, outbox):
        action = {
            "type": AutomationActionType.SEND_MEDIA,
            "media_asset_id": 9,
            "caption": "",
        }
        asset = media_asset(content_type="image/jpeg", filename="foto.jpg")

        await execute_action(
            action, make_chat(), make_execution(), make_rule(),
            deps_with_media_asset(deps, asset),
        )

        _, items = outbox.enqueued[0]
        assert items[0]["content"] is None
        assert items[0]["message"] == {"type": "image", "image": {}}


class TestDispatch:
    async def test_unknown_action_type_is_rejected(self, deps):
        with pytest.raises(ValueError, match="no soportada"):
            await execute_action({"type": "inventada"}, make_chat(), make_execution(), make_rule(), deps)

    async def test_result_always_carries_the_action_type(self, deps):
        action = {"type": AutomationActionType.ADD_TAG, "tag_id": 1}
        result = await execute_action(action, make_chat(), make_execution(), make_rule(), deps)
        assert result["type"] == AutomationActionType.ADD_TAG


class TestResumeDoesNotRepeatEnqueuedActions:
    async def test_a_resumed_flow_only_sends_what_was_left(self, deps, outbox):
        """Un reintento tras un crash no debe reenviar un WhatsApp que ya se
        encoló: el flujo guarda en qué bloque quedó apenas termina cada paso,
        y retoma desde ahí. No depende del wa_message_id real, que con el
        outbox ni siquiera se conoce en este punto (el mensaje queda
        "pending" hasta que el worker lo procesa)."""
        execution = make_execution(
            flow_state={
                "definition": two_message_flow(), "flow_version": 0,
                "current_node_id": "m2", "path": ["t", "m1"],
            },
            action_results=[{
                "position": 1, "node_id": "m1", "type": AutomationActionType.SEND_MESSAGE,
                "status": AutomationExecutionStatus.COMPLETED, "message_ids": [1],
            }],
        )

        await run_visual_execution(execution, make_rule(flow_version=0), make_chat(), deps)

        assert [items[0]["content"] for _, items in outbox.enqueued] == ["Segundo"]


class TestOutboxDedupe:
    async def test_engine_steps_tag_each_enqueued_message_with_a_stable_key(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_MESSAGE, "text": "Hola"}

        await execute_action(action, make_chat(), make_execution(id=77), make_rule(), deps, position=3)

        _, items = outbox.enqueued[0]
        assert [item["dedupe_key"] for item in items] == ["automation:77:3:0:0"]

    async def test_resuming_the_same_step_reuses_the_same_keys(self, deps, outbox):
        action = {"type": AutomationActionType.SEND_MESSAGE, "text": "Hola"}

        for _ in range(2):
            await execute_action(action, make_chat(), make_execution(id=77), make_rule(), deps, position=3)

        assert outbox.enqueued[0][1][0]["dedupe_key"] == outbox.enqueued[1][1][0]["dedupe_key"]
