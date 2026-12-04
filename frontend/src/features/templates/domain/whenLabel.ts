import { APP_LOCALE, formatClockTime } from '../../../shared/utils/datetime'

const DAY = 24 * 60 * 60 * 1000

function startOfDay(moment: number): number {
  const date = new Date(moment)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/**
 * Un momento dicho como lo diría una persona: «hoy a las 1:12 p. m.»,
 * «mañana a las 1:12 p. m.», «el 25 de noviembre a las 1:12 p. m.». Para avisar desde cuándo
 * Meta acepta otro cambio, donde una fecha completa cuesta más de leer.
 */
export function whenLabel(moment: number, now = Date.now()): string {
  const date = new Date(moment)
  const time = formatClockTime(date)
  const days = Math.round((startOfDay(moment) - startOfDay(now)) / DAY)
  if (days === 0) return `hoy a las ${time}`
  if (days === 1) return `mañana a las ${time}`
  if (days === -1) return `ayer a las ${time}`
  return `el ${date.toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'long' })} a las ${time}`
}
