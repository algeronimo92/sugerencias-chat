/** Reglas del botón "Registrar" del chat, sin React: qué parte del nombre
 *  de WhatsApp va a cada campo y qué acepta cada uno. */

import type { Chat, LeadRegisterInput } from '../types'

/** Un lead está registrado cuando tiene apellidos: es el único dato que el
 *  registro exige y que WhatsApp nunca trae. Decide qué botón ve el vendedor
 *  en la cabecera y en qué paso arranca el panel. */
export function isRegistered(chat: Pick<Chat, 'apellidos'>): boolean {
  return Boolean(chat.apellidos?.trim())
}

export type RegistrationErrors = Partial<Record<keyof LeadRegisterInput, string>>

const DNI_RE = /^\d{0,12}$/
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** Qué parte del nombre que trajo WhatsApp va a "nombres": si ya hay
 *  apellidos registrados y el nombre termina en ellos, lo que queda al
 *  quitarlos; si no, todo el nombre. */
export function splitName(name: string | null, apellidos: string | null): { nombres: string; apellidos: string } {
  const full = (name ?? '').trim()
  const last = (apellidos ?? '').trim()
  if (last && full.toLowerCase().endsWith(last.toLowerCase())) {
    return { nombres: full.slice(0, full.length - last.length).trim(), apellidos: last }
  }
  return { nombres: full, apellidos: last }
}

/** Las mismas reglas que el backend (LeadRegister): acá para decirlas al
 *  lado del campo, no en un error genérico al guardar. */
export function validateRegistration(values: LeadRegisterInput): RegistrationErrors {
  const errors: RegistrationErrors = {}
  if (!values.nombres.trim()) errors.nombres = 'Escribe los nombres.'
  if (!values.apellidos.trim()) errors.apellidos = 'Escribe los apellidos.'
  const dni = (values.dni ?? '').trim()
  if (dni && !DNI_RE.test(dni)) errors.dni = 'Solo dígitos (DNI: 8).'
  const email = (values.email ?? '').trim()
  if (email && !EMAIL_RE.test(email)) errors.email = 'No parece un correo.'
  return errors
}
