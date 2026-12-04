/** Formato que espera un <input type="datetime-local">: hora local, sin zona.
 * El viaje de vuelta es `new Date(valor).toISOString()`, que reinterpreta esa
 * hora local en UTC para el timestamptz del backend. */
export function toLocalInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Fecha local en 'YYYY-MM-DD' desplazada `days` días (negativo = pasado).
 *  Local y no UTC a propósito: el backend interpreta el rango en la timezone
 *  de negocio, así que "hoy" tiene que ser el hoy del usuario. */
export function isoDateOffset(days: number) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function todayISODate() {
  return isoDateOffset(0)
}

/** Idioma de las fechas que ve el usuario. Antes convivían `es-AR` (el chat,
 * en 24 h) y `es-PE` (el resto, en 12 h con cero adelante): la lista de chats
 * decía 14:05 y el panel del lead de al lado, 02:05 p. m. */
export const APP_LOCALE = 'es-PE'

/** Hora en 12 h sin cero adelante, «2:05 p. m.» (decisión del usuario,
 * 2026-12-04). Se esparce en cualquier formato que lleve hora. */
export const CLOCK: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true }

export function formatClockTime(value: string | number | Date): string {
  return new Date(value).toLocaleTimeString(APP_LOCALE, CLOCK)
}

/** Fecha completa con hora, «4 dic. 2026, 2:05 p. m.». */
export function formatDateTime(value: string | number | Date): string {
  return new Date(value).toLocaleString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric', ...CLOCK })
}
