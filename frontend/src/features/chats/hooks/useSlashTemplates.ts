/**
 * Atajos `/` de plantillas en el compositor: mientras el borrador es
 * exactamente "/" + texto sin espacios, se ofrecen las plantillas cuyo atajo
 * empieza así (como en Slack o WhatsApp Business). Un espacio o texto
 * adicional lo convierte en mensaje normal.
 */

import { useEffect, useMemo, useState } from 'react'

import { useDismissiblePopover } from '../../../shared/hooks/useDismissiblePopover'
import type { Chat } from '../../leads/types'
import { renderTemplate } from '../../templates/public/templates'
import { useRecordTemplateUse, useTemplates } from '../../templates/public/useTemplates'
import type { MessageTemplate } from '../../templates/types'

export function useSlashTemplates({ chat, draft, setDraft, onSendMultimediaTemplate, focus }: {
  chat: Chat
  draft: string
  setDraft: (draft: string) => void
  onSendMultimediaTemplate: (template: MessageTemplate) => void
  focus: () => void
}) {
  const [index, setIndex] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const { data: templates = [] } = useTemplates()
  const recordTemplateUse = useRecordTemplateUse()

  useEffect(() => {
    setIndex(0)
    setDismissed(false)
  }, [chat.chat_id])

  const query = useMemo(() => {
    if (dismissed) return null
    const match = /^\/(\S*)$/.exec(draft)
    return match ? match[1] : null
  }, [draft, dismissed])

  const suggestions = useMemo(() => {
    if (query === null) return []
    const lower = query.toLowerCase()
    return templates
      .filter((t) => t.template_type === 'internal' && t.shortcut?.toLowerCase().startsWith(lower))
      .sort((a, b) => Number(b.stage === chat.stage) - Number(a.stage === chat.stage))
      .slice(0, 6)
  }, [templates, query, chat.stage])
  const popoverRef = useDismissiblePopover<HTMLDivElement>(suggestions.length > 0, () => setDismissed(true))
  const activeIndex = Math.min(index, Math.max(suggestions.length - 1, 0))

  function select(template: MessageTemplate) {
    if (template.interactive_type !== 'none' || template.attachments.length) onSendMultimediaTemplate(template)
    else { setDraft(renderTemplate(template, chat)); recordTemplateUse.mutate(template.id) }
    setIndex(0)
    setDismissed(true)
    focus()
  }

  /** Flechas, Esc, Enter y Tab mientras hay sugerencias. Devuelve si la
   *  tecla era suya (para que el compositor no la procese también). */
  function handleKey(e: React.KeyboardEvent): boolean {
    if (!suggestions.length) return false
    if (e.key === 'ArrowDown') setIndex((i) => (i + 1) % suggestions.length)
    else if (e.key === 'ArrowUp') setIndex((i) => (i - 1 + suggestions.length) % suggestions.length)
    else if (e.key === 'Escape') setDismissed(true)
    else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) select(suggestions[activeIndex])
    else return false
    e.preventDefault()
    return true
  }

  /** Escribir de nuevo reabre las sugerencias desde la primera. */
  function draftEdited() {
    setIndex(0)
    setDismissed(false)
  }

  return { suggestions, activeIndex, popoverRef, select, handleKey, draftEdited, hover: setIndex }
}
