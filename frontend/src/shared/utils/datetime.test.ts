import { describe, expect, it } from 'vitest'
import { APP_LOCALE, CLOCK, formatClockTime } from './datetime'

// Intl separa «p. m.» con espacios duros: se comparan como espacios comunes.
const plain = (text: string) => text.replace(/\s/g, ' ')

describe('formato de hora de la app', () => {
  it('usa 12 h sin cero adelante', () => {
    expect(plain(formatClockTime(new Date(2026, 0, 5, 14, 5)))).toBe('2:05 p. m.')
    expect(plain(formatClockTime(new Date(2026, 0, 5, 9, 7)))).toBe('9:07 a. m.')
  })

  it('lleva la misma hora dentro de una fecha', () => {
    const text = new Date(2026, 0, 5, 14, 5).toLocaleString(APP_LOCALE, { day: 'numeric', month: 'short', ...CLOCK })
    expect(plain(text)).toBe('5 ene., 2:05 p. m.')
  })
})
