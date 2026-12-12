import { CalendarPlus, Check, Info, Loader2, UserRoundCheck } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import type { LeadCorrection, LeadSnapshot } from '../domain/leadPrefill'
import { submitLabel } from '../domain/submitLabel'
import { DEPOSIT_FIELD_KEY } from '../hooks/useAppointmentForm'
import { useBusinessCurrency } from '../hooks/useBusinessCurrency'
import { useLeadAppointment, type LeadAppointmentState } from '../hooks/useLeadAppointment'
import { AppointmentFormFields } from './AppointmentFormFields'
import { StepHeader, Steps } from './PanelSteps'

interface Props {
  lead: LeadSnapshot
  /** Los valores de los campos del negocio del lead ya llegaron. */
  leadReady: boolean
  /** Los datos del lead los acaba de registrar el mismo vendedor en el paso 1. */
  trustPrefill: boolean
  /** Para la fila de pasos y para poder volver a corregir los datos. */
  registered: boolean
  onEditData: () => void
  onBusyChange: (busy: boolean) => void
  onClose: () => void
}

/**
 * Paso 2 del panel: la cita, con su revisión de "qué llevar al lead" cuando
 * el vendedor corrigió algo. Va en su propio componente para que el formulario
 * se monte recién al llegar al paso: así prellena con lo registrado un segundo
 * antes y no con lo que había al abrir el panel.
 */
export function AppointmentStep({ lead, leadReady, trustPrefill, registered, onEditData, onBusyChange, onClose }: Props) {
  const flow = useLeadAppointment(lead, leadReady, onClose, { trustPrefill })
  const busy = flow.state.busy
  useEffect(() => { onBusyChange(busy) }, [busy, onBusyChange])
  const reviewing = flow.corrections !== null

  return (
    <>
      <StepHeader
        icon={CalendarPlus}
        title={reviewing ? 'Actualizar el lead' : 'Separar cita'}
        subtitle={lead.name || lead.phone || 'Lead sin nombre'}
        busy={busy}
        onBack={reviewing ? flow.backToForm : undefined}
      >
        {!reviewing && <Steps current="appointment" registered={registered} onSelect={() => onEditData()} disabled={busy} />}
      </StepHeader>
      <form onSubmit={flow.handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {flow.state.error && <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger-fg"><Info className="mr-2 inline h-4 w-4" />{flow.state.error}</div>}
          <StepBody lead={lead} flow={flow} />
        </div>
        <StepFooter flow={flow} />
      </form>
    </>
  )
}

function StepBody({ lead, flow }: { lead: LeadSnapshot; flow: LeadAppointmentState }) {
  if (!flow.ready) return <p className="flex items-center gap-2 text-sm text-fg-muted"><Loader2 className="h-4 w-4 animate-spin" />Cargando los datos del lead…</p>
  if (flow.corrections !== null) return <CorrectionsStep corrections={flow.corrections} chosen={flow.chosen} onToggle={flow.toggle} disabled={flow.state.busy} />
  return <AppointmentFormFields state={flow.state} prefilled={flow.prefilled} phoneLocked={Boolean(lead.phone)} compact />
}

function StepFooter({ flow }: { flow: LeadAppointmentState }) {
  const { state } = flow
  const currency = useBusinessCurrency()
  const editing = flow.corrections === null
  return (
    <footer className="space-y-3 border-t border-line bg-surface px-4 pt-4 pb-safe-3">
      {editing && flow.needsConfirmation && flow.ready && (
        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox className="mt-0.5" checked={flow.confirmed} onCheckedChange={flow.setConfirmed} disabled={state.busy} />
          <span>Confirmo que los datos tomados del lead son correctos</span>
        </label>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {editing && state.hasDraft && <DraftStatus disabled={state.busy} onDiscard={flow.discardDraft} />}
        <Button type="submit" disabled={!flow.canSave}>
          {state.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />}
          {state.busy ? 'Guardando…' : submitLabel(state.customFields[DEPOSIT_FIELD_KEY], currency, state.definitions.some(field => field.key === DEPOSIT_FIELD_KEY))}
        </Button>
      </div>
    </footer>
  )
}

/** El borrador se guarda solo; esto avisa que existe y permite volver a los
 *  datos del lead. */
function DraftStatus({ disabled, onDiscard }: { disabled: boolean; onDiscard: () => void }) {
  return (
    <p className="flex items-center justify-center gap-1.5 text-xs text-fg-muted sm:mr-auto">
      <Check className="h-3.5 w-3.5" aria-hidden="true" />
      Borrador guardado
      <button type="button" className="font-semibold underline" onClick={onDiscard} disabled={disabled}>Descartar</button>
    </p>
  )
}

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Sin dato'
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  return String(value)
}

function CorrectionsStep({ corrections, chosen, onToggle, disabled }: {
  corrections: LeadCorrection[]
  chosen: ReadonlySet<string>
  onToggle: (key: string, checked: boolean) => void
  disabled: boolean
}) {
  return (
    <section className="space-y-3">
      <div className="flex gap-3 rounded-xl border border-line bg-surface p-4">
        <UserRoundCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent-strong" />
        <p className="text-sm">Cambiaste datos que vinieron del lead. Marca los que quieres actualizar también en su ficha; los demás quedan solo en la cita.</p>
      </div>
      <ul className="space-y-2">
        {corrections.map(correction => (
          <li key={correction.key}>
            <label className="flex items-start gap-3 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm">
              <Checkbox className="mt-0.5" checked={chosen.has(correction.key)} onCheckedChange={checked => onToggle(correction.key, checked)} disabled={disabled} />
              <span className="min-w-0">
                <span className="block font-medium">{correction.label}</span>
                <span className="block text-fg-muted"><s>{display(correction.from)}</s> <span aria-hidden="true">→</span><span className="sr-only">pasa a</span> <span className="text-fg">{display(correction.to)}</span></span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  )
}
