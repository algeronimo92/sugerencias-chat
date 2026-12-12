"""Puertos del motor de automatizaciones.

La aplicación no sabe de SQL: guarda y lee ejecuciones, reglas y referencias
a través de estos contratos, que ``app.composition`` conecta con sus
implementaciones en ``infrastructure``. Los tests usan versiones en memoria
(``tests/automation_fakes.py``).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from app.modules.automations.domain.execution import Execution, Rule


class ExecutionAlreadyRunning(Exception):
    """El índice de flujos manuales en curso rechazó una segunda ejecución
    del mismo flujo sobre el mismo lead."""


class ExecutionStore(Protocol):
    """Las ejecuciones y el estado que el motor guarda mientras las recorre."""

    async def load(self, execution_id: int) -> tuple[Execution | None, Rule | None]: ...

    async def rule(self, rule_id: int) -> Rule | None: ...

    async def save(self, execution_id: int, **values) -> bool:
        """Escribe el estado de una ejecución salvo que ya esté ``cancelled``
        o ``skipped`` (alguien la canceló mientras corría). False en ese caso."""

    async def completed_since(self, rule_id: int, since: datetime) -> int: ...

    async def completed_for_lead_since(self, rule_id: int, lead_id: str, since: datetime) -> bool: ...

    async def started_for_lead_since(
        self, rule_id: int, lead_id: str, since: datetime, *, exclude_event_key: str,
    ) -> str | None:
        """El origen (``start_source``) de la ejecución más reciente de ese
        flujo sobre ese lead creada desde ``since`` que envió o va a enviar
        algo: ni fallida, ni cancelada, ni omitida. None si no hay."""

    async def flow_definition(self, rule_id: int, version: int) -> dict | None: ...

    async def schedule_child(
        self, *, rule: Rule, parent: Execution, event_key: str, payload: dict, now: datetime,
    ) -> int | None:
        """Agenda la ejecución de un flujo hijo, o devuelve la que ya existía
        con esa clave."""

    async def advance_round_robin(self, rule_id: int, node_id: str, now: datetime) -> int:
        """Suma un turno al bloque y devuelve el contador nuevo, en una sola
        sentencia para que dos ejecuciones no se lleven el mismo turno."""

    async def round_robin_counter(self, rule_id: int, node_id: str) -> int: ...

    async def claim_due(self, now: datetime, limit: int) -> list[int]:
        """Reclama lo vencido para correrlo y devuelve sus ids."""

    async def find_by_event_key(self, rule_id: int, event_key: str) -> int | None: ...

    async def view(self, execution_id: int) -> dict | None:
        """La ejecución tal como la muestra el historial."""

    async def requeue(self, execution_id: int, now: datetime, *, override_by_user_id: int | None) -> bool:
        """Vuelve a la cola una ejecución failed o skipped. Una cancelled no:
        la detuvo una persona y se relanza a propósito, no con un reintento."""

    async def resume_lead(self, lead_id: str, now: datetime) -> int:
        """Descongela lo que la regla anterior dejó pausado con el lead
        (pause_scope 'lead' o NULL); hoy nada nuevo se congela así."""

    async def track_messages(self, execution_id: int, message_ids: list[int], now: datetime) -> None:
        """Anota que la ejecución encoló esos mensajes, todavía sin enviar.
        Repetir un mensaje ya anotado no cambia nada."""

    async def messages_queued_for_lead_since(self, lead_id: str, since: datetime) -> int:
        """Cuántos mensajes le encolaron las automatizaciones a ese lead desde
        ``since``, hayan salido o no."""

    async def record_message_state(
        self, message_id: int, state: str, now: datetime, *, resent: bool = False,
    ) -> int | None:
        """Lo último que se supo de un mensaje. Solo avanza (ver
        ``domain.delivery.advance``) y actualiza el resumen de su ejecución.
        Devuelve el id de la ejecución, o None si el mensaje no es de ninguna.

        ``resent``: la cola volvió a mandar un mensaje que había fallado y
        WhatsApp lo aceptó. Es el único caso en que «fallido» deja de serlo."""

    async def manual_start_of_message(self, message_id: int) -> tuple[int, datetime] | None:
        """Quién lanzó a mano la ejecución que encoló ese mensaje y cuándo la
        lanzó. None si el mensaje no es de ninguna ejecución o si la disparó
        el sistema. Un flujo hijo hereda al vendedor de su padre."""

    async def queued_message_ids(self, after_id: int, limit: int) -> list[tuple[int, list[int]]]:
        """Para reconciliar: las siguientes ``limit`` ejecuciones después de
        ``after_id`` con los ids de mensaje que sus pasos dejaron anotados."""

    async def tracked_message_states(self, execution_ids: list[int]) -> dict[int, dict[int, str]]:
        """Lo que la proyección tiene anotado de cada ejecución."""

    async def replace_message_states(self, execution_id: int, states: dict[int, str], now: datetime) -> None:
        """Deja esos mensajes exactamente en ese estado (sin la regla de solo
        avanzar: la fuente manda) y recalcula el resumen."""

    async def dismiss(self, execution_id: int, now: datetime) -> bool:
        """Saca de «Por atender» una ejecución failed, paused o con mensajes
        sin entregar. No la cambia de estado. False si no es ninguna."""

    async def pause(self, execution_id: int, now: datetime) -> bool: ...

    async def resume(self, execution_id: int, now: datetime) -> bool: ...

    async def cancel(self, execution_id: int, now: datetime) -> bool: ...


class RuleStore(Protocol):
    """Las reglas y las versiones publicadas de los flujos visuales."""

    async def get(self, rule_id: int) -> dict | None: ...

    async def insert(self, values: dict, *, user_id: int, now: datetime) -> int: ...

    async def update(self, rule_id: int, values: dict) -> bool:
        """False si la regla no existe o está borrada."""

    async def lock_active_statuses(self, rule_id: int) -> list[str] | None:
        """Bloquea la regla y sus ejecuciones programadas o en curso para
        borrarla. None si la regla no existe."""

    async def retire(self, rule_id: int, now: datetime) -> int:
        """Borra la regla (sin destruir su historial) y omite lo que tenía
        pendiente. Devuelve cuántas ejecuciones canceló."""

    async def publish(self, rule_id: int, values: dict, *, version: int, now: datetime) -> None: ...

    async def count_active(self, *, exclude_rule_id: int | None = None) -> int:
        """Reglas encendidas y no borradas, para el tope del paquete."""

    async def flow_targets(self) -> dict[int, dict]:
        """Reglas no borradas por id, para validar las invocaciones."""

    async def rename_service(self, old_name: str, new_name: str, rename) -> None: ...

    async def rules_referencing_service(self, name: str, references) -> list[tuple[int, str]]:
        """Reglas no borradas que nombran al servicio: (id, nombre)."""


class SchedulingStore(Protocol):
    """Alta de ejecuciones a partir de los eventos del negocio."""

    async def schedule(
        self,
        trigger_type: str,
        lead_id: str,
        event_key: str,
        payload: dict | None = None,
        *,
        rule_id: int | None = None,
        started_by_user_id: int | None = None,
        start_source: str = "system",
    ) -> int:
        """Cuántas ejecuciones agendó. Levanta ``ExecutionAlreadyRunning``
        si es un flujo manual que ya está en curso para ese lead."""

    async def lead_created_activity(self, lead_id: str) -> int | None: ...

    async def is_first_message(self, lead_id: str) -> bool:
        """El chat tiene un solo mensaje y el alta del lead no quedó
        registrada: el primer mensaje es lo que lo creó."""

    async def cancel_customer_deadlines(self, lead_id: str, now: datetime) -> int: ...

    async def stop_for_team_reply(self, lead_id: str, now: datetime) -> int:
        """Corta lo que el sistema tenía pendiente con el lead en las
        automatizaciones marcadas «detener si alguien del equipo escribe».
        Devuelve cuántas cortó."""

    async def stop_for_unreachable_lead(self, lead_id: str, now: datetime) -> int:
        """Corta todo lo que el sistema tenía pendiente con un lead al que
        WhatsApp no deja escribirle. Devuelve cuántas cortó."""

    async def schedule_customer_deadlines(self, message: dict, *, rule_id: int | None = None) -> int: ...

    async def recent_seller_silences(self, rule_id: int) -> list[dict]:
        """Chats recientes cuyo último mensaje es del vendedor, para crear
        una sola vez los vencimientos al activar una regla."""


class ReferenceChecker(Protocol):
    """Lo que solo la base sabe de lo que una regla menciona."""

    async def inactive_users(self, ids: set[int]) -> set[int]: ...

    async def inactive_tags(self, ids: set[int]) -> set[int]: ...

    async def unusable_templates(self, ids: set[int]) -> set[int]:
        """Las que no son plantillas internas activas sin botones ni listas."""

    async def template_quick_replies(self, ids: set[int]) -> dict[int, list[str]]:
        """El texto de los botones de respuesta rápida de cada plantilla de
        Meta, en orden. Las que no existen o no tienen ninguno no aparecen."""

    async def missing_media_assets(self, ids: set[int]) -> set[int]: ...

    async def stage_problem(self, keys: set[str], *, active_only: bool) -> str | None:
        """El motivo por el que alguna etapa no sirve, o None."""


@dataclass(frozen=True)
class AutomationPorts:
    executions: ExecutionStore
    rules: RuleStore
    scheduling: SchedulingStore
    references: ReferenceChecker


_ports: AutomationPorts | None = None


def provide_automation_ports(ports: AutomationPorts) -> None:
    global _ports
    _ports = ports


def automation_ports() -> AutomationPorts:
    if _ports is None:
        raise RuntimeError("Los puertos de automatizaciones no están configurados (app.composition)")
    return _ports
