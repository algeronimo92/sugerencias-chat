import { ExternalLink, RefreshCw } from 'lucide-react'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { erpStatusView } from '../domain/erpStatus'
import { useSyncAppointmentErp, type AppointmentListItem } from '../queries'

const actionClass = 'ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-accent-strong hover:bg-success-soft disabled:opacity-50 dark:text-accent'

/**
 * Qué pasó con el envío de la cita al ERP del negocio: si ya está en su
 * agenda, por qué no llegó, y la forma de reenviarla o abrirla allá. Qué se
 * muestra lo decide ``erpStatusView``.
 */
export function AppointmentErpStatus({ item, erpActive }: { item: AppointmentListItem; erpActive: boolean }) {
  const sync = useSyncAppointmentErp()
  const view = erpStatusView(item, erpActive)
  if (view === null) return null

  const mine = sync.variables === item.id
  // El motivo del reintento que acaba de fallar reemplaza al guardado.
  const retryError = sync.isError && mine ? extractErrorMessage(sync.error) : null

  return (
    <div className="mt-2 rounded-lg border border-line px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={view.sent ? 'font-medium text-success-fg' : 'font-medium text-warning-fg'}>
          {view.label}
        </span>
        {item.package_name && <span className="text-fg-muted">Paquete: {item.package_name}</span>}
        {view.retryable && (
          <button type="button" onClick={() => sync.mutate(item.id)} disabled={sync.isPending} className={actionClass}>
            <RefreshCw className={`h-3.5 w-3.5 ${sync.isPending && mine ? 'animate-spin' : ''}`} aria-hidden="true" />
            Enviar al ERP
          </button>
        )}
        {item.erp_link && (
          <a href={item.erp_link} target="_blank" rel="noreferrer" className={actionClass}>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Ver en el ERP
          </a>
        )}
      </div>
      <ErrorLine saved={view.error} retry={retryError} />
    </div>
  )
}

function ErrorLine({ saved, retry }: { saved: string | null; retry: string | null }) {
  if (retry) return <p role="alert" className="mt-1 text-danger-fg">{retry}</p>
  if (saved) return <p className="mt-1 text-warning-fg">{saved}</p>
  return null
}
