import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * Un día del hilo. Cuando queda fuera de pantalla el navegador deja de
 * maquetarlo y pintarlo (`content-visibility: auto`), sin desmontarlo.
 *
 * Por qué así y no una lista virtual: cada "Cargar mensajes anteriores" suma
 * una página que nunca se desmontaba, y con varias el scroll y el compositor
 * se trababan en celulares de gama media (auditoría 11, P3). Sacar del DOM lo
 * que no se ve rompería lo que se apoya en que el mensaje exista: el salto a
 * una cita o a un resultado de búsqueda (`querySelector`), la compensación al
 * cargar historial y el re-anclado mientras asienta la media.
 *
 * La altura de reserva es la real, medida en el primer render: con un
 * estimado, al volver a pintarse un día de arriba el contenido saltaría, y
 * Safari no tiene `overflow-anchor` que lo compense. `auto` hace que el
 * navegador recuerde después la última altura pintada.
 */
export function DaySection({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(null)

  useLayoutEffect(() => {
    const measured = ref.current?.offsetHeight ?? 0
    // jsdom (y una sección vacía) miden 0: sin altura real no se contiene.
    if (measured > 0) setHeight(measured)
  }, [])

  return (
    // La sección acota el sticky del chip del día: sin este contenedor todos
    // los chips se apilarían pegados arriba en vez de reemplazarse.
    <div
      ref={ref}
      className="flex flex-col"
      data-day-section=""
      style={height ? { contentVisibility: 'auto', containIntrinsicSize: `auto ${height}px` } : undefined}
    >
      {children}
    </div>
  )
}
