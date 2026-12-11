import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'

const LONG_PRESS_MS = 450
const LONG_PRESS_MOVE_TOLERANCE_PX = 10

/** Mantener pulsada una fila dispara `onLongPress` sin abrirla: el click que
 * el navegador emite al soltar se descarta con `consumeSuppressedClick`. */
export function useLongPress(onLongPress: (press: { x: number; y: number; pointerType: string }) => void) {
  const longPressTimerRef = useRef<number | null>(null)
  const longPressStartRef = useRef({ x: 0, y: 0 })
  const suppressClickRef = useRef(false)

  function cancel() {
    if (longPressTimerRef.current != null) window.clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = null
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0) return
    // Un nuevo gesto puede comenzar sin que el anterior haya emitido click.
    suppressClickRef.current = false
    cancel()
    const press = { x: event.clientX, y: event.clientY, pointerType: event.pointerType }
    longPressStartRef.current = press
    longPressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = true
      onLongPress(press)
      longPressTimerRef.current = null
    }, LONG_PRESS_MS)
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const movedX = Math.abs(event.clientX - longPressStartRef.current.x)
    const movedY = Math.abs(event.clientY - longPressStartRef.current.y)
    if (movedX > LONG_PRESS_MOVE_TOLERANCE_PX || movedY > LONG_PRESS_MOVE_TOLERANCE_PX) cancel()
  }

  /** true si este click es el que sigue a un long press y hay que ignorarlo. */
  function consumeSuppressedClick(event: ReactMouseEvent<HTMLElement>): boolean {
    if (!suppressClickRef.current || event.detail === 0) return false
    event.preventDefault()
    suppressClickRef.current = false
    return true
  }

  useEffect(() => cancel, [])

  return {
    cancel,
    consumeSuppressedClick,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
    },
  }
}
