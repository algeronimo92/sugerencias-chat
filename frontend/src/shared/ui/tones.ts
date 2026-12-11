/** Tonos semánticos compartidos por los resúmenes de las bandejas (chips
 *  contador, íconos de fila, encabezados de grupo). Vive aparte del componente
 *  para que `StatChip.tsx` solo exporte componentes. */

export type StatTone = 'neutral' | 'info' | 'success' | 'danger' | 'warning'

/** Fondo + texto del chip seleccionado. El color nunca viaja solo: cada chip
 *  lleva ícono, etiqueta y `aria-pressed`. */
export const STAT_TONE_SELECTED: Record<StatTone, string> = {
  neutral: 'border-fg-muted/50 bg-subtle text-fg dark:border-fg-muted/60 dark:bg-selected dark:text-white',
  info: 'border-info/40 bg-info-soft text-info-fg dark:border-info/50 dark:bg-info/10',
  success: 'border-accent/50 bg-accent/10 text-accent-strong dark:bg-accent/15 dark:text-accent',
  danger: 'border-danger/40 bg-danger-soft text-danger-fg',
  warning: 'border-warning/40 bg-warning-soft text-warning-fg',
}

/** Color del ícono por tono, también fuera del chip (filas, encabezados).
 *  Todos verificados a 4.5:1 o más sobre la superficie donde se usan. */
export const STAT_TONE_ICON: Record<StatTone, string> = {
  neutral: 'text-fg-muted ',
  info: 'text-info-fg',
  success: 'text-accent-strong dark:text-accent',
  danger: 'text-danger-fg',
  warning: 'text-warning-fg',
}
