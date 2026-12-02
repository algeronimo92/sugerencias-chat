# Plan: Extracción de paciente y tratamiento en recordatorios de Google Calendar

**Rama de trabajo:** `fix/recordatorio-nombre-y-tratamiento-calendario`, desde `origin/main` (`feature/integraciones-reorganizadas` ya entró a `main` en #325; la rama se adelantó a `origin/main` el 2026-12-02, sin commits propios)  
**Alcance:** Punto 1 — mejorar el filtro del `summary` de eventos cargados a mano en Google Calendar para extraer tanto el nombre del paciente como el tratamiento, sin modificar `leads.nombre` en el CRM ni crear filas automáticas en `appointments`.

---

## 1. Contexto y problemas detectados

Hoy `service_from_summary(summary, *names)` en `backend/app/modules/appointments/domain/reminders.py` solo recibe `lead.nombre` y aplica las limpiezas tomando siempre la última parte no vacía tras dividir por guiones. En un caso real de la clínica (nombres y teléfono cambiados en este documento) aparecieron estas brechas:

1. **El dueño del WhatsApp (`leads.nombre`) no coincide con el paciente en Calendar:** el lead en el CRM es `Lili`, pero en Google Calendar escribieron `Marta Quispe Ríos` (por ejemplo, un familiar agendó por ella o usa un apodo en WhatsApp). Como el filtro solo borra `"Lili"`, en el formato antiguo (`HIFU 12D (x 390 soles) - Marta Quispe Ríos`) deja `"Marta Quispe Ríos"` al final y envía *«tu procedimiento Marta Quispe Ríos»*.
2. **Precios entre paréntesis:** `_STAFF_TAG` solo remueve etiquetas en mayúsculas sin dígitos (como `(DIEGO)` o `(DRA. ANA)`). Precios como `(x 390 soles)` o `(S/ 300)` quedan pegados al tratamiento, a diferencia de `calendar_change.py`.
3. **Saludo desalineado en `{nombre_completo}`:** cuando el evento manual corresponde a otra persona (`Marta Quispe Ríos`) o cuando el número no tiene lead en el CRM, `{nombre_completo}` usa `lead.nombre` (`Lili`) o `"-"`.
4. **Los nombres del catálogo llevan guiones:** el catálogo de DermicaPro (consultado en producción el 2026-12-02, solo lectura) tiene 69 servicios activos y **54 llevan `" - "` dentro** (`HIFU 12D - Abdomen`, `Botox - 2 Zonas`, `Depilación Láser Tridiodo - Axilas`, `Puntos de Anclaje - 3 Jeringas`…). Partir el título por guiones antes de reconocer el servicio lo rompe: `Marta Quispe - HIFU 12D - Abdomen` daría `service="Abdomen"`, y `HIFU 12D - Abdomen - Rosa` también.

---

## 2. Decisiones de diseño

1. **No modificar `leads.nombre`:** un mismo lead puede agendar citas para distintas personas; `leads` sigue representando al dueño del número de WhatsApp.
2. **Prioridad de `{nombre_completo}`:** usará el nombre del paciente extraído del `summary`, con fallback a `lead.nombre` si el título no incluye nombre. Las plantillas que usen `{lead.nombre}` seguirán leyendo directo de `leads`.
3. **El catálogo se reconoce antes de partir por guiones:** se busca en el título completo el servicio del catálogo de coincidencia más larga y ese tramo se protege como una unidad; recién después se parte el resto por guiones para encontrar el nombre. Las palabras de los nombres del catálogo (`Abdomen`, `Papada`, `Axilas`, `Jeringas`, `Zonas`…) también cuentan como vocabulario clínico, para que una variante que no está cargada (`HIFU 12D - Cuello`) no se lea como nombre de persona.
4. **Sin catálogo, el comportamiento actual:** si el título no contiene ningún servicio del catálogo, se aplican las pistas clínicas y el formato acordado (tratamiento al final). `service_from_summary(summary, *names)`, que no recibe catálogo, se mantiene idéntico y sus pruebas actuales no cambian.
5. **Preservar descriptores clínicos entre paréntesis:** al limpiar precios (p. ej. `(x 390 soles)`, `(S/ 300)`, `($ 150)`), no se deben eliminar aclaraciones del servicio como `(2 zonas)` o `(retoque)`.

---

## 3. Cambios propuestos por archivo

### A. Dominio (`backend/app/modules/appointments/domain/reminders.py`)

Agregar un resultado estructurado (por ejemplo `ParsedSummary(patient_name: str, service: str)`) y la función `parse_manual_summary(summary: str, *names: str, services: Iterable[str] = ()) -> ParsedSummary`, manteniendo `service_from_summary(summary, *names)` como envoltorio compatible que devuelve solo `.service`.

#### Orden de procesamiento en `parse_manual_summary`

1. **Normalización:** colapsar espacios del `summary`.
2. **Limpieza de ruido** (antes de buscar el catálogo, para que una fecha o un precio en medio no corte la coincidencia):
   - Fechas sueltas (`_DATE`: `dd/mm`, `dd/mm/aa(aa)`, `dd-mm-aa(aa)`), manteniendo rangos cortos (`2-3 zonas`).
   - Teléfonos con o sin etiqueta (`_LABELLED_PHONE`, de 8 a 15 dígitos).
   - Etiquetas de quien atiende (`_STAFF_TAG`: `(DIEGO)`, `(DRA. ANA)`).
   - **Precios entre paréntesis (`_PRICE`, regex propia de `reminders.py`):** remover paréntesis con formato monetario o de precio. **No reutilizar** `_PRICE` de `calendar_change.py` (`\([^()]*\d[^()]*\)`): borra cualquier paréntesis con un dígito y se llevaría `(2 zonas)`, `(3 sesiones)` y `(12D)`. Ejemplos de lo que sí se remueve:
     - Moneda o unidad de precio: `s/`, `s/.`, `soles`, `usd`, `d[oó]lares`, `$`, `€`, `precio`, `c/u`.
     - Multiplicador o monto suelto: `(x 390)`, `(x 390 soles)`, `(390)` (sin afectar paréntesis con palabras clínicas como `(2 zonas)`, `(3 sesiones)`, `(retoque)`, `(12D)`).
     - Registrar en qué posición había un precio removido (señal adicional de que ese bloque es el tratamiento).
   - Paréntesis o corchetes vacíos (`()`, `[]`).
3. **Reconocimiento del catálogo (tramos protegidos):**
   - Compilar un patrón por servicio: palabras en `_fold` unidas por `\s+`, y el `" - "` interno del nombre como `\s*[-–—]+\s*` (para aceptar `HIFU 12D-Abdomen` o el guion largo), con límites de palabra `(?<!\w)…(?!\w)`.
   - Buscar sobre `_fold(text)` (conserva posiciones, así el corte se hace en el texto original) probando de **mayor a menor longitud**, y quedarse con coincidencias que no se solapen: `HIFU 12D - Rostro + Papada + Cuello` gana a `HIFU 12D`.
   - Cada coincidencia es un **tramo protegido**: sus guiones internos no cuentan como separador en el paso 5.
   - Se extiende el tramo hasta los guiones separadores que lo rodean, para conservar lo que el equipo escribió pegado al servicio: `CONTROL HIFU 12D - Abdomen (2 sesiones)` queda entero.
4. **Detección del `lead_name`, fuera de los tramos protegidos:** si `lead_name` aparece (`_fold`, límites de palabra), conservarlo como `matched_lead_name` y removerlo **solo fuera de los tramos**. Así un lead llamado `Amber` no le borra la palabra a `Amber Glow`.
5. **División en bloques por `_DASH` (saltando los tramos protegidos) y limpieza interna (`_SEPARATOR`, `_tidy`):**
   - Cada bloque se clasifica:
     - **Servicio**, si contiene un tramo del catálogo, si tenía un precio removido, o si `_looks_like_service` lo reconoce por vocabulario clínico: la lista fija (`control`, `retoque`, `sesion(es)`, `evaluacion`, `valoracion`, `consulta`, `limpieza`, `peel(ing)`, `facial`, `corporal`, `zona(s)`, `full face`, `anti-age`, `botox`, `hifu`, `toxina`, `relleno`, `depilacion`, `laser`, `tratamiento`, `procedimiento`, `12d`, `3d`, `ml`, `mg`, `ui`, conectores `+`/`&`) más **las palabras de los nombres del catálogo** de 3 letras o más, sin conectores (`de`, `del`, `la`, `los`, `con`, `para`, `por`, `sin`).
     - **Persona**, si pasa `_looks_like_person_name`: solo palabras alfabéticas (permitiendo abreviaturas con punto o iniciales, sin dígitos ni símbolos de precio), al menos 2 caracteres, ninguna palabra de vocabulario clínico y ninguna administrativa (`urgente`, `reagendado`, `confirmado`, `pendiente`, `pagado`, `sin costo`, `cita`).
     - **Administrativo**, si es una etiqueta de estado (`REAGENDADO`, `CONFIRMADO`…): se descarta.
6. **Resolución:**
   - **Hay al menos un bloque de servicio:**
     - `service` = la racha contigua de bloques de servicio que contiene el tramo de catálogo (o, sin tramo, el último bloque de servicio), unida con `" - "` tal como estaba escrita. Ejemplos: `HIFU 12D - Cuello` → `"HIFU 12D - Cuello"` (`Cuello` es vocabulario del catálogo); `Botox - Hifu 12D` → `"Botox - Hifu 12D"`.
     - `patient_name` = el primer bloque **persona** que quede fuera de esa racha (antes o después del servicio); si no hay, `matched_lead_name`.
   - **No hay bloque de servicio** (nada del catálogo, ni vocabulario clínico, ni precio):
     - Sin bloques: `patient_name = matched_lead_name`, `service = DEFAULT_SERVICE` (`"Cita"`).
     - Un solo bloque: es el tratamiento (`patient_name = matched_lead_name`, `service = bloque`), igual que hoy con `Limpieza facial`.
     - Dos o más: el **formato acordado**, último bloque como `service`; si el primero pasa `_looks_like_person_name`, `patient_name` = ese bloque, si no `matched_lead_name`.
     - **Limitación conocida:** en formato antiguo con un tratamiento fuera del catálogo y sin vocabulario clínico (p. ej. `Carboxiterapia - Rosa` con `lead_name="Lili"`), la regla devuelve `service="Rosa"`, `patient_name="Carboxiterapia"`. Se resuelve cargando el servicio en el catálogo; el caso queda fijado en una prueba para que el comportamiento sea explícito.
   - **Riesgo aceptado:** un apellido que coincida con una palabra del catálogo (p. ej. `Medio`, de `Medio Brazo`) hace que ese bloque se lea como servicio. Es raro y el fallback del saludo es `lead.nombre`.

### B. Capa de aplicación (`backend/app/modules/appointments/application/reminders.py`)

1. Importar `list_lead_services` desde `app.modules.catalogs.public` (siguiendo el contrato modular entre dominios).
2. En `send_due_reminders`:
   - Si `manual` es `True` y hay al menos un evento manual pendiente en `events`, cargar una sola vez los nombres del catálogo **incluyendo los inactivos**: aquí se usan para reconocer títulos, no para vender, y un evento puede haberse escrito antes de que el servicio se desactivara.
     ```python
     services = tuple(item["name"] for item in await list_lead_services(include_inactive=True))
     ```
     Con manejo defensivo: si la consulta falla, `services = ()` y se sigue con las pistas clínicas (el recordatorio no se pierde por el catálogo).
3. En `_target(event, *, services=())`:
   - Obtener `lead_name = str((lead or {}).get("nombre") or "").strip()`.
   - Ejecutar `parsed = parse_manual_summary(event.summary, lead_name, services=services)`.
   - Usar `patient_name = parsed.patient_name or lead_name` en `appointment["nombre_completo"]` y `parsed.service` en `appointment["tratamiento"]`.
   - Mantener intacta la tabla `leads` en todo momento.

### C. Interfaz (opcional / texto informativo) (`frontend/src/features/appointments/components/ReminderCard.tsx`)

- Revisar la línea descriptiva bajo el checkbox *«Recordar también los eventos cargados a mano en el calendario»* para que siga reflejando con precisión el comportamiento (tratamiento limpio sin nombre, fechas, precios entre paréntesis ni staff). Puede mencionar que los servicios cargados en el catálogo se reconocen enteros.

---

## 4. Plan de pruebas (`backend/tests/test_appointment_reminders.py`)

1. **Catálogo de muestra tomado del real** (mock de `reminders.list_lead_services` en el fixture `stored` y constante para las pruebas unitarias):
   `HIFU 12D`, `HIFU 12D - Abdomen`, `HIFU 12D - Rostro + Papada`, `HIFU 12D - Rostro + Papada + Cuello`, `Botox - 2 Zonas`, `BOTOX`, `Limpieza Facial Premium - 1 Persona`, `Depilación Láser Tridiodo - Axilas`, `Depilación Láser Tridiodo - Medio Brazo`, `Amber Glow`.
2. **Casos unitarios para `parse_manual_summary` y `service_from_summary`:**
   - Conservar sin cambios todos los casos existentes de `test_a_manual_event_title_keeps_only_the_service` (incluidos `Botox (2 zonas) (retoque)` y `Botox - Hifu 12D - Rosa` → `"Hifu 12D"`): `service_from_summary` no recibe catálogo.
   - Caso real:
     - `HIFU 12D (x 390 soles) - Marta Quispe Ríos`, `lead_name="Lili"` → `("Marta Quispe Ríos", "HIFU 12D")`.
     - Lo mismo con `lead_name=""` → igual resultado.
     - `Marta Quispe Ríos - CONTROL HIFU 12D`, `lead_name="Lili"` → `("Marta Quispe Ríos", "CONTROL HIFU 12D")`.
   - Servicios con guion interno:
     - `Marta Quispe - HIFU 12D - Abdomen` → `("Marta Quispe", "HIFU 12D - Abdomen")`.
     - `HIFU 12D - Abdomen - Rosa` → `("Rosa", "HIFU 12D - Abdomen")`.
     - `Rosa - HIFU 12D - Rostro + Papada + Cuello` → gana la coincidencia más larga: `("Rosa", "HIFU 12D - Rostro + Papada + Cuello")`.
     - `HIFU 12D-Abdomen - Rosa` y `HIFU 12D – Abdomen - Rosa` (sin espacios, guion largo) → `("Rosa", "HIFU 12D-Abdomen")` / `("Rosa", "HIFU 12D – Abdomen")`.
     - `Rosa - Botox - 2 Zonas (x 300 soles)` → `("Rosa", "Botox - 2 Zonas")`.
     - Variante no cargada: `Rosa - HIFU 12D - Cuello` → `("Rosa", "HIFU 12D - Cuello")`.
     - Dos servicios: `Botox - Hifu 12D - Rosa` con catálogo → `("Rosa", "Botox - Hifu 12D")`.
     - Lead con nombre que es palabra del catálogo: `Amber Glow - Ana Torres` con `lead_name="Amber"` → `("Ana Torres", "Amber Glow")`.
   - Precios variados: `(S/ 300)`, `(390 soles)`, `($ 150)`, `(x 850 soles)` se eliminan; `(2 zonas)`, `(3 sesiones)`, `(12D)` se conservan.
   - Etiquetas administrativas: `REAGENDADO - Botox` → `("", "Botox")`.
   - Solo servicio: `Limpieza facial` con `lead_name="Ana Pérez"` → `("", "Limpieza facial")` (en `_target` cae a `"Ana Pérez"`).
   - Limitación conocida: `Carboxiterapia - Rosa` con `lead_name="Lili"` → sin `Carboxiterapia` en el catálogo `("Carboxiterapia", "Rosa")`; con `Carboxiterapia` en el catálogo `("Rosa", "Carboxiterapia")`.
3. **Prueba de flujo completo (`send_due_reminders`):**
   - Simular el caso real de las capturas:
     - Lead en CRM con teléfono `51987111222` y `nombre="Lili"`.
     - Evento manual en Google Calendar con `summary="HIFU 12D (x 390 soles) - Marta Quispe Ríos"` y `description="987 111 222"`.
     - Verificar que el envío sale al chat de `Lili` con parámetros `["Marta Quispe Ríos", "HIFU 12D", ...]` y que `leads["nombre"]` sigue siendo `"Lili"`.
     - Repetir variantes con `summary="Marta Quispe Ríos - CONTROL HIFU 12D"` y `summary="Marta Quispe Ríos - HIFU 12D - Abdomen"`.
   - Que `list_lead_services` se llame una sola vez por corrida (no por evento) y con `include_inactive=True`.
   - Que si `list_lead_services` falla, el recordatorio igual sale (con las pistas clínicas).

---

## 5. Verificación

1. Ejecutar pruebas de backend **siempre con el override de `DATABASE_URL` y `SECRET_KEY`**: sin él, pytest lee `backend/.env`, que apunta a la base de producción (ver «Peligros» en `CLAUDE.md`).
   ```bash
   cd backend && DATABASE_URL=postgresql+asyncpg://u:p@localhost/db SECRET_KEY=dev \
     python -m pytest tests/test_appointment_reminders.py tests/test_appointment_calendar_changes.py
   ```
   Antes de cerrar, la suite completa con el mismo override (`python -m pytest`), incluido `tests/test_layering.py` por el nuevo import de `catalogs.public`.
2. Si se ajusta el texto en `ReminderCard.tsx`, ejecutar:
   - `vitest` sobre `ReminderCard.test.tsx`.

---

## 6. Fuera de alcance (observado en el catálogo real)

Limpieza de datos que conviene hacer desde la pantalla de servicios, no en este cambio:
- `Borrado de Tatuaje` (sin paquetes) convive con `Borrado de Tatuajes - XXXS … XXXL`.
- `BOTOX` (sin paquetes) en mayúsculas junto a `Botox - 1/2/3 Zonas`; lo mismo `HIFU 12D` y `Hollywood Peel x1`/`x3` sin paquetes.
- `Lenisna` parece un error de tipeo.
