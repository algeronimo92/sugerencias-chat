import { lazy, Suspense } from 'react'
import { Link } from 'react-router-dom'
import { IntegrationCardsProvider } from '../shared/ui/IntegrationCard'
import { Skeleton } from '../shared/ui/Skeleton'

// Las tarjetas son de citas, una feature de capa superior a platform (dueña
// de Configuración): se arman acá y la página las recibe como sección.
const NoticeCard = lazy(() =>
  import('../features/appointments/public/NoticeCard').then(module => ({ default: module.NoticeCard })),
)
const NoticeSenderCard = lazy(() =>
  import('../features/appointments/public/NoticeCard').then(module => ({ default: module.NoticeSenderCard })),
)
const ReminderCard = lazy(() =>
  import('../features/appointments/public/NoticeCard').then(module => ({ default: module.ReminderCard })),
)

// Dentro de la sección los títulos de tarjeta van debajo del h2: h3. Abiertas
// siempre: acá se viene a cambiar el texto de un aviso, no a revisar estados.
const CARDS = { collapseConnected: false, target: null, headingLevel: 3 } as const

function CardsFallback() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Cargando avisos y recordatorios">
      {[0, 1, 2, 3].map(index => (
        <div key={index} className="flex items-start gap-3 rounded-xl border border-line bg-surface p-4 sm:p-5">
          <Skeleton className="h-10 w-10 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-80 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Sección «Avisos y recordatorios» de Configuración. Vivía en Integraciones,
 * pero no conecta ningún servicio: decide qué le escribe el CRM al paciente y
 * al equipo alrededor de una cita, y se ajusta como el resto del negocio.
 * Orden de dependencia: desde qué número salen, los dos avisos al guardar la
 * cita y los recordatorios previos.
 */
export function AppointmentNoticesSettings() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="w-full max-w-3xl space-y-4 px-4 py-6 md:px-8">
        <div>
          <h2 className="text-base font-semibold text-fg">Avisos y recordatorios</h2>
          <p className="mt-1 text-sm text-fg-muted">
            Lo que el CRM le escribe por WhatsApp al paciente y al equipo cuando se guarda una cita y antes de que llegue.
            Los recordatorios leen las citas de{' '}
            <Link to="/integraciones#calendario" className="font-semibold text-accent-strong underline">Google Calendar</Link>,
            que se conecta en Integraciones.
          </p>
        </div>
        <IntegrationCardsProvider value={CARDS}>
          <Suspense fallback={<CardsFallback />}>
            <NoticeSenderCard />
            <NoticeCard audience="client" />
            <NoticeCard audience="staff" />
            <ReminderCard />
          </Suspense>
        </IntegrationCardsProvider>
      </div>
    </div>
  )
}
