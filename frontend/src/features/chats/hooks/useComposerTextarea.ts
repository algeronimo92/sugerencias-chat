import { useLayoutEffect, useRef } from 'react'

const COMPOSER_MAX_HEIGHT = 128

/** El cuadro de texto del compositor: crece con el contenido y deja insertar
 *  emojis donde estaba el cursor. */
export function useComposerTextarea(draft: string, setDraft: (update: (current: string) => string) => void) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // Posición del cursor después de insertar un emoji. El textarea es
  // controlado, así que no se puede mover el caret en el mismo tick: el efecto
  // de abajo lo restaura una vez que React comiteó el nuevo borrador.
  const caretRef = useRef<number | null>(null)

  function insertEmoji(emoji: string) {
    const el = textareaRef.current
    const start = el ? el.selectionStart : caretRef.current ?? draft.length
    const end = el ? el.selectionEnd : start
    caretRef.current = start + emoji.length
    setDraft((current) => current.slice(0, start) + emoji + current.slice(end))
  }

  useLayoutEffect(() => {
    if (caretRef.current == null) return
    const el = textareaRef.current
    if (el) {
      el.focus()
      el.setSelectionRange(caretRef.current, caretRef.current)
    }
    caretRef.current = null
  }, [draft])

  // `rows={1}` conserva el compositor compacto cuando está vacío. A medida
  // que entra texto (también al insertar una plantilla) se adapta al contenido
  // hasta el límite; recién entonces aparece el scroll interno.
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT)}px`
    el.style.overflowY = el.scrollHeight > COMPOSER_MAX_HEIGHT ? 'auto' : 'hidden'
  }, [draft])

  return { textareaRef, insertEmoji, focus: () => textareaRef.current?.focus() }
}
