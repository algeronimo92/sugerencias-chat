import { ArchiveX, CalendarClock, ExternalLink, FlaskConical, Loader2, ReceiptText, RefreshCw, Search } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { can } from '../../../shared/permissions'
import { Button } from '../../../shared/ui/Button'
import { Input } from '../../../shared/ui/Input'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { resolveMediaUrl } from '../../../shared/utils/mediaUrl'
import { IntegrationNotice } from '../../../shared/ui/IntegrationNotice'
import { useMe } from '../../../shared/auth'
import { useListPagination } from '../../../shared/hooks/useListPagination'
import { Pagination } from '../../../shared/ui/Pagination'
import { useGoogleCalendarStatus } from '../../platform/public/useGoogleCalendar'
import { APPOINTMENT_STATUS_COLORS, APPOINTMENT_STATUS_LABELS, type AppointmentStatus } from '../constants'
import { useAppointments, useRetryAppointmentNotices, useSyncAppointmentCalendar, type AppointmentListItem } from '../queries'
import { AppointmentDismissAction } from './AppointmentDismissAction'
import { AppointmentNotices } from './AppointmentNotices'
import { APP_LOCALE, CLOCK } from '../../../shared/utils/datetime'

const ALL_STATUSES = Object.keys(APPOINTMENT_STATUS_LABELS) as AppointmentStatus[]
const FAILED_STATUSES: AppointmentStatus[] = ['error', 'created_with_errors']

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric', ...CLOCK }).format(new Date(value))
}

function formatFecha(value: string) {
  // "YYYY-MM-DD" a mediodía UTC para no correr un día al formatear en zonas
  // con offset negativo (Lima es UTC-5).
  return new Intl.DateTimeFormat(APP_LOCALE, { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00Z`))
}

function matches(item: AppointmentListItem, query: string): boolean {
  const haystack = `${item.nombre_completo} ${item.telefono} ${item.tratamiento} ${item.vendedor} ${Object.values(item.custom_fields).join(' ')}`.toLocaleLowerCase('es')
  return haystack.includes(query)
}

export function AppointmentHistoryList() {
  const { data = [], isLoading, isError, refetch } = useAppointments()
  const [search, setSearch] = useState('')
  const [activeStatuses, setActiveStatuses] = useState<Set<AppointmentStatus>>(new Set(ALL_STATUSES))
  const [hideTestMode, setHideTestMode] = useState(false)
  const [hideDismissed, setHideDismissed] = useState(false)
  const syncCalendar = useSyncAppointmentCalendar()
  const retryNotices = useRetryAppointmentNotices()

  const hidingFailed = FAILED_STATUSES.every(status => !activeStatuses.has(status))

  function toggleStatus(status: AppointmentStatus) {
    setActiveStatuses(prev => {
      const next = new Set(prev)
      if (next.has(status)) next.delete(status)
      else next.add(status)
      return next
    })
  }

  function toggleHideFailed() {
    setActiveStatuses(prev => {
      const next = new Set(prev)
      if (hidingFailed) FAILED_STATUSES.forEach(status => next.add(status))
      else FAILED_STATUSES.forEach(status => next.delete(status))
      return next
    })
  }

  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('es')
    return data.filter(item => {
      if (!activeStatuses.has(item.status)) return false
      if (hideTestMode && item.test_mode) return false
      if (hideDismissed && item.dismissed_at) return false
      if (query && !matches(item, query)) return false
      return true
    })
  }, [data, search, activeStatuses, hideTestMode, hideDismissed])

  // Las tarjetas son altas: con cientos de citas la lista se volvía un scroll
  // sin fin. Cambiar la búsqueda o un filtro vuelve a la primera página.
  const filterKey = `${search.trim()}|${[...activeStatuses].sort().join(',')}|${hideTestMode}|${hideDismissed}`
  const pagination = useListPagination(visible, 'citas:filas', filterKey)
  const listRef = useRef<HTMLDivElement>(null)

  function changePage(next: number) {
    pagination.setPage(next)
    // La paginación queda al pie: sin esto la página nueva se abría por el final.
    listRef.current?.scrollIntoView?.({ block: 'start' })
  }

  const { data: calendar } = useGoogleCalendarStatus()
  const { data: me } = useMe()
  const calendarConnected = calendar?.connected !== false

  return (
    <div className="mx-auto max-w-3xl">
      {!calendarConnected && (
        <IntegrationNotice
          className="mb-3"
          message="Google Calendar no está conectado: las citas quedan solo en la app y no se pueden sincronizar."
          anchor="calendario"
          canConnect={can(me, 'settings.manage')}
        />
      )}
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-wa-muted" />
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por contacto, servicio o campos personalizados" className="pl-9" />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {ALL_STATUSES.map(status => {
          const active = activeStatuses.has(status)
          return (
            <button
              key={status}
              type="button"
              onClick={() => toggleStatus(status)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                active
                  ? APPOINTMENT_STATUS_COLORS[status]
                  : 'bg-wa-field text-wa-muted line-through dark:bg-wa-field-dark dark:text-wa-muted-dark'
              }`}
            >
              {APPOINTMENT_STATUS_LABELS[status]}
            </button>
          )
        })}
        <span className="mx-1 h-4 w-px bg-wa-border dark:bg-wa-border-dark" />
        <button
          type="button"
          onClick={toggleHideFailed}
          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            hidingFailed
              ? 'bg-wa-primary text-white'
              : 'bg-wa-field text-wa-muted dark:bg-wa-field-dark dark:text-wa-muted-dark'
          }`}
        >
          Ocultar fallidos
        </button>
        <button
          type="button"
          onClick={() => setHideTestMode(v => !v)}
          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            hideTestMode
              ? 'bg-wa-primary text-white'
              : 'bg-wa-field text-wa-muted dark:bg-wa-field-dark dark:text-wa-muted-dark'
          }`}
        >
          Ocultar pruebas
        </button>
        <button
          type="button"
          onClick={() => setHideDismissed(v => !v)}
          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            hideDismissed
              ? 'bg-wa-primary text-white'
              : 'bg-wa-field text-wa-muted dark:bg-wa-field-dark dark:text-wa-muted-dark'
          }`}
        >
          Ocultar desestimadas
        </button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-wa-muted" /></div>
      ) : isError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center dark:border-red-900 dark:bg-red-950/30">
          <p className="text-sm text-red-700 dark:text-red-300">No se pudo cargar el historial.</p>
          <Button variant="secondary" size="sm" onClick={() => void refetch()} className="mt-3">Reintentar</Button>
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-wa-border bg-white px-5 py-14 text-center dark:border-wa-border-dark dark:bg-wa-panel-dark">
          <CalendarClock className="mx-auto h-10 w-10 text-gray-300 dark:text-gray-600" strokeWidth={1.4} />
          {data.length === 0 ? (
            <>
              <p className="mt-3 text-sm font-medium text-wa-text dark:text-wa-text-dark">Todavía no hay citas registradas</p>
              <p className="mt-1 text-xs text-wa-muted">Las que se envíen desde el formulario van a aparecer aquí.</p>
            </>
          ) : (
            <>
              <p className="mt-3 text-sm font-medium text-wa-text dark:text-wa-text-dark">Ningún resultado con estos filtros</p>
              <p className="mt-1 text-xs text-wa-muted">Prueba a cambiar la búsqueda o habilitar más estados.</p>
            </>
          )}
        </div>
      ) : (
        <>
        <div ref={listRef} className="scroll-mt-4 space-y-3">
          {pagination.pageItems.map(item => (
            <article key={item.id} className={`rounded-xl border border-wa-border bg-white p-4 shadow-sm dark:border-wa-border-dark dark:bg-wa-panel-dark ${item.dismissed_at ? 'opacity-75' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${APPOINTMENT_STATUS_COLORS[item.status]}`}>{APPOINTMENT_STATUS_LABELS[item.status]}</span>
                    {item.test_mode && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                        <FlaskConical className="h-3 w-3" /> Prueba
                      </span>
                    )}
                    {item.dismissed_at && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-wa-field px-2 py-0.5 text-[10px] font-semibold text-wa-muted dark:bg-wa-field-dark dark:text-wa-muted-dark">
                        <ArchiveX className="h-3 w-3" /> Desestimada
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1 truncate text-base font-semibold text-wa-text dark:text-white">{item.nombre_completo}</h2>
                  <p className="mt-0.5 text-sm text-wa-muted dark:text-wa-muted-dark">
                    {item.tratamiento}{item.detalle ? ` · ${item.detalle}` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right text-sm">
                  <p className="font-medium text-wa-text dark:text-wa-text-dark">{formatFecha(item.fecha)}</p>
                  <p className="text-wa-muted dark:text-wa-muted-dark">{item.hora}</p>
                </div>
              </div>

              {item.dismissed_at && (
                <p className="mt-2 rounded-lg bg-wa-field px-3 py-1.5 text-xs text-wa-muted dark:bg-wa-field-dark dark:text-wa-muted-dark">
                  No cuenta en el panel ni en las ventas. Desestimada{item.dismissed_by_name ? ` por ${item.dismissed_by_name}` : ''} · {formatDateTime(item.dismissed_at)}
                  {item.dismissed_reason ? ` · ${item.dismissed_reason}` : ''}
                </p>
              )}

              {item.message && (
                <p className="mt-2 rounded-lg bg-wa-field px-3 py-1.5 text-xs text-wa-muted dark:bg-wa-field-dark dark:text-wa-muted-dark">{item.message}</p>
              )}

              {item.calendar_sync_error && (
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
                  {item.calendar_sync_error}
                </p>
              )}
              {syncCalendar.isError && syncCalendar.variables === item.id && (
                <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
                  {extractErrorMessage(syncCalendar.error)}
                </p>
              )}

              <AppointmentNotices
                notices={item.notices ?? []}
                leadId={item.lead_id}
                onRetry={can(me, 'appointments.edit') && !item.test_mode ? () => retryNotices.mutate(item.id) : undefined}
                retrying={retryNotices.isPending && retryNotices.variables === item.id}
                retryError={retryNotices.isError && retryNotices.variables === item.id ? extractErrorMessage(retryNotices.error) : null}
              />

              {Object.keys(item.custom_fields).length > 0 && (
                <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-wa-muted">
                  {Object.entries(item.custom_fields).map(([key, value]) => <div key={key}><dt className="inline font-medium">{key}: </dt><dd className="inline">{typeof value === 'boolean' ? value ? 'Sí' : 'No' : String(value)}</dd></div>)}
                </dl>
              )}

              <footer className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-wa-border pt-3 text-[11px] text-wa-muted dark:border-wa-border-dark dark:text-wa-muted-dark">
                <span className="font-medium text-wa-text dark:text-wa-text-dark">{item.vendedor}</span>
                <span>{item.duration_minutes} min</span>
                {item.adelanto > 0 && <span>Pago: S/{item.adelanto.toFixed(2)}</span>}
                {item.comprobante_url && (
                  <a href={resolveMediaUrl(item.comprobante_url) ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-wa-primary-strong hover:bg-green-50 dark:text-wa-primary dark:hover:bg-green-950/30">
                    <ReceiptText className="h-3.5 w-3.5" /> Ver comprobante
                  </a>
                )}
                {item.calendar_sync_status === 'error' && <span className="text-amber-700 dark:text-amber-300">Google Calendar pendiente</span>}
                {item.calendar_event_missing_at && !item.dismissed_at && <span className="font-medium text-amber-700 dark:text-amber-300">Borrada del calendario: sin recordatorios</span>}
                <span>Registrado por {item.created_by_name} · {formatDateTime(item.created_at)}</span>
                {!item.test_mode && !item.dismissed_at && (item.calendar_sync_status !== 'synced' || item.calendar_event_missing_at) && calendarConnected && (
                  <button
                    type="button"
                    onClick={() => syncCalendar.mutate(item.id)}
                    disabled={syncCalendar.isPending}
                    className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-wa-primary-strong hover:bg-green-50 disabled:opacity-50 dark:text-wa-primary dark:hover:bg-green-950/30"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncCalendar.isPending && syncCalendar.variables === item.id ? 'animate-spin' : ''}`} />
                    Sincronizar Calendar
                  </button>
                )}
                {item.event_link && (
                  <a href={item.event_link} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-wa-primary-strong hover:bg-green-50 dark:text-wa-primary dark:hover:bg-green-950/30">
                    <ExternalLink className="h-3.5 w-3.5" /> Ver en Calendar
                  </a>
                )}
                {can(me, 'appointments.manage') && !item.test_mode && <AppointmentDismissAction item={item} />}
              </footer>
            </article>
          ))}
        </div>
        <div className="mt-4 overflow-hidden rounded-xl border border-wa-border dark:border-wa-border-dark">
          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            noun={{ one: 'cita', many: 'citas' }}
            onPageChange={changePage}
            onPageSizeChange={pagination.setPageSize}
          />
        </div>
        </>
      )}
    </div>
  )
}
