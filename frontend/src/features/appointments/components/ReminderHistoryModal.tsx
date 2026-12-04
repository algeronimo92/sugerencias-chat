import { History, Loader2, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { usePageSize } from '../../../shared/hooks/usePageSize'
import { Modal } from '../../../shared/ui/Modal'
import { Pagination } from '../../../shared/ui/Pagination'
import { cn } from '../../../shared/utils/cn'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { describeOffset, reminderState } from '../domain/reminders'
import type { NoticeTone } from '../domain/noticeStatus'
import { useReminderHistory, useRetryReminder } from '../queries'
import type { ReminderStatusFilter } from '../types'
import { APP_LOCALE, CLOCK } from '../../../shared/utils/datetime'

const TONES: Record<NoticeTone, string> = {
  success: 'text-green-700 dark:text-green-300',
  neutral: 'text-wa-text dark:text-wa-text-dark',
  danger: 'text-red-600 dark:text-red-400',
  warning: 'text-amber-700 dark:text-amber-300',
}

const DATE = new Intl.DateTimeFormat(APP_LOCALE, { day: 'numeric', month: 'short', ...CLOCK })

/** El historial de recordatorios que tocó mandar, de a una página. Antes
 *  eran los últimos 20 al pie de la tarjeta: alargaban la configuración y los
 *  anteriores no se podían ver. */
export function ReminderHistoryModal({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = usePageSize('recordatorios:filas')
  const [status, setStatus] = useState<ReminderStatusFilter>(null)
  const { data, isLoading, isError } = useReminderHistory(page + 1, pageSize, status)
  const retry = useRetryReminder()
  const total = data?.total ?? 0

  return (
    <Modal
      title="Historial de recordatorios"
      description="Cada recordatorio que tocó mandar y cómo salió, el más nuevo primero."
      icon={<History className="h-4 w-4" />}
      size="lg"
      onClose={onClose}
      footer={total > 0 && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={size => { setPageSize(size); setPage(0) }}
          noun={{ one: 'recordatorio', many: 'recordatorios' }}
          className="w-full border-0 bg-transparent px-0 py-0 sm:px-0 dark:bg-transparent"
        />
      )}
    >
      <div role="group" aria-label="Qué recordatorios mostrar" className="mb-2 flex gap-1 text-xs">
        {([[null, 'Todos'], ['failed', 'Solo fallidos']] as const).map(([value, label]) => (
          <button
            key={label}
            type="button"
            aria-pressed={status === value}
            onClick={() => { setStatus(value); setPage(0) }}
            className={cn(
              'rounded-full px-3 py-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-wa-primary-strong',
              status === value ? 'bg-fg text-surface' : 'text-wa-muted hover:bg-wa-field dark:text-wa-muted-dark dark:hover:bg-wa-head-dark',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {retry.isError && (
        <p role="alert" className="mb-2 text-xs text-red-600 dark:text-red-400">{extractErrorMessage(retry.error)}</p>
      )}
      {isLoading ? (
        <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-wa-muted" aria-label="Cargando historial" />
      ) : isError || !data ? (
        <p role="alert" className="py-6 text-center text-sm text-red-500 dark:text-red-400">No se pudo cargar el historial.</p>
      ) : data.items.length === 0 ? (
        <p className="py-6 text-center text-sm text-wa-muted dark:text-wa-muted-dark">
          {status === 'failed' ? 'No hay recordatorios fallidos.' : 'Todavía no salió ningún recordatorio.'}
        </p>
      ) : (
        <ul className="divide-y divide-wa-border/60 text-sm dark:divide-wa-border-dark/60">
          {data.items.map(item => {
            const state = reminderState(item)
            return (
              <li key={item.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-2">
                <span className="font-medium text-wa-text dark:text-wa-text-dark">{item.recipient_name || item.event_summary || 'Evento'}</span>
                <span className="text-xs text-wa-muted dark:text-wa-muted-dark">
                  {describeOffset(item.offset_minutes)} antes de la cita del {DATE.format(new Date(item.starts_at))}
                </span>
                <span className={cn('ml-auto text-xs font-semibold', TONES[state.tone])}>{state.label}</span>
                {item.reason && <span className="w-full text-xs text-wa-muted dark:text-wa-muted-dark">{item.reason}</span>}
                {item.status === 'failed' && (
                  <button
                    type="button"
                    onClick={() => retry.mutate(item.id)}
                    disabled={retry.isPending}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-wa-primary-strong hover:bg-green-50 disabled:opacity-50 dark:text-wa-primary dark:hover:bg-green-950/30"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', retry.isPending && retry.variables === item.id && 'animate-spin')} />
                    Reintentar ahora
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Modal>
  )
}
