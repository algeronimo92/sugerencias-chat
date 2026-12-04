import { Select, fieldClass } from '../../../shared/ui/Input'
import { cn } from '../../../shared/utils/cn'
import { todayISODate } from '../../../shared/utils/datetime'
import { PERIODS, type PeriodKey, type SenderKey } from '../domain/executionHistoryFilters'

interface ExecutionHistoryFiltersProps {
  period: PeriodKey
  onPeriodChange: (next: PeriodKey) => void
  customFrom: string
  customTo: string
  onCustomFromChange: (value: string) => void
  onCustomToChange: (value: string) => void
  flows: readonly { id: number; name: string }[]
  ruleId: number | null
  onRuleChange: (ruleId: number | null) => void
  /** Las demás personas del equipo; null esconde "Enviado por", que solo
   *  tiene sentido para el admin. */
  senderOptions: readonly { id: number; name: string }[] | null
  sender: SenderKey
  onSenderChange: (sender: SenderKey) => void
}

/** Filtros de "Flujos enviados": período, flujo y, para el admin, quién envió. */
export function ExecutionHistoryFilters({
  period, onPeriodChange, customFrom, customTo, onCustomFromChange, onCustomToChange,
  flows, ruleId, onRuleChange, senderOptions, sender, onSenderChange,
}: ExecutionHistoryFiltersProps) {
  return (
    <section aria-label="Filtros del historial" className="mt-6 rounded-xl border border-line bg-white p-4 dark:bg-surface">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
        <div className="min-w-0">
          <p className="mb-2 text-sm font-semibold text-fg ">Período</p>
          <div role="group" aria-label="Período del historial" className="inline-flex max-w-full rounded-lg border border-line bg-canvas p-1 ">
            {PERIODS.map(item => (
              <button
                key={item.key}
                type="button"
                onClick={() => onPeriodChange(item.key)}
                aria-pressed={period === item.key}
                className={`min-h-10 rounded-md px-3 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 ${
 period === item.key
 ? 'bg-white font-semibold text-fg shadow-sm dark:bg-surface-raised dark:text-fg'
 : 'text-fg-muted hover:bg-subtle hover:text-fg dark:text-fg-muted dark:hover:bg-surface-raised dark:hover:text-fg'
 }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <label className="block min-w-0 flex-1 lg:max-w-xs">
          <span className="mb-2 block text-sm font-semibold text-fg ">Automatización</span>
          <Select
            value={ruleId ?? ''}
            onChange={event => onRuleChange(event.target.value ? Number(event.target.value) : null)}
            className="min-h-10 w-full border-line bg-white shadow-none dark:bg-surface"
          >
            <option value="">Todas las automatizaciones</option>
            {flows.map(flow => <option key={flow.id} value={flow.id}>{flow.name}</option>)}
          </Select>
        </label>

        {senderOptions && (
          <label className="block min-w-0 flex-1 lg:max-w-xs">
            <span className="mb-2 block text-sm font-semibold text-fg ">Enviado por</span>
            <Select
              value={String(sender)}
              onChange={event => {
                const value = event.target.value
                onSenderChange(value === 'team' || value === 'me' ? value : Number(value))
              }}
              className="min-h-10 w-full border-line bg-white shadow-none dark:bg-surface"
            >
              <option value="team">Todo el equipo</option>
              <option value="me">Yo</option>
              {senderOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
          </label>
        )}
      </div>

      {period === 'custom' && (
        <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row ">
          <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm font-medium text-fg sm:max-w-48">
            Desde
            <input type="date" value={customFrom} max={customTo} onChange={event => onCustomFromChange(event.target.value)} className={cn(fieldClass, 'min-h-10 w-full border-line bg-white dark:bg-surface')} />
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm font-medium text-fg sm:max-w-48">
            Hasta
            <input type="date" value={customTo} min={customFrom} max={todayISODate()} onChange={event => onCustomToChange(event.target.value)} className={cn(fieldClass, 'min-h-10 w-full border-line bg-white dark:bg-surface')} />
          </label>
        </div>
      )}
    </section>
  )
}
