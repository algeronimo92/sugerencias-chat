import { CheckCircle2, ChevronDown, Circle, ListChecks, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../shared/ui/Button'
import { useDismissOnboarding, useOnboarding, type OnboardingStepKey } from '../hooks/useOnboarding'

/** Pestañas del diálogo de configuración a las que lleva un paso. */
export type OnboardingSettingsTab = 'usuarios'
export type OnboardingIntegration = 'whatsapp' | 'calendario'

type StepTarget = { settings: OnboardingSettingsTab } | { integration: OnboardingIntegration } | { path: string }

interface StepMeta {
  title: string
  description: string
  action: string
  target: StepTarget
}

const STEPS: Record<OnboardingStepKey, StepMeta> = {
  whatsapp: {
    title: 'Conectar WhatsApp',
    description: 'Vincula el número del negocio para recibir y responder chats.',
    action: 'Conectar',
    target: { integration: 'whatsapp' },
  },
  team: {
    title: 'Invitar al equipo',
    description: 'Suma a tus asesoras para repartir las conversaciones.',
    action: 'Invitar',
    target: { settings: 'usuarios' },
  },
  services: {
    title: 'Cargar servicios y precios',
    description: 'El asistente IA cotiza con este catálogo.',
    action: 'Cargar',
    target: { path: '/catalogs' },
  },
  google_calendar: {
    title: 'Conectar Google Calendar',
    description: 'Las citas agendadas se sincronizan con tu calendario.',
    action: 'Conectar',
    target: { integration: 'calendario' },
  },
  templates: {
    title: 'Revisar plantillas',
    description: 'Ajusta los mensajes rápidos que se usan con / en el chat.',
    action: 'Revisar',
    target: { path: '/templates' },
  },
}

interface Props {
  /** Solo los admins la ven: el endpoint lo exige y los pasos son de configuración. */
  enabled: boolean
  /** Ruta actual: al volver de otra pantalla (catálogos, plantillas) se reconsulta. */
  pathname: string
  onOpenSettings: (tab: OnboardingSettingsTab) => void
  onNavigate: (path: string) => void
  onOpenIntegrations: (anchor: OnboardingIntegration) => void
}

/** Barra de primeros pasos del negocio. Cada paso sale de los datos reales
 *  (GET /api/onboarding); se oculta cuando todo está hecho o el admin la
 *  descarta (vale para todo el negocio); OnboardingReopenButton la recupera. */
export function OnboardingChecklist({ enabled, pathname, onOpenSettings, onNavigate, onOpenIntegrations }: Props) {
  const { data, refetch } = useOnboarding(enabled)
  const { mutate: dismiss, isPending: dismissing } = useDismissOnboarding()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (enabled) void refetch()
  }, [enabled, pathname, refetch])

  if (!enabled || !data || data.dismissed || data.all_done) return null

  const percent = data.total ? Math.round((data.completed / data.total) * 100) : 0

  function go(target: StepTarget) {
    if ('settings' in target) onOpenSettings(target.settings)
    else if ('integration' in target) onOpenIntegrations(target.integration)
    else onNavigate(target.path)
  }

  return (
    <section
      aria-label="Primeros pasos"
      className="shrink-0 border-b border-line bg-white px-3 py-2 sm:px-5 dark:bg-surface"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-strong dark:bg-accent/15 dark:text-accent">
          <ListChecks className="h-4 w-4" aria-hidden />
        </span>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="onboarding-steps"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-fg ">
              Primeros pasos
            </span>
            <span className="block text-[11px] text-fg-muted ">
              {data.completed} de {data.total} listos
            </span>
          </span>
          <span
            role="progressbar"
            aria-label="Avance de los primeros pasos"
            aria-valuemin={0}
            aria-valuemax={data.total}
            aria-valuenow={data.completed}
            className="hidden h-1.5 w-32 overflow-hidden rounded-full bg-subtle sm:block dark:bg-surface-raised"
          >
            <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
          </span>
          <ChevronDown
            className={`ml-auto h-4 w-4 shrink-0 text-fg-muted transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden
          />
          <span className="sr-only">{open ? 'Ocultar pasos' : 'Ver pasos'}</span>
        </button>
        <button
          type="button"
          onClick={() => dismiss(undefined, {
            onSuccess: () => toast('Primeros pasos ocultos', {
              description: 'Puedes volver a verlos desde el ícono de lista en la barra superior.',
            }),
          })}
          disabled={dismissing}
          aria-label="Ocultar los primeros pasos"
          title="Ocultar"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-subtle hover:text-fg disabled:opacity-50 dark:hover:bg-surface-raised"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {open && (
        <ul id="onboarding-steps" className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {data.steps.map((step) => {
            const meta = STEPS[step.key]
            return (
              <li
                key={step.key}
                className="flex items-center gap-2.5 rounded-lg border border-line px-2.5 py-2 "
              >
                {step.done ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-accent" aria-label="Hecho" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-fg-muted " aria-label="Pendiente" />
                )}
                <span className="min-w-0 flex-1">
                  <span
                    className={`block text-xs font-medium ${step.done ? 'text-fg-muted line-through dark:text-fg-muted' : 'text-fg dark:text-fg'}`}
                  >
                    {meta.title}
                    {step.optional && <span className="ml-1 font-normal text-fg-muted ">(opcional)</span>}
                  </span>
                  <span className="block text-[11px] leading-snug text-fg-muted ">
                    {meta.description}
                  </span>
                </span>
                {!step.done && (
                  <Button size="sm" variant="secondary" onClick={() => go(meta.target)} aria-label={`${meta.action}: ${meta.title}`}>
                    {meta.action}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
