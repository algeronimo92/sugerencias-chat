import type { Chat } from '../../leads/types'
import { renderTemplate } from '../../templates/public/templates'
import type { MessageTemplate } from '../../templates/types'

/** Las plantillas que coinciden con el atajo `/` que se está escribiendo. */
export function SlashSuggestions({ chat, suggestions, activeIndex, onSelect, onHover }: {
  chat: Chat
  suggestions: MessageTemplate[]
  activeIndex: number
  onSelect: (template: MessageTemplate) => void
  onHover: (index: number) => void
}) {
  if (!suggestions.length) return null
  return (
    <div className="absolute bottom-full left-0 z-30 mb-2 w-80 max-w-[90vw] rounded-xl border border-wa-border bg-white p-1 shadow-xl dark:border-wa-border-dark dark:bg-wa-head-dark">
      {suggestions.map((template, i) => (
        <button
          key={template.id}
          type="button"
          // Sin esto el textarea pierde el foco antes del click.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onSelect(template)}
          onMouseEnter={() => onHover(i)}
          className={`block w-full rounded-lg px-3 py-2 text-left ${
            i === activeIndex ? 'bg-wa-active dark:bg-wa-active-dark' : 'hover:bg-wa-hover dark:hover:bg-wa-hover-dark'
          }`}
        >
          <p className="text-sm font-medium text-wa-text dark:text-wa-text-dark">/{template.shortcut}</p>
          <p className="truncate text-xs text-wa-muted dark:text-wa-muted-dark">{renderTemplate(template, chat)}</p>
        </button>
      ))}
      <p className="border-t border-wa-border px-3 pt-1.5 text-[10px] text-wa-muted dark:border-wa-border-dark dark:text-wa-muted-dark">
        ↑↓ para navegar · Enter para insertar · Esc para cerrar
      </p>
    </div>
  )
}
