"""Los recordatorios de cita: cuándo le toca a cada uno y a quién.

Se leen del calendario y no de la tabla de citas: la cita que se movió o se
borró en Google Calendar es la que vale. Un evento creado desde el CRM trae
el id de su cita; uno cargado a mano solo sirve si su texto trae un teléfono.

Cada recordatorio sale una sola vez por evento, anticipación y hora de inicio:
si la cita se mueve, los recordatorios de la hora nueva salen de nuevo.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta

from app.modules.appointments.domain.notice import InvalidNotice

MIN_OFFSET_MINUTES = 15
MAX_OFFSET_MINUTES = 7 * 24 * 60
MAX_REMINDERS = 5
# Lo que pidió el negocio al crear la función: un día, cinco horas y una hora
# antes. Arrancan apagados hasta que cada uno tenga su plantilla.
DEFAULT_OFFSETS = (24 * 60, 5 * 60, 60)

# Cuánto después de su hora todavía sirve un recordatorio. Cubre un worker
# reiniciado o Google lento, pero no manda "falta un día" a una cita que se
# movió a dentro de tres horas: pasado ese margen el recordatorio se saltea.
_MIN_GRACE = timedelta(minutes=10)
_MAX_GRACE = timedelta(hours=6)

# Una reserva ``pending`` más vieja que esto es de una pasada que se cortó
# (un deploy, un reinicio) entre reservar y anotar el resultado. Sin barrerla
# bloqueaba el recordatorio para siempre y el historial decía "pendiente".
STALE_CLAIM = timedelta(minutes=15)
STALE_REASON = "La pasada se cortó antes de anotar el resultado: no se sabe si salió"


@dataclass(frozen=True)
class Reminder:
    offset_minutes: int
    enabled: bool = False
    template_id: int | None = None
    parameters: tuple[str, ...] = field(default_factory=tuple)

    @property
    def offset(self) -> timedelta:
        return timedelta(minutes=self.offset_minutes)

    @property
    def grace(self) -> timedelta:
        return min(max(self.offset / 4, _MIN_GRACE), _MAX_GRACE)


def default_reminders() -> tuple[Reminder, ...]:
    return tuple(Reminder(offset_minutes=offset) for offset in DEFAULT_OFFSETS)


def parse_reminders(raw: str) -> tuple[Reminder, ...]:
    """Lo guardado en los ajustes. Vacío o ilegible: los de por defecto,
    apagados. Mejor no recordar que recordar mal."""
    try:
        items = json.loads(raw) if raw.strip() else None
    except ValueError:
        items = None
    if not isinstance(items, list):
        return default_reminders()
    reminders = []
    for item in items:
        if not isinstance(item, dict):
            continue
        try:
            offset = int(item.get("offset_minutes"))
        except (TypeError, ValueError):
            continue
        template_id = item.get("template_id")
        parameters = item.get("parameters") or []
        if not isinstance(parameters, list) or not all(isinstance(value, str) for value in parameters):
            parameters = []
        reminders.append(Reminder(
            offset_minutes=offset,
            enabled=item.get("enabled") is True,
            template_id=template_id if isinstance(template_id, int) and not isinstance(template_id, bool) else None,
            parameters=tuple(parameters),
        ))
    return tuple(reminders)


def dump_reminders(reminders: tuple[Reminder, ...]) -> str:
    return json.dumps([
        {
            "offset_minutes": item.offset_minutes, "enabled": item.enabled,
            "template_id": item.template_id, "parameters": list(item.parameters),
        }
        for item in reminders
    ])


def validate_offsets(reminders: list[Reminder]) -> None:
    """Levanta ``InvalidNotice`` si la lista no se puede guardar."""
    if len(reminders) > MAX_REMINDERS:
        raise InvalidNotice(f"Se pueden configurar hasta {MAX_REMINDERS} recordatorios")
    seen: set[int] = set()
    for item in reminders:
        if not MIN_OFFSET_MINUTES <= item.offset_minutes <= MAX_OFFSET_MINUTES:
            raise InvalidNotice("Cada recordatorio sale entre 15 minutos y 7 días antes de la cita")
        if item.offset_minutes in seen:
            raise InvalidNotice(f"Hay dos recordatorios {describe_offset(item.offset_minutes)} antes")
        seen.add(item.offset_minutes)


def describe_offset(minutes: int) -> str:
    """``1 día``, ``5 horas``, ``1 hora y 30 minutos``: como lo lee el equipo."""
    days, rest = divmod(minutes, 24 * 60)
    hours, mins = divmod(rest, 60)
    parts = []
    if days:
        parts.append(f"{days} día" + ("s" if days != 1 else ""))
    if hours:
        parts.append(f"{hours} hora" + ("s" if hours != 1 else ""))
    if mins:
        parts.append(f"{mins} minuto" + ("s" if mins != 1 else ""))
    if not parts:
        return "0 minutos"
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " y " + parts[-1]


@dataclass(frozen=True)
class CalendarEvent:
    """Un evento de Google Calendar con hora (los de día completo no son
    citas). ``starts_at`` y ``ends_at`` vienen en la zona del negocio."""

    id: str
    starts_at: datetime
    ends_at: datetime
    summary: str = ""
    description: str = ""
    location: str = ""
    created_at: datetime | None = None
    appointment_id: int | None = None

    @property
    def duration_minutes(self) -> int:
        return max(int((self.ends_at - self.starts_at).total_seconds() // 60), 0)


def due_reminders(reminders: tuple[Reminder, ...], event: CalendarEvent, now: datetime) -> list[Reminder]:
    """Los recordatorios que tocan ahora para este evento. Uno toca desde su
    hora hasta que pasa su margen (o empieza la cita), y solo si el evento ya
    existía a esa hora: la cita agendada para dentro de veinte horas no
    recibe el "falta un día" justo después de su aviso de confirmación."""
    due = []
    for reminder in reminders:
        if not reminder.enabled or reminder.template_id is None:
            continue
        at = event.starts_at - reminder.offset
        if not at <= now < min(at + reminder.grace, event.starts_at):
            continue
        if event.created_at is not None and event.created_at > at:
            continue
        due.append(reminder)
    return due


# Un teléfono escrito a mano: "+51 987 654 321", "987-654-321", "(01) 234 5678".
_PHONE = re.compile(r"\+?\d[\d\s().-]{6,18}\d")
# La línea que lo nombra gana sobre cualquier otro número del texto (un DNI,
# un monto): así lo escribe la plantilla del evento del CRM.
_PHONE_LABEL = re.compile(r"(tel[eé]fono|tel\.?|cel(ular)?\.?|whats\s?app|wsp|n[uú]mero|m[oó]vil)\s*:?", re.IGNORECASE)


def extract_phone(*texts: str) -> str | None:
    """El teléfono del evento cargado a mano, tal como se escribió: primero
    el de una línea rotulada (``Teléfono: …``), si no el primer número con
    largo de teléfono. ``None`` si no hay ninguno."""
    candidates: list[str] = []
    for text in texts:
        for line in (text or "").splitlines():
            label = _PHONE_LABEL.search(line)
            if label:
                found = _PHONE.search(line, label.end())
                if found:
                    return found.group(0).strip()
            candidates.extend(match.group(0).strip() for match in _PHONE.finditer(line))
    phones = [value for value in candidates if 8 <= len(re.sub(r"\D", "", value)) <= 15]
    return phones[0] if phones else None


# Fechas sueltas que el equipo escribe en el título: "30/10", "30/10/2026",
# "30-10-2026". "2-3 zonas" no es una fecha y se queda.
_DATE = re.compile(r"(?<![\w/])\d{1,2}/\d{1,2}(?:/\d{2,4})?(?![\w/])|(?<![\w-])\d{1,2}-\d{1,2}-\d{2,4}(?![\w-])")
_LABELLED_PHONE = re.compile(rf"(?:{_PHONE_LABEL.pattern})?\s*(?P<phone>{_PHONE.pattern})", re.IGNORECASE)
# El guion que separa partes del título; el pegado de "Anti-age" o
# "30-10-2026" no lo es. Uno espaciado de un solo lado ("Rosa -Botox") sí.
_DASH = re.compile(r"\s+[-–—]+\s*|\s*[-–—]+\s+")
# Formato antiguo: tratamiento - DNI de ocho dígitos - paciente - vendedor.
_LEGACY_DNI = re.compile(r"[-–—]\s*[0-9]{8}\s*[-–—]")
# Otros separadores dentro de una parte.
_SEPARATOR = re.compile(r"\s+[|·•/]+\s+|[|·•]")
_EDGES = " -–—|·•,;:/"
# Quién atiende, entre paréntesis y en mayúsculas: "(DIEGO)", "(DRA. ANA)".
# "(2 zonas)" o "(retoque)" dicen algo del servicio y se quedan.
_STAFF_TAG = re.compile(r"\(\s*[^\W\d_a-z]{2,}\.?(?:\s+[^\W\d_a-z]{2,}\.?){0,2}\s*\)")
# Lo que une dos tratamientos ("CONTROL HIFU 30/10 Y BOTOX"): al quitar la
# fecha o el nombre de un extremo no puede quedar colgando "HIFU Y".
_LOOSE_JOINER = re.compile(r"^(?:(?:y|e|\+|&|,)(?:\s+|$))+|(?:(?:^|\s+)(?:y|e|\+|&|,))+$", re.IGNORECASE)
DEFAULT_SERVICE = "Cita"


def _fold(text: str) -> str:
    """Minúsculas y sin tildes, letra por letra: cada posición sigue siendo
    la misma que en el original, así lo que se encuentra se corta allá."""
    return "".join(
        (unicodedata.normalize("NFD", char)[0] if char.isalpha() else char).lower() for char in text
    )


def _tidy(piece: str) -> str:
    piece = re.sub(r"\s+,", ",", " ".join(piece.split())).strip(_EDGES)
    return _LOOSE_JOINER.sub("", piece).strip(_EDGES)


# Un precio entre paréntesis: "(x 390 soles)", "(S/ 300)", "($ 150)", "(390)".
# Un número suelto necesita dos cifras y nada pegado, para que "(2 zonas)",
# "(3 sesiones)" o "(12D)" se queden: dicen algo del servicio.
# No es el _PRICE de calendar_change.py, que borra cualquier paréntesis con
# un dígito.
_PRICE = re.compile(
    r"\(\s*(?:precio\s*:?\s*)?(?:"
    r"(?:x\s*)?(?:s/\.?|us\$|\$|€|usd)\s*\d[\d.,]*(?:\s*(?:soles|usd|d[oó]lares|c/u))*"
    r"|(?:x\s*)?\d[\d.,]*\s*(?:soles|sol|usd|d[oó]lares|c/u)(?:\s*c/u)?"
    r"|x\s*\d[\d.,]*"
    r"|\d{2,}(?:[.,]\d+)?"
    r")\s*\)",
    re.IGNORECASE,
)
# Palabras que delatan un tratamiento aunque no esté en el catálogo. Se
# buscan al inicio de palabra sobre el texto en ``_fold``: "hifu" cubre
# "Hifu12D".
_CLINICAL = re.compile(
    r"(?<![a-z])(?:control|retoque|sesion|evaluacion|valoracion|consulta|limpieza|peel|facial|corporal"
    r"|zona|full\s*face|anti[\s-]?age|botox|hifu|toxina|relleno|depilacion|laser|tratamiento|procedimiento)"
    r"|\d+\s*d(?![a-z])|\d+\s*(?:ml|mg|ui|cc)(?![a-z])|[+&]"
)
# Etiquetas de estado que el equipo antepone al título: no son nombre ni
# servicio.
_ADMIN = re.compile(
    r"(?:urgente|reagendad[oa]|reprogramad[oa]|confirmad[oa]|pendiente|pagad[oa]|sin\s+costo|cita"
    r"|nuev[oa]|cancelad[oa])(?:\s+(?:urgente|reagendad[oa]|reprogramad[oa]|confirmad[oa]|pendiente"
    r"|pagad[oa]|sin\s+costo|cita|nuev[oa]|cancelad[oa]))*"
)
_PERSON = re.compile(r"[a-z]+\.?(?:\s+[a-z]+\.?){0,4}")
# Conectores que aparecen en los nombres del catálogo y no dicen nada.
_STOPWORDS = frozenset({"de", "del", "la", "las", "los", "el", "con", "para", "por", "sin", "una", "uno", "y"})
_CATALOG_DASH = r"(?:\s*[-–—]+\s*|\s+)"


@dataclass(frozen=True)
class ParsedSummary:
    """Lo que se lee del título de un evento cargado a mano. ``patient_name``
    vacío quiere decir que el título no nombra a nadie."""

    patient_name: str
    service: str


@dataclass(frozen=True)
class _Block:
    start: int
    end: int
    text: str
    after_dash: bool
    catalog: bool = False
    service: bool = False
    person: bool = False


def _blank(text: str, start: int, end: int) -> str:
    """Borra un tramo sin mover el resto: las posiciones de lo ya encontrado
    siguen valiendo."""
    return text[:start] + " " * (end - start) + text[end:]


def _blank_all(text: str, pattern: re.Pattern[str], keep=lambda match: False) -> tuple[str, list[tuple[int, int]]]:
    removed: list[tuple[int, int]] = []
    for match in reversed(list(pattern.finditer(text))):
        if not keep(match):
            text = _blank(text, match.start(), match.end())
            removed.append((match.start(), match.end()))
    return text, removed


def _catalog_pattern(service: str) -> re.Pattern[str] | None:
    """El nombre de un servicio como patrón: sin tildes ni mayúsculas, con su
    guion interno escrito con o sin espacios ("HIFU 12D-Abdomen") y con
    "Hifu12D" igual a "HIFU 12D"."""
    segments = [segment.split() for segment in re.split(r"\s*[-–—]+\s*", _fold(" ".join(service.split()))) if segment.strip()]
    if not segments:
        return None

    def words(segment: list[str]) -> str:
        out = re.escape(segment[0])
        for previous, word in zip(segment, segment[1:]):
            glue = r"\s*" if previous[-1].isdigit() != word[0].isdigit() else r"\s+"
            out += glue + re.escape(word)
        return out

    return re.compile(r"(?<!\w)" + _CATALOG_DASH.join(words(segment) for segment in segments) + r"(?!\w)")


def _catalog_spans(folded: str, services: Iterable[str]) -> list[tuple[int, int]]:
    """Dónde aparece cada servicio del catálogo; el más largo gana, así
    "HIFU 12D - Rostro + Papada" no se parte en "HIFU 12D"."""
    spans: list[tuple[int, int]] = []
    for service in sorted({" ".join(s.split()) for s in services if s and s.strip()}, key=len, reverse=True):
        pattern = _catalog_pattern(service)
        if pattern is None:
            continue
        for match in pattern.finditer(folded):
            if not any(match.start() < end and start < match.end() for start, end in spans):
                spans.append((match.start(), match.end()))
    return sorted(spans)


def _catalog_words(services: Iterable[str]) -> frozenset[str]:
    """Las palabras de los nombres del catálogo ("abdomen", "papada",
    "jeringas"): una variante que no está cargada ("HIFU 12D - Cuello") no
    se lee como el nombre de una persona."""
    return frozenset(
        word for service in services for word in re.findall(r"[a-z]+", _fold(service or ""))
        if len(word) >= 3 and word not in _STOPWORDS
    )


def _overlaps(start: int, end: int, spans: Iterable[tuple[int, int]]) -> bool:
    return any(start < span_end and span_start < end for span_start, span_end in spans)


def _cuts(text: str, protected: list[tuple[int, int]]) -> list[tuple[int, int, bool]]:
    """Los separadores del título que no caen dentro de un servicio del
    catálogo: ``(inicio, fin, es_guion)``."""
    found = [(m.start(), m.end(), True) for m in _DASH.finditer(text)]
    found += [(m.start(), m.end(), False) for m in _SEPARATOR.finditer(text)]
    cuts: list[tuple[int, int, bool]] = []
    for start, end, dash in sorted(found):
        if _overlaps(start, end, protected) or (cuts and start < cuts[-1][1]):
            continue
        cuts.append((start, end, dash))
    return cuts


def parse_manual_summary(
    summary: str, *names: str, services: Iterable[str] = (), seller_names: Iterable[str] = (),
) -> ParsedSummary:
    """La paciente y el servicio de un evento cargado a mano, sacados de su
    título.

    El equipo escribía títulos como "CONTROL Hifu12D 30/10 - Lucía Ramos
    Vega" y el recordatorio decía "tu procedimiento CONTROL Hifu12D 30/10 -
    Lucía Ramos Vega para mañana" (2026-11-28). Después llegó "HIFU 12D (x 390
    soles) - Marta Quispe Ríos" en el chat de "Lili": el lead no es
    siempre la paciente (2026-12-02).

    ``names`` son los nombres del lead: se quitan donde aparezcan.
    ``seller_names`` reconoce al vendedor en el último bloque de los títulos
    que incluyen un paciente y un tratamiento.
    ``services`` es el catálogo del negocio: un servicio que aparece se toma
    entero aunque lleve guion ("HIFU 12D - Abdomen"), y antes de partir el
    título. El resto se parte por guiones y separadores y cada parte se lee
    como servicio (catálogo, palabras clínicas o un precio al lado), persona
    o etiqueta de estado. Sin servicio reconocible vale el acuerdo con la
    clínica: el tratamiento va al final. Sin nada que quede,
    ``DEFAULT_SERVICE``: una variable vacía no sale en una plantilla de
    Meta."""
    services = tuple(services)
    text = " ".join((summary or "").split())
    legacy_dni = _LEGACY_DNI.search(text)
    # Las fechas antes que los teléfonos: "987654321 01-12-2026" se leería
    # como un solo número demasiado largo y no se quitaría ninguno.
    text, _ = _blank_all(text, _DATE)
    text, _ = _blank_all(
        text, _LABELLED_PHONE, keep=lambda m: not 8 <= len(re.sub(r"\D", "", m.group("phone"))) <= 15,
    )
    text, _ = _blank_all(text, _STAFF_TAG)
    text, prices = _blank_all(text, _PRICE)
    text, _ = _blank_all(text, re.compile(r"\(\s*\)|\[\s*\]"))

    folded = _fold(text)
    protected = _catalog_spans(folded, services)
    vocabulary = _catalog_words(services)

    # El vendedor se reconoce antes de quitar el nombre del lead: en una
    # cita antigua el contacto de WhatsApp puede figurar con ese mismo nombre.
    if seller_names:
        blocks = _summary_blocks(text, protected, prices, vocabulary)
        seller = _trailing_seller(blocks, seller_names)
        if seller is not None:
            if legacy_dni and legacy_dni.end() <= seller.start:
                service = _tidy(text[:legacy_dni.start()])
                patient = _tidy(text[legacy_dni.end():seller.start])
                if service and _PERSON.fullmatch(_fold(patient)):
                    return ParsedSummary(patient, service)
            if any(block.person for block in blocks[:-1]):
                text = _blank(text, seller.start, seller.end)
                folded = _blank(folded, seller.start, seller.end)

    # El nombre del lead se quita fuera de los servicios: un lead "Amber" no
    # le borra la palabra a "Amber Glow".
    matched_name = ""
    for name in sorted({" ".join((name or "").split()) for name in names}, key=len, reverse=True):
        words = name.split()
        if not words:
            continue
        pattern = re.compile(r"(?<!\w)" + r"\s+".join(re.escape(_fold(word)) for word in words) + r"(?!\w)")
        for match in reversed(list(pattern.finditer(folded))):
            if _overlaps(match.start(), match.end(), protected):
                continue
            text = _blank(text, match.start(), match.end())
            folded = _blank(folded, match.start(), match.end())
            matched_name = matched_name or name

    return _resolve(_summary_blocks(text, protected, prices, vocabulary), matched_name)


def _trailing_seller(blocks: list[_Block], seller_names: Iterable[str]) -> _Block | None:
    # Con solo dos bloques, el nombre puede ser del paciente aunque coincida
    # con el de alguien del equipo. Tampoco se descarta un servicio del catálogo.
    if len(blocks) < 3:
        return None
    last = blocks[-1]
    if not last.after_dash or last.catalog:
        return None
    candidate = _fold(last.text)
    for name in seller_names:
        words = _fold(name).split()
        if words and candidate in (words[0], " ".join(words)):
            return last
    return None


def _summary_blocks(
    text: str, protected: list[tuple[int, int]], prices: list[tuple[int, int]], vocabulary: frozenset[str],
) -> list[_Block]:
    blocks: list[_Block] = []
    previous_end, after_dash = 0, False
    for start, end, dash in [*_cuts(text, protected), (len(text), len(text), False)]:
        piece = _tidy(text[previous_end:start])
        if piece and not _ADMIN.fullmatch(" ".join(_fold(piece).split())):
            blocks.append(_classify(piece, previous_end, start, after_dash, protected, prices, vocabulary))
        previous_end, after_dash = end, dash
    return blocks


def _classify(
    piece: str, start: int, end: int, after_dash: bool,
    protected: list[tuple[int, int]], prices: list[tuple[int, int]], vocabulary: frozenset[str],
) -> _Block:
    folded = " ".join(_fold(piece).split())
    catalog = _overlaps(start, end, protected)
    service = (
        catalog or _overlaps(start, end, prices) or bool(_CLINICAL.search(folded))
        or any(word in vocabulary for word in re.findall(r"[a-z]+", folded))
    )
    person = not service and len(re.sub(r"[^a-z]", "", folded)) >= 2 and bool(_PERSON.fullmatch(folded))
    return _Block(start, end, piece, after_dash, catalog, service, person)


def _resolve(blocks: list[_Block], matched_name: str) -> ParsedSummary:
    if not blocks:
        return ParsedSummary(matched_name, DEFAULT_SERVICE)
    services = [index for index, block in enumerate(blocks) if block.service]
    if not services:
        # Nada delata al servicio: el acuerdo con la clínica, el tratamiento
        # al final y el nombre, si lo hay, adelante.
        first = blocks[0]
        patient = first.text if len(blocks) > 1 and first.person else matched_name
        return ParsedSummary(patient, blocks[-1].text)
    from_catalog = [index for index in services if blocks[index].catalog]
    anchor = from_catalog[-1] if from_catalog else services[-1]

    # Las partes de servicio vecinas van juntas si las separa "|" o "·", o si
    # el servicio salió del catálogo ("HIFU 12D - Cuello"). Sin catálogo, de
    # "Botox - Hifu 12D" vale la última, como antes.
    low = high = anchor
    while low > 0 and blocks[low - 1].service and (blocks[anchor].catalog or not blocks[low].after_dash):
        low -= 1
    while high + 1 < len(blocks) and blocks[high + 1].service and (
        blocks[anchor].catalog or not blocks[high + 1].after_dash
    ):
        high += 1
    service = " - ".join(block.text for block in blocks[low:high + 1])
    patient = next(
        (block.text for index, block in enumerate(blocks) if block.person and not low <= index <= high),
        matched_name,
    )
    return ParsedSummary(patient, service)


def service_from_summary(summary: str, *names: str) -> str:
    """El servicio de un evento cargado a mano, sin catálogo: lo que queda del
    título sin el nombre del lead, fechas, teléfonos, precios ni quien atiende.
    Ver ``parse_manual_summary``."""
    return parse_manual_summary(summary, *names).service


_HOURS = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$")


@dataclass(frozen=True)
class ReminderHours:
    """Las citas que reciben recordatorios, por su hora de inicio en la zona
    del negocio (los dos extremos cuentan). Pensado para el horario de
    atención: un evento a las 21:00 es algo personal del equipo, no una cita,
    y no tiene por qué escribirle a nadie."""

    start: time
    end: time

    def covers(self, starts_at: datetime) -> bool:
        return self.start <= starts_at.time().replace(second=0, microsecond=0) <= self.end

    def to_setting(self) -> str:
        return f"{self.start:%H:%M}-{self.end:%H:%M}"


def parse_hours(raw: str) -> ReminderHours | None:
    """Lo guardado en los ajustes (``09:00-19:00``). Vacío o ilegible: sin
    horario, todas las citas."""
    match = _HOURS.match((raw or "").strip())
    if not match:
        return None
    start = time(int(match.group(1)), int(match.group(2)))
    end = time(int(match.group(3)), int(match.group(4)))
    return ReminderHours(start, end) if start < end else None


def validate_hours(start: str, end: str) -> ReminderHours:
    """Levanta ``InvalidNotice`` si el horario no se puede guardar."""
    hours = parse_hours(f"{start}-{end}")
    if hours is None:
        raise InvalidNotice("El horario de las citas va de una hora a otra más tarde (por ejemplo, de 09:00 a 19:00)")
    return hours


# Campos que solo existen en un recordatorio: dependen de cuál sale. Así una
# sola plantilla sirve para el de un día y el de una hora, y cambiar la
# anticipación en la tarjeta no obliga a pedirle a Meta otra plantilla.
REMINDER_FIELDS: dict[str, str] = {
    "cuando": "Cuándo (hoy, mañana o el martes 6 de octubre)",
    "tiempo_faltante": "Tiempo que falta (1 día, 3 horas)",
}
# Para la vista previa del armador, que no sabe qué recordatorio sale.
REMINDER_SAMPLES: dict[str, str] = {"cuando": "mañana", "tiempo_faltante": "1 día"}

_WEEKDAYS = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")
_MONTHS = (
    "enero", "febrero", "marzo", "abril", "mayo", "junio",
    "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
)


def when_text(starts_at: datetime, now: datetime) -> str:
    """El día de la cita dicho desde hoy, en la zona del negocio: ``hoy``,
    ``mañana`` o ``el martes 6 de octubre``."""
    today = now.astimezone(starts_at.tzinfo).date() if starts_at.tzinfo else now.date()
    day = starts_at.date()
    if day == today:
        return "hoy"
    if day == today + timedelta(days=1):
        return "mañana"
    return f"el {_WEEKDAYS[day.weekday()]} {day.day} de {_MONTHS[day.month - 1]}"


def reminder_values(reminder: Reminder, starts_at: datetime, now: datetime) -> dict[str, str]:
    """``tiempo_faltante`` es la anticipación configurada, no el reloj: el
    recordatorio de una hora dice "1 hora" aunque salga a los 58 minutos."""
    return {"cuando": when_text(starts_at, now), "tiempo_faltante": describe_offset(reminder.offset_minutes)}
