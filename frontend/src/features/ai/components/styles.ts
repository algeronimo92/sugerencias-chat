/** Clases que comparten las pestañas del asistente y sus paneles. */

export const tabClass = (active: boolean) =>
  `inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-semibold outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 sm:min-h-9 ${
 active
 ? 'bg-accent/12 text-accent-strong dark:bg-accent/20 dark:text-accent'
 : 'text-fg-muted hover:bg-subtle hover:text-fg dark:text-fg-muted dark:hover:bg-surface-raised dark:hover:text-fg'
 }`

export const panelClass = 'rounded-xl border border-line bg-white p-4 sm:p-5 dark:bg-surface'
