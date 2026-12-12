import { ArrowLeft, Check, X, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { DialogPrimitive } from '../../../shared/ui/Dialog'
import { cn } from '../../../shared/utils/cn'

export type PanelStep = 'register' | 'appointment'

const iconButtonClass = 'rounded-lg p-1.5 hover:bg-subtle'

interface HeaderProps {
  icon: LucideIcon
  title: string
  subtitle: string
  busy: boolean
  /** Con una pantalla intermedia (actualizar el lead), vuelve en vez del icono. */
  onBack?: () => void
  children?: ReactNode
}

/** Cabecera del panel "Registrar / Separar cita": icono o flecha de volver,
 *  título del paso, el lead debajo y, si viene, la fila de pasos. */
export function StepHeader({ icon: Icon, title, subtitle, busy, onBack, children }: HeaderProps) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="flex items-center gap-3 px-4 py-3">
        {onBack
          ? <button type="button" aria-label="Volver al formulario" className={iconButtonClass} onClick={onBack} disabled={busy}><ArrowLeft className="h-4 w-4" /></button>
          : <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-subtle text-accent-strong"><Icon className="h-4 w-4" /></span>}
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="font-semibold">{title}</DialogPrimitive.Title>
          <p className="truncate text-xs text-fg-muted">{subtitle}</p>
        </div>
        <DialogPrimitive.Close asChild>
          <button type="button" aria-label="Cerrar" className={iconButtonClass} disabled={busy}><X className="h-4 w-4" /></button>
        </DialogPrimitive.Close>
      </div>
      {children}
    </header>
  )
}

interface StepsProps {
  current: PanelStep
  /** El lead ya tiene sus datos: el paso 1 se marca hecho y el 2 se puede abrir. */
  registered: boolean
  onSelect: (step: PanelStep) => void
  disabled: boolean
}

/**
 * Los dos pasos del recorrido, siempre a la vista (efecto Zeigarnik: ver el
 * progreso hace terminar). Un paso se puede tocar si ya se puede ir a él: el
 * 1 siempre (corregir datos), el 2 solo con el lead registrado. El estado lo
 * dicen el número o el check y `aria-current`, no solo el color.
 */
export function Steps({ current, registered, onSelect, disabled }: StepsProps) {
  const items: { key: PanelStep; label: string; done: boolean; reachable: boolean }[] = [
    { key: 'register', label: 'Datos del paciente', done: registered, reachable: true },
    { key: 'appointment', label: 'Separar cita', done: false, reachable: registered },
  ]
  return (
    <ol aria-label="Pasos" className="flex items-center gap-1 px-3 pb-3 text-xs">
      {items.map((item, index) => {
        const active = item.key === current
        const clickable = !active && item.reachable && !disabled
        const circle = (
          <span
            className={cn(
              'flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold',
              active ? 'bg-accent-fill text-on-accent' : item.done ? 'bg-accent-soft text-accent-deep' : 'bg-subtle text-fg-muted',
            )}
            aria-hidden="true"
          >
            {item.done && !active ? <Check className="h-3 w-3" /> : index + 1}
          </span>
        )
        const label = (
          <span className={cn('font-medium', active ? 'text-fg' : 'text-fg-muted')}>
            {item.label}
            {item.done && !active && <span className="sr-only"> (listo)</span>}
          </span>
        )
        const itemClass = 'flex h-8 items-center gap-1.5 rounded-lg py-1 pr-2 pl-1'
        return (
          <li key={item.key} className="flex items-center gap-1">
            {index > 0 && <span aria-hidden="true" className="h-px w-5 bg-line" />}
            {/* Solo es botón lo que se puede tocar: el paso en curso y el que
                todavía no se alcanza son texto (sin botones deshabilitados
                que el lector anuncie sin explicar). */}
            {clickable ? (
              <button type="button" onClick={() => onSelect(item.key)} className={cn(itemClass, 'outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring')}>
                {circle}
                {label}
              </button>
            ) : (
              <span aria-current={active ? 'step' : undefined} className={itemClass}>
                {circle}
                {label}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
