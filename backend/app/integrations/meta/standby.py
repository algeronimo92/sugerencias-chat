"""Copias de lo que envía otra aplicación conectada al mismo número.

Cuando el negocio conecta su número a un segundo proveedor, Meta le manda al
CRM una copia de lo que ese proveedor envía (``standby.message_echoes[]``).
No llega con la forma de un mensaje recibido: trae el cuerpo exacto que la
otra aplicación le pasó a ``POST /messages`` y, aparte, el id, la hora y la
definición de la plantilla. Estas funciones lo llevan a la forma con la que el
CRM ya guarda lo que envía él, para que el hilo lo pinte sin un renderer nuevo.
"""

from __future__ import annotations

import re
from typing import Any

_VARIABLE = re.compile(r"\{\{\s*([^{}\s]+)\s*\}\}")


def _object(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _text(value: Any) -> str | None:
    return value.strip() or None if isinstance(value, str) else None


def digits(value: Any) -> str | None:
    """Un teléfono como lo escribió otra aplicación (``+51 999…``) llevado a
    la forma del ``wa_id`` de Meta: solo dígitos."""
    if not isinstance(value, str):
        return None
    return "".join(char for char in value if char.isdigit()) or None


def echo_message(echo: dict) -> dict | None:
    """El eco como mensaje del hilo, o ``None`` si no trae id o cuerpo."""
    body = echo.get("message")
    if not isinstance(body, dict) or not _text(echo.get("id")):
        return None
    return {**body, "id": echo["id"], "timestamp": echo.get("timestamp")}


def _component(components: Any, kind: str) -> dict:
    for component in components if isinstance(components, list) else []:
        if isinstance(component, dict) and str(component.get("type") or "").lower() == kind:
            return component
    return {}


def _render(text: str, parameters: list) -> str:
    """Reemplaza ``{{1}}`` por posición y ``{{nombre}}`` por ``parameter_name``.
    Una variable sin valor se deja como está: es lo que se sabe."""
    values = [parameter for parameter in parameters if isinstance(parameter, dict)]
    named = {
        parameter["parameter_name"]: parameter.get("text")
        for parameter in values
        if isinstance(parameter.get("parameter_name"), str)
    }

    def replace(match: re.Match) -> str:
        key = match.group(1)
        value = named.get(key)
        if value is None and key.isdigit() and 0 < int(key) <= len(values):
            value = values[int(key) - 1].get("text")
        return value if isinstance(value, str) else match.group(0)

    return _VARIABLE.sub(replace, text)


def template_projection(echo: dict) -> tuple[str | None, dict | None]:
    """``(texto, payload)`` de una plantilla que envió otra aplicación.

    ``echo.template`` es la definición (el texto con sus variables) y
    ``echo.message.template`` los valores con los que salió. Sin la definición
    no hay texto que mostrar: el hilo cae al nombre de la plantilla.
    """
    definition = _object(echo.get("template"))
    sent = _object(_object(echo.get("message")).get("template"))
    body = _text(_component(definition.get("components"), "body").get("text"))
    if body is None:
        return None, None
    parameters = _component(sent.get("components"), "body").get("parameters")
    content = _render(body, parameters if isinstance(parameters, list) else [])
    header = _component(definition.get("components"), "header")
    buttons = _component(definition.get("components"), "buttons").get("buttons")
    display = {
        "header_text": _text(header.get("text")) if str(header.get("format") or "").lower() == "text" else None,
        "header_image_url": None,
        "footer": _text(_component(definition.get("components"), "footer").get("text")),
        "buttons": [
            {
                "type": str(button.get("type") or "").lower(),
                "text": button.get("text") or "",
                **({"url": button["url"]} if isinstance(button.get("url"), str) else {}),
            }
            for button in (buttons if isinstance(buttons, list) else [])
            if isinstance(button, dict)
        ],
    }
    return content, {"template": display}
