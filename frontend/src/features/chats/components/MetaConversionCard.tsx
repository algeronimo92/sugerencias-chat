import { AlertCircle, CheckCircle2 } from 'lucide-react'
import type { LeadActivity } from '../../leads/types'
import { formatMessageTime } from '../../whatsapp/public/message'

/** Evento de conversión informado a Meta, dentro del hilo en el momento en
 * que salió (o en que Meta lo rechazó para siempre): la dueña ve que el
 * anuncio recibió su señal sin abrir el Administrador de eventos. El
 * historial trae `evento` ya rotulado por el backend
 * (leads/attribution/worker.py), el `monto` si lo hay y, en el rechazo, el
 * `error` de Meta. */
export function MetaConversionCard({ activity }: { activity: LeadActivity }) {
  const failed = activity.event_type === 'meta_conversion_failed'
  const event = typeof activity.new_value?.evento === 'string' ? activity.new_value.evento : null
  const amount = typeof activity.new_value?.monto === 'string' ? activity.new_value.monto : null
  const error = typeof activity.new_value?.error === 'string' ? activity.new_value.error : null

  if (!event) return null

  const Icon = failed ? AlertCircle : CheckCircle2

  return (
    <div className="my-2 flex justify-center">
      <div role="status" className="max-w-[85%] rounded-xl border border-line bg-surface px-3.5 py-2 text-center shadow-sm dark:bg-surface-raised">
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs font-semibold text-fg">
          <Icon aria-hidden className={`h-3.5 w-3.5 ${failed ? 'text-danger-fg' : 'text-accent-strong dark:text-accent'}`} />
          <span>{failed ? 'Meta rechazó el evento' : 'Informado a Meta'}</span>
        </div>
        <p className="mt-1 text-xs text-fg-muted">
          {event}{amount ? ` · ${amount}` : ''} · {formatMessageTime(activity.created_at)}
        </p>
        {error && (
          <p className="mx-auto mt-1.5 max-w-prose text-left text-xs leading-relaxed text-danger-fg">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
