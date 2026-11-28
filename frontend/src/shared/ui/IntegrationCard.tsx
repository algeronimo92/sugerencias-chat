import { ChevronDown, type LucideIcon } from 'lucide-react'
import { createContext, useContext, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { Badge } from './Badge'
import { Button } from './Button'
import { INTEGRATION_STATES as STATES, type IntegrationState } from './integrationState'

export type { IntegrationState } from './integrationState'

/** El icono del estado con su color: la forma ya distingue cada estado sin el color. */
export function IntegrationStateIcon({ state, className = 'h-3.5 w-3.5' }: { state: IntegrationState; className?: string }) {
  const meta = STATES[state]
  const Icon = meta.icon
  return <Icon className={`${className} shrink-0 ${meta.tone} ${meta.spin ? 'animate-spin motion-reduce:animate-none' : ''}`} strokeWidth={1.75} aria-hidden="true" />
}

export function IntegrationStatusBadge({ state, label }: { state: IntegrationState; label?: string }) {
  const meta = STATES[state]
  const Icon = meta.icon
  return (
    <Badge variant={meta.variant} size="md" aria-live="polite">
      <Icon className={`h-3 w-3 ${meta.spin ? 'animate-spin' : ''}`} aria-hidden="true" />
      {label ?? meta.label}
    </Badge>
  )
}

interface CardsContext {
  /** Las conectadas se muestran plegadas: solo cabecera y "Gestionar". */
  collapseConnected: boolean
  /** Ancla con la que se llegó (`#erp`): esa tarjeta se abre aunque esté conectada. */
  target: string | null
  /** Cambia en cada navegación: volver a elegir la misma ancla la abre de nuevo. */
  targetKey?: string
  /** Para que la página repita el estado de cada tarjeta (índice) sin recalcularlo. */
  onState?: (id: string, state: IntegrationState) => void
  /** h3 cuando la página agrupa las tarjetas bajo un h2 de grupo; h2 por defecto. */
  headingLevel?: 2 | 3
}

const IntegrationCardsContext = createContext<CardsContext | null>(null)

/**
 * Lo que una página de tarjetas (Integraciones) le pide a todas a la vez. Sin
 * este proveedor la tarjeta se comporta como siempre: abierta. Así Catálogos,
 * el panel de plataforma y Avisos y recordatorios no cambian.
 */
export function IntegrationCardsProvider({ value, children }: { value: CardsContext; children: ReactNode }) {
  return <IntegrationCardsContext.Provider value={value}>{children}</IntegrationCardsContext.Provider>
}

interface Props {
  /** Ancla (`#whatsapp`) y base de los ids accesibles. */
  id: string
  /** Un icono de lucide o una marca de `BrandMarks`: cualquier componente con `className`. */
  icon: LucideIcon | ComponentType<{ className?: string }>
  title: string
  description?: string
  state: IntegrationState
  stateLabel?: string
  /** Una sola acción primaria por tarjeta; el resto secundarias o ghost. */
  actions?: ReactNode
  /** Primer uso: solo la tarjeta por la que conviene empezar se resalta. */
  highlight?: boolean
  children?: ReactNode
}

function borderFor(state: IntegrationState, highlight: boolean) {
  if (highlight) return 'border-accent'
  return state === 'unconfigured' ? 'border-dashed border-line' : 'border-line'
}

/**
 * Si la tarjeta se pliega y si está abierta. Una conectada ya no pide nada:
 * plegada, la página se recorre de un vistazo. Lo que falta configurar o
 * falló queda abierto, que es lo que hay que hacer.
 */
function useCardDisclosure(id: string, state: IntegrationState, hasChildren: boolean) {
  const cards = useContext(IntegrationCardsContext)
  const onState = cards?.onState
  useEffect(() => { onState?.(id, state) }, [onState, id, state])

  const collapsible = Boolean(cards?.collapseConnected) && state === 'connected' && hasChildren
  const [expanded, setExpanded] = useState(false)
  // Entrar con ancla a una plegada la abre (ajuste durante el render, no en un
  // efecto: así no se dibuja un cuadro plegado antes de abrirse).
  const marker = cards?.target === id ? (cards.targetKey ?? id) : null
  const [seenMarker, setSeenMarker] = useState<string | null>(null)
  if (marker !== seenMarker) {
    setSeenMarker(marker)
    if (marker) setExpanded(true)
  }
  return {
    collapsible,
    open: !collapsible || expanded,
    expanded,
    setExpanded,
    Heading: cards?.headingLevel === 3 ? 'h3' as const : 'h2' as const,
  }
}

function CardToggle({ open, contentId, title, onToggle }: { open: boolean; contentId: string; title: string; onToggle: () => void }) {
  const verb = open ? 'Ocultar' : 'Gestionar'
  return (
    <Button
      variant="secondary"
      size="sm"
      className="h-11 sm:h-9"
      aria-expanded={open}
      aria-controls={contentId}
      aria-label={`${verb} ${title}`}
      onClick={onToggle}
    >
      {verb}
      <ChevronDown className={`h-4 w-4 transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} strokeWidth={1.75} aria-hidden="true" />
    </Button>
  )
}

/**
 * Tarjeta de una conexión con un servicio externo. Es tonta: el estado y las
 * acciones los decide quien la usa. Misma superficie que CatalogPanel para
 * que Integraciones y Catálogos se lean como la misma familia de pantallas.
 */
export function IntegrationCard({ id, icon: Icon, title, description, state, stateLabel, actions, highlight = false, children }: Props) {
  const headingId = `${id}-title`
  const contentId = `${id}-content`
  const { collapsible, open, expanded, setExpanded, Heading } = useCardDisclosure(id, state, Boolean(children))
  const folded = collapsible && !open
  const showActions = open && Boolean(actions)
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={`scroll-mt-20 rounded-xl border bg-surface p-4 sm:p-5 ${borderFor(state, highlight)}`}
    >
      <div className={`flex gap-3 ${folded ? 'items-center justify-between' : 'flex-col sm:flex-row sm:items-start sm:justify-between'}`}>
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-subtle">
            <Icon className="h-6 w-6 text-fg" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Heading id={headingId} tabIndex={-1} className="text-base font-semibold text-fg outline-none">{title}</Heading>
              <IntegrationStatusBadge state={state} label={stateLabel} />
            </div>
            {open && description && <p className="mt-0.5 text-sm leading-6 text-fg-muted">{description}</p>}
          </div>
        </div>
        {(collapsible || showActions) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {showActions && actions}
            {collapsible && <CardToggle open={open} contentId={contentId} title={title} onToggle={() => setExpanded(value => !value)} />}
          </div>
        )}
      </div>
      {/* Plegada sigue montada (`hidden`): lo que se estaba escribiendo y los
          diálogos de las acciones no se pierden. Tocar algo adentro la deja
          abierta: si se conecta mientras se configura, no se cierra en la cara. */}
      {children && (
        <div id={contentId} hidden={!open} className="mt-4" onFocusCapture={() => { if (!expanded) setExpanded(true) }}>
          {children}
        </div>
      )}
    </section>
  )
}

/** Sección plegable dentro de una tarjeta (ajustes que se tocan una vez). */
export function IntegrationDisclosure({ id, title, open, onToggle, children }: { id: string; title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
        className="flex min-h-11 w-full items-center justify-between px-3 text-left text-sm font-medium text-fg outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
      >
        {title}
        <ChevronDown className={`h-4 w-4 text-fg-muted transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && <div id={id} className="border-t border-line p-3">{children}</div>}
    </div>
  )
}
