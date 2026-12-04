interface Option<Key extends string> {
  key: Key
  label: string
}

/** Alterna lecturas sobre el mismo gráfico. Son botones con `aria-pressed` y no
 *  pestañas: no cambian de panel, cambian qué cuenta el que ya se ve. */
export function ReadingToggle<Key extends string>({
  label,
  options,
  value,
  onChange,
}: {
  /** Nombre accesible del grupo: qué se está eligiendo. */
  label: string
  options: Option<Key>[]
  value: Key
  onChange: (key: Key) => void
}) {
  return (
    <div role="group" aria-label={label} className="mb-3 inline-flex max-w-full flex-wrap rounded-lg border border-line bg-canvas p-1 ">
      {options.map(option => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.key === value}
          onClick={() => onChange(option.key)}
          className={`min-h-9 rounded-md px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 ${
 option.key === value
 ? 'bg-white font-semibold text-fg shadow-sm dark:bg-surface-raised dark:text-fg'
 : 'text-fg-muted hover:text-fg dark:text-fg-muted dark:hover:text-fg'
 }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
