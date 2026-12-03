import { AlarmClock, Check, History, Loader2, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { IntegrationCard, IntegrationDisclosure, type IntegrationState } from '../../../shared/ui/IntegrationCard'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { pieceLabels } from '../domain/notice'
import { MAX_REMINDERS, nextOffset, offsetError, splitOffset } from '../domain/reminders'
import { useReminders, useSaveReminders } from '../queries'
import type { ReminderHours, ReminderSettings } from '../types'
import { draftOf, offsetOf, parametersOf, slotsOf, startingParameters, type ReminderDraft } from './noticeBuilder'
import { ReminderHistoryModal } from './ReminderHistoryModal'
import { ReminderHoursField } from './ReminderHoursField'
import { ReminderRow } from './ReminderRow'

/** Tarjeta de Avisos y recordatorios (Configuración) para los recordatorios de cita: se leen de
 *  Google Calendar y salen desde el número de avisos. */
export function ReminderCard() {
  const { data, isLoading, isError } = useReminders()
  const active = data?.reminders.filter(item => item.enabled).length ?? 0
  const ready = Boolean(data?.calendar_ready && data?.sender_ready)
  const state: IntegrationState = active === 0 ? 'unconfigured' : ready ? 'connected' : 'error'
  const stateLabel = active === 0 ? 'Apagado' : ready ? `${active} activo${active === 1 ? '' : 's'}` : 'Falta configurar'
  return (
    <IntegrationCard
      id="recordatorios-cita"
      icon={AlarmClock}
      title="Recordatorios de cita"
      description="Leen las citas de Google Calendar y le escriben al paciente desde el número de avisos antes de su cita."
      state={state}
      stateLabel={stateLabel}
    >
      {isLoading ? (
        <Loader2 className="mx-auto h-4 w-4 animate-spin text-wa-muted" aria-label="Cargando recordatorios" />
      ) : isError || !data ? (
        <p className="text-xs text-red-500 dark:text-red-400">No se pudieron cargar los recordatorios.</p>
      ) : (
        <ReminderForm settings={data} />
      )}
    </IntegrationCard>
  )
}

let nextKey = 0
const newKey = () => `r${++nextKey}`

function rowsOf(settings: ReminderSettings, knownKeys: Set<string>): ReminderDraft[] {
  return settings.reminders.map(item => {
    const saved = { templateId: item.template_id ?? null, parameters: item.parameters }
    const template = settings.templates.find(option => option.id === saved.templateId) ?? null
    return {
      key: newKey(), ...splitOffset(item.offset_minutes), enabled: item.enabled, templateId: saved.templateId, saved,
      draft: draftOf(startingParameters(saved, template), slotsOf(template).length, knownKeys),
    }
  })
}

function serialize(rows: ReminderDraft[]): string {
  return JSON.stringify(rows.map(row => [offsetOf(row), row.enabled, row.templateId, parametersOf(row)]))
}

function ReminderForm({ settings }: { settings: ReminderSettings }) {
  const save = useSaveReminders()
  const knownKeys = useMemo(() => new Set(settings.fields.map(field => field.key)), [settings.fields])
  const labels = useMemo(() => pieceLabels(settings.fields), [settings.fields])
  const [initialRows] = useState(() => rowsOf(settings, knownKeys))
  const [rows, setRows] = useState(initialRows)
  // Solo lo que el usuario tocó: sin cambios, manda lo guardado, y un
  // refresco de la tarjeta (otro número de avisos) no deja un valor viejo.
  const [manualChoice, setManualChoice] = useState<boolean | null>(null)
  const manual = manualChoice ?? settings.include_manual_events
  // Igual que `manualChoice`: undefined es "no lo tocó", null es "sin horario".
  const [hoursChoice, setHoursChoice] = useState<ReminderHours | null | undefined>(undefined)
  const hours = hoursChoice === undefined ? (settings.hours ?? null) : hoursChoice
  const hoursInvalid = hours !== null && hours.start >= hours.end
  const [baseline, setBaseline] = useState(() => serialize(initialRows))
  const [open, setOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const errors = rows.map((row, index) => offsetError(offsetOf(row), rows.filter((_, other) => other !== index).map(offsetOf)))
  const incomplete = rows.some(row => {
    if (!row.enabled) return false
    const template = settings.templates.find(item => item.id === row.templateId)
    const parameters = parametersOf(row)
    return !template || parameters.length !== slotsOf(template).length || !parameters.every(Boolean)
  })
  const dirty = serialize(rows) !== baseline
    || manual !== settings.include_manual_events
    || JSON.stringify(hours) !== JSON.stringify(settings.hours ?? null)

  const change = (apply: () => void) => {
    save.reset()
    apply()
  }
  const update = (key: string, next: ReminderDraft) => change(() => setRows(current => current.map(row => (row.key === key ? next : row))))
  const remove = (key: string) => change(() => setRows(current => current.filter(row => row.key !== key)))
  const add = () => change(() => {
    setOpen(true)
    setRows(current => [...current, {
      key: newKey(), ...splitOffset(nextOffset(current.map(offsetOf))), enabled: false, templateId: null,
      saved: { templateId: null, parameters: [] }, draft: { title: [], lines: [] },
    }])
  })

  const submit = () => save.mutate(
    {
      include_manual_events: manual,
      hours,
      reminders: rows.map(row => ({
        offset_minutes: offsetOf(row), enabled: row.enabled, template_id: row.templateId, parameters: parametersOf(row),
      })),
    },
    {
      onSuccess: saved => {
        const next = rowsOf(saved, knownKeys)
        setRows(next)
        setBaseline(serialize(next))
        setManualChoice(null)
        setHoursChoice(undefined)
      },
    },
  )

  return (
    <div className="space-y-3">
      <Readiness settings={settings} />

      {settings.templates.length === 0 ? (
        <p className="text-sm leading-6 text-wa-muted dark:text-wa-muted-dark">
          Para activarlos, crea en Plantillas una plantilla oficial de categoría Utilidad, visible para todo el equipo, y espera a que Meta la apruebe.
        </p>
      ) : (
        <IntegrationDisclosure
          id="reminders-configuration"
          title={`Recordatorios (${rows.length})`}
          open={open}
          onToggle={() => setOpen(current => !current)}
        >
          <div className="space-y-3">
            {rows.length > 0 && (
              <ul className="space-y-3">
                {rows.map((row, index) => (
                  <ReminderRow
                    key={row.key}
                    row={row}
                    settings={settings}
                    labels={labels}
                    knownKeys={knownKeys}
                    error={errors[index]}
                    disabled={save.isPending}
                    onChange={next => update(row.key, next)}
                    onRemove={() => remove(row.key)}
                  />
                ))}
              </ul>
            )}
            {rows.length < MAX_REMINDERS && (
              <Button variant="secondary" size="sm" onClick={add} disabled={save.isPending}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Agregar recordatorio
              </Button>
            )}
            <ReminderHoursField value={hours} disabled={save.isPending} onChange={value => change(() => setHoursChoice(value))} />
            <label className="flex items-start gap-2 text-sm text-wa-text dark:text-wa-text-dark">
              <Checkbox checked={manual} onCheckedChange={value => change(() => setManualChoice(value))} disabled={save.isPending} />
              <span>
                Recordar también los eventos cargados a mano en el calendario
                <span className="block text-xs text-wa-muted dark:text-wa-muted-dark">
                  Solo si el evento trae el teléfono del paciente (por ejemplo, &quot;Teléfono: 987 654 321&quot;). Sin lead, los datos de la cita salen como &quot;-&quot;. El tratamiento es lo que va después del último guion del título (por ejemplo, &quot;Rosa Díaz - Botox&quot;); el nombre, las fechas y quien atiende entre paréntesis no se le mandan.
                </span>
              </span>
            </label>
            <p className="text-xs text-wa-muted dark:text-wa-muted-dark">
              Si la cita se mueve en el calendario, el recordatorio sale a la hora nueva y la cita y la ficha del lead la toman; si se borra, no sale y te avisamos. Una cita agendada después del momento de un recordatorio no lo recibe (agendada para dentro de tres horas, se saltea el de un día antes), pero sí los siguientes. Uno que falla se puede reintentar desde el historial. Las citas de prueba nunca recuerdan.
            </p>
          </div>
        </IntegrationDisclosure>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button variant="ghost" size="sm" className="mr-auto" onClick={() => setHistoryOpen(true)}>
          <History className="h-3.5 w-3.5" aria-hidden="true" /> Ver historial
        </Button>
        {save.isError && <p role="alert" className="text-xs text-red-500 dark:text-red-400">{extractErrorMessage(save.error)}</p>}
        {save.isSuccess && !dirty && (
          <p role="status" className="inline-flex items-center gap-1 text-xs text-wa-muted dark:text-wa-muted-dark">
            <Check className="h-3.5 w-3.5" aria-hidden="true" /> Guardado
          </p>
        )}
        <Button size="sm" disabled={!dirty || save.isPending || incomplete || hoursInvalid || errors.some(Boolean)} onClick={submit}>
          {save.isPending ? 'Guardando…' : 'Guardar recordatorios'}
        </Button>
      </div>

      {historyOpen && <ReminderHistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  )
}

/** Qué falta para que salga alguno: el calendario y el número de avisos. */
function Readiness({ settings }: { settings: ReminderSettings }) {
  const missing = [
    !settings.calendar_ready && 'Conecta Google Calendar en su tarjeta: de ahí se leen las citas.',
    !settings.sender_ready && 'Elige el número de avisos: los recordatorios solo salen desde ese número.',
  ].filter(Boolean) as string[]
  if (missing.length === 0) return null
  return (
    <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
      {missing.map(text => <li key={text}>{text}</li>)}
    </ul>
  )
}
