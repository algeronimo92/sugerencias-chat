"""Copias de lo que envía otra aplicación conectada al mismo número.

Con el número compartido (Conversation Routing de Meta), lo que manda el otro
proveedor llega como ``standby.message_echoes[]``: el cuerpo exacto de su
``POST /messages`` más el id y la definición de la plantilla. Los ejemplos
siguen la referencia del webhook ``standby`` de Meta.
"""

from app.integrations.meta import standby
from app.integrations.meta_webhook import processor

TEXT_ECHO = {
    "id": "wamid.STANDBY_TEXT",
    "timestamp": "1790000200",
    "message": {
        "messaging_product": "whatsapp",
        "to": "+51 987 654 321",
        "recipient_type": "individual",
        "type": "text",
        "text": {"body": "Hola, tu pedido ya salió.", "preview_url": True},
    },
}
TEMPLATE_ECHO = {
    "id": "wamid.STANDBY_TEMPLATE",
    "timestamp": "1790000300",
    "message": {
        "messaging_product": "whatsapp",
        "to": "51987654321",
        "recipient_type": "individual",
        "type": "template",
        "template": {
            "name": "promo_verano",
            "language": {"code": "es"},
            "components": [
                {"type": "header", "parameters": [{"type": "image", "image": {"id": "123"}}]},
                {"type": "body", "parameters": [{"type": "text", "text": "Ana"}, {"type": "text", "text": "20%"}]},
            ],
        },
    },
    "template": {
        "name": "promo_verano",
        "language": "es",
        "category": "MARKETING",
        "status": "APPROVED",
        "components": [
            {"type": "HEADER", "format": "IMAGE"},
            {"type": "BODY", "text": "Hola {{1}}, tienes {{2}} de descuento."},
            {"type": "FOOTER", "text": "Responde STOP para no recibir más"},
            {"type": "BUTTONS", "buttons": [{"type": "URL", "text": "Ver", "url": "https://example.com/{{1}}"}]},
        ],
    },
}


def test_an_echo_becomes_a_thread_message_with_its_id_and_time():
    message = standby.echo_message(TEXT_ECHO)

    assert message == {**TEXT_ECHO["message"], "id": "wamid.STANDBY_TEXT", "timestamp": "1790000200"}


def test_an_echo_without_id_or_body_is_not_a_message():
    assert standby.echo_message({"timestamp": "1", "message": {"type": "text"}}) is None
    assert standby.echo_message({"id": "wamid.X"}) is None


def test_the_recipient_is_matched_however_the_other_app_wrote_the_phone():
    """La otra aplicación manda el teléfono como quiera (``+51 987…``); con
    eso tal cual el eco abriría un contacto duplicado."""
    identity = processor._standby_echo_identity("109876543210987", standby.echo_message(TEXT_ECHO))

    assert identity.wa_id == "51987654321"
    assert identity.user_id is None


def test_a_template_from_the_other_app_reads_as_the_customer_saw_it():
    content, payload = standby.template_projection(TEMPLATE_ECHO)

    assert content == "Hola Ana, tienes 20% de descuento."
    assert payload == {"template": {
        "header_text": None,
        "header_image_url": None,
        "footer": "Responde STOP para no recibir más",
        "buttons": [{"type": "url", "text": "Ver", "url": "https://example.com/{{1}}"}],
    }}


def test_named_variables_are_filled_by_name():
    echo = {
        "message": {"template": {"components": [{"type": "body", "parameters": [
            {"type": "text", "parameter_name": "cliente", "text": "Ana"},
        ]}]}},
        "template": {"components": [{"type": "BODY", "text": "Hola {{cliente}}, te esperamos {{dia}}."}]},
    }

    content, _payload = standby.template_projection(echo)

    # ``{{dia}}`` no vino: se deja a la vista en vez de inventar un valor.
    assert content == "Hola Ana, te esperamos {{dia}}."


def test_a_template_without_its_definition_has_no_text_to_show():
    assert standby.template_projection({"message": TEMPLATE_ECHO["message"]}) == (None, None)


def test_the_two_routing_webhooks_have_a_handler():
    """Sin handler caían en "campo sin tratamiento" y se descartaban: si el
    negocio conectaba otra aplicación, sus chats quedaban mudos sin aviso."""
    assert processor.FIELD_HANDLERS["standby"] is processor._standby_change
    assert processor.FIELD_HANDLERS["messaging_handovers"] is processor._handover_change
