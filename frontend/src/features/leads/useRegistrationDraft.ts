import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LeadRegisterInput } from './types'

// Pausa al escribir antes de guardar: no se escribe en cada tecla.
const DRAFT_DELAY_MS = 400

export const registrationDraftKey = (chatId: string) => `registro-lead-draft:${chatId}`

interface StoredDraft { values: LeadRegisterInput; base: LeadRegisterInput }

const sameData = (a: LeadRegisterInput, b: LeadRegisterInput) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b))

/** Lo escrito, salvo que la ficha haya cambiado desde que se escribió (otro
 *  vendedor cargó el DNI, se editó el teléfono): entonces el borrador es más
 *  viejo que el lead y guardarlo pisaría lo nuevo; se descarta. */
export function loadRegistrationDraft(chatId: string, base: LeadRegisterInput): LeadRegisterInput | null {
  try {
    const raw = localStorage.getItem(registrationDraftKey(chatId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredDraft>
    if (!parsed?.values || !parsed.base || !sameData(normalize(parsed.base), base)) {
      clearRegistrationDraft(chatId)
      return null
    }
    return normalize(parsed.values)
  } catch { return null }
}

function normalize(parsed: Partial<LeadRegisterInput>): LeadRegisterInput {
  return {
    nombres: String(parsed.nombres ?? ''),
    apellidos: String(parsed.apellidos ?? ''),
    dni: String(parsed.dni ?? ''),
    email: String(parsed.email ?? ''),
    secondary_phone: String(parsed.secondary_phone ?? ''),
  }
}

function writeDraft(chatId: string, values: LeadRegisterInput, base: LeadRegisterInput): boolean {
  try {
    const stored: StoredDraft = { values, base }
    localStorage.setItem(registrationDraftKey(chatId), JSON.stringify(stored))
    return true
  } catch {
    // Sin almacenamiento (modo privado, cuota llena): el formulario sigue
    // funcionando, solo que no sobrevive a cerrar el panel.
    return false
  }
}

export function clearRegistrationDraft(chatId: string) {
  try { localStorage.removeItem(registrationDraftKey(chatId)) } catch { /* nada que borrar */ }
}

/**
 * Guarda solo lo que el vendedor escribió en "Registrar paciente", por lead:
 * si cierra el panel por error (un clic fuera, Escape, cambiar de chat), al
 * volver a abrirlo encuentra lo que había escrito. Lo prellenado no cuenta
 * como cambio: abrir el panel no deja un borrador que nadie escribió. Al
 * desmontar guarda lo pendiente, porque el cierre suele llegar antes de la
 * pausa del guardado.
 */
export function useRegistrationDraft(chatId: string, values: LeadRegisterInput, base: LeadRegisterInput, restored: boolean) {
  const [dirty, setDirty] = useState(false)
  const [hasDraft, setHasDraft] = useState(restored)
  const latest = useRef({ chatId, values, base, dirty })
  useLayoutEffect(() => {
    latest.current = { chatId, values, base, dirty }
  })

  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(() => {
      if (writeDraft(chatId, values, base)) { setDirty(false); setHasDraft(true) }
    }, DRAFT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [chatId, values, base, dirty])

  useEffect(() => () => {
    const pending = latest.current
    if (pending.dirty) writeDraft(pending.chatId, pending.values, pending.base)
  }, [])

  const markChanged = useCallback(() => setDirty(true), [])
  const clear = useCallback(() => {
    clearRegistrationDraft(chatId)
    // Lo pendiente tampoco se guarda: lo que se descartó o se registró ya no
    // es un borrador.
    latest.current = { ...latest.current, dirty: false }
    setDirty(false)
    setHasDraft(false)
  }, [chatId])

  return { hasDraft, markChanged, clear }
}
