import { ArrowRight, BellRing } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Button } from '../shared/ui/Button'
import { IntegrationCardsProvider, type IntegrationState } from '../shared/ui/IntegrationCard'
import { Skeleton } from '../shared/ui/Skeleton'
import {
  ElevenLabsIntegrationCard,
  EmailIntegrationCard,
  ErpIntegrationCard,
  GoogleCalendarIntegrationCard,
  InstagramIntegrationCard,
  WhatsappIntegrationCard,
  useIntegrationStatuses,
} from '../features/platform/public/integrations'
import { AiIntegrationCard, useAiProviders } from '../features/ai/public/aiIntegration'
import { IntegrationsIndex, type IntegrationGroup } from './IntegrationsIndex'

// El armador del evento de Calendar es de citas, una feature de capa
// superior a platform: se arma acá y la tarjeta lo recibe como prop.
const CalendarEventTemplateEditor = lazy(() =>
  import('../features/appointments/public/CalendarEventTemplateEditor').then(module => ({ default: module.CalendarEventTemplateEditor })),
)
const ErpAppointmentsSection = lazy(() =>
  import('../features/appointments/public/ErpAppointmentsSection').then(module => ({ default: module.ErpAppointmentsSection })),
)

/**
 * Grupos en orden fijo, por para qué sirve cada conexión: Mensajería primero
 * (sin WhatsApp no hay CRM), la agenda de todos los días, el catálogo que
 * cotiza la IA y la IA con su voz. El correo va con WhatsApp: los dos son
 * canales por los que el CRM escribe. Las ids son las anclas que ya usan la
 * bandeja, el onboarding y los avisos (`#whatsapp`, `#calendario`…).
 */
const GROUPS: readonly IntegrationGroup[] = [
  { id: 'mensajeria', title: 'Mensajería', items: [{ id: 'whatsapp', label: 'WhatsApp' }, { id: 'instagram', label: 'Instagram' }, { id: 'correo', label: 'Correo de envío' }] },
  { id: 'agenda', title: 'Agenda', items: [{ id: 'calendario', label: 'Google Calendar' }] },
  { id: 'catalogo', title: 'Catálogo', items: [{ id: 'erp', label: 'ERP del negocio' }] },
  { id: 'ia', title: 'Inteligencia artificial', items: [{ id: 'ia-sugerencias', label: 'Sugerencias con IA' }, { id: 'voz', label: 'Voz (ElevenLabs)' }] },
]

function Group({ group, children }: { group: IntegrationGroup; children: ReactNode }) {
  return (
    <section aria-labelledby={`grupo-${group.id}`}>
      <h2 id={`grupo-${group.id}`} className="mb-3 text-sm font-semibold text-fg-muted">{group.title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

/** Los avisos y recordatorios de cita viven en Configuración: se ajustan, no se conectan. */
function NoticesLink() {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-subtle">
          <BellRing className="h-5 w-5 text-fg" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-base font-semibold text-fg">Avisos y recordatorios de cita</p>
          <p className="mt-0.5 text-sm leading-6 text-fg-muted">Lo que le llega por WhatsApp al paciente y al equipo. Se configuran en Configuración.</p>
        </div>
      </div>
      <Button asChild variant="secondary" className="h-11 shrink-0 sm:h-9">
        <Link to="/configuracion/avisos" aria-label="Configurar avisos y recordatorios">
          Configurar
          <ArrowRight className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
        </Link>
      </Button>
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div className="mt-5 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8" aria-busy="true" aria-label="Cargando integraciones">
      <div className="flex gap-2 overflow-hidden py-2 lg:flex-col lg:py-0">
        {[0, 1, 2, 3, 4, 5].map(index => <Skeleton key={index} className="h-10 w-32 shrink-0 rounded-full lg:w-full lg:rounded-lg" />)}
      </div>
      <div className="mt-4 space-y-8 lg:mt-0">
        {GROUPS.map(group => (
          <div key={group.id} className="space-y-3">
            <Skeleton className="h-4 w-28" />
            {group.items.map(item => (
              <div key={item.id} className="flex items-start gap-3 rounded-xl border border-line bg-surface p-4 sm:p-5">
                <Skeleton className="h-10 w-10 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-80 max-w-full" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * Conexiones con servicios externos, agrupadas y con un índice para saltar a
 * cada una. Las conectadas se muestran plegadas (cabecera y "Gestionar"): lo
 * que pide atención es lo que queda abierto. El chip de cada tarjeta ya dice
 * el estado; reordenar por estado solo desorientaría.
 */
export function IntegrationsPage() {
  const { hash, key } = useLocation()
  const target = hash ? hash.slice(1) : null
  const scroller = useRef<HTMLDivElement>(null)
  const platformStatuses = useIntegrationStatuses()
  // El asistente IA es de una feature de capa superior a platform: su estado
  // se suma acá, en la composición.
  const ai = useAiProviders()
  const aiConnected = Boolean(ai.data?.ready)
  const statuses = {
    loading: platformStatuses.loading || ai.isLoading,
    count: platformStatuses.count + (aiConnected ? 1 : 0),
    total: platformStatuses.total + 1,
  }

  // Cada tarjeta avisa su estado: el índice repite el mismo que su chip.
  const [states, setStates] = useState<Record<string, IntegrationState>>({})
  const onState = useCallback((id: string, state: IntegrationState) => {
    setStates(previous => (previous[id] === state ? previous : { ...previous, [id]: state }))
  }, [])
  const cards = useMemo(
    () => ({ collapseConnected: true, target, targetKey: key, headingLevel: 3 as const, onState }),
    [target, key, onState],
  )

  // Entrar con ancla (#whatsapp desde la bandeja o el onboarding, o desde el
  // índice): la tarjeta se abre y el foco aterriza en su título, para teclado
  // y lector de pantalla.
  useEffect(() => {
    if (!target) return
    const id = `${target}-title`
    const timer = window.setTimeout(() => {
      const heading = document.getElementById(id)
      heading?.scrollIntoView({ block: 'start' })
      heading?.focus()
    }, 50)
    return () => window.clearTimeout(timer)
  }, [target, key, statuses.loading])

  const summary = statuses.loading
    ? 'Comprobando conexiones…'
    : statuses.count === 0
      ? 'Ninguna conectada todavía. Empieza por WhatsApp.'
      : `${statuses.count} de ${statuses.total} conectadas`

  const [messaging, agenda, catalog, intelligence] = GROUPS as [IntegrationGroup, IntegrationGroup, IntegrationGroup, IntegrationGroup]

  return (
    <div ref={scroller} className="h-full overflow-x-hidden overflow-y-auto bg-canvas">
      <main className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Integraciones</h1>
          <p aria-live="polite" className="mt-1.5 text-sm text-fg-muted">{summary}</p>
        </header>

        {statuses.loading ? (
          <LoadingSkeleton />
        ) : (
          <div className="mt-5 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-8">
            <IntegrationsIndex groups={GROUPS} states={states} scroller={scroller} hashTarget={target} />
            <IntegrationCardsProvider value={cards}>
              <div className="mt-4 min-w-0 space-y-8 lg:mt-0">
                <Group group={messaging}>
                  <WhatsappIntegrationCard highlight={statuses.count === 0} />
                  <InstagramIntegrationCard />
                  <EmailIntegrationCard />
                </Group>
                <Group group={agenda}>
                  <GoogleCalendarIntegrationCard
                    eventEditor={(
                      <Suspense fallback={null}>
                        <CalendarEventTemplateEditor />
                      </Suspense>
                    )}
                  />
                  <NoticesLink />
                </Group>
                <Group group={catalog}>
                  <ErpIntegrationCard appointments={<Suspense fallback={null}><ErpAppointmentsSection /></Suspense>} />
                </Group>
                <Group group={intelligence}>
                  <AiIntegrationCard />
                  <ElevenLabsIntegrationCard />
                </Group>
              </div>
            </IntegrationCardsProvider>
          </div>
        )}
      </main>
    </div>
  )
}
