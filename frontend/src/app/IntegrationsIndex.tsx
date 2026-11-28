import { useEffect, useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { IntegrationStateIcon } from '../shared/ui/IntegrationCard'
import { integrationStateLabel, type IntegrationState } from '../shared/ui/integrationState'

export interface IntegrationGroup {
  id: string
  title: string
  items: readonly { id: string; label: string }[]
}

/** Margen bajo el borde superior del área con scroll a partir del cual una
 *  tarjeta cuenta como "la que se está leyendo" (≈ el scroll-mt de la tarjeta). */
const READING_LINE = 96

/** Qué tarjeta se está leyendo: la última cuyo borde superior ya pasó la línea
 *  de lectura. Sin scroll (o en jsdom, sin medidas) manda el ancla. */
function useCurrentSection(ids: readonly string[], scroller: RefObject<HTMLElement | null>, fromHash: string | null) {
  const [current, setCurrent] = useState<string | null>(fromHash)
  const [seenHash, setSeenHash] = useState(fromHash)
  if (fromHash !== seenHash) {
    setSeenHash(fromHash)
    if (fromHash) setCurrent(fromHash)
  }

  useEffect(() => {
    const element = scroller.current
    if (!element) return
    let frame = 0
    const measure = () => {
      frame = 0
      const top = element.getBoundingClientRect().top + READING_LINE
      let found: string | null = null
      for (const id of ids) {
        const section = document.getElementById(id)
        if (section && section.getBoundingClientRect().top <= top) found = id
      }
      // Al fondo de la página la última tarjeta puede no llegar a la línea.
      if (element.scrollTop + element.clientHeight >= element.scrollHeight - 2) found = ids[ids.length - 1] ?? found
      setCurrent(found ?? ids[0] ?? null)
    }
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(measure) }
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      element.removeEventListener('scroll', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [ids, scroller])

  return current ?? ids[0] ?? null
}

/**
 * Índice de salto de Integraciones: columna fija a la izquierda en escritorio
 * y fila de pastillas que se desliza de costado arriba en el celular. Cada
 * entrada repite el estado de su tarjeta con icono (y texto en escritorio;
 * en el celular el texto va en el nombre accesible), nunca solo color: la
 * forma del icono ya distingue cada estado.
 */
export function IntegrationsIndex({ groups, states, scroller, hashTarget }: {
  groups: readonly IntegrationGroup[]
  states: Record<string, IntegrationState>
  scroller: RefObject<HTMLElement | null>
  hashTarget: string | null
}) {
  const [ids] = useState(() => groups.flatMap(group => group.items.map(item => item.id)))
  const current = useCurrentSection(ids, scroller, hashTarget)

  return (
    <nav
      aria-label="Índice de integraciones"
      className="sticky top-0 z-10 -mx-4 border-b border-line bg-canvas px-4 py-2 sm:-mx-6 sm:px-6 lg:top-8 lg:mx-0 lg:self-start lg:border-b-0 lg:bg-transparent lg:p-0"
    >
      <div className="flex gap-2 overflow-x-auto lg:flex-col lg:gap-5 lg:overflow-visible">
        {groups.map(group => (
          <div key={group.id} className="flex shrink-0 gap-2 lg:block">
            <p className="hidden px-3 pb-1 text-xs font-semibold text-fg-muted lg:block">{group.title}</p>
            <ul className="flex gap-2 lg:flex-col lg:gap-0.5">
              {group.items.map(item => {
                const state = states[item.id]
                const active = current === item.id
                return (
                  <li key={item.id} className="shrink-0">
                    <Link
                      to={{ hash: item.id }}
                      aria-current={active ? 'location' : undefined}
                      aria-label={state ? `${item.label}, ${integrationStateLabel(state)}` : item.label}
                      className={`flex h-10 items-center gap-2 rounded-full border px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring lg:h-auto lg:min-h-10 lg:rounded-lg lg:border-0 lg:py-1.5 ${
                        active ? 'border-line-control bg-selected font-semibold text-fg' : 'border-line bg-surface text-fg hover:bg-subtle lg:bg-transparent'
                      }`}
                    >
                      {state ? <IntegrationStateIcon state={state} /> : <span className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                      <span className="flex min-w-0 flex-col whitespace-nowrap lg:whitespace-normal">
                        <span>{item.label}</span>
                        {state && (
                          <span className="hidden text-xs font-normal text-fg-muted lg:inline">{integrationStateLabel(state)}</span>
                        )}
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  )
}
