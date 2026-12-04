import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DaySection } from './DaySection'

describe('DaySection', () => {
  afterEach(() => vi.restoreAllMocks())

  it('reserva la altura real medida y deja de pintar lo que queda fuera de pantalla', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(240)
    render(<DaySection><p>Hola</p></DaySection>)

    const section = screen.getByText('Hola').parentElement as HTMLElement
    expect(section.style.contentVisibility).toBe('auto')
    expect(section.style.containIntrinsicSize).toBe('auto 240px')
  })

  it('sin una altura medible no contiene nada (no adivina un tamaño)', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(0)
    render(<DaySection><p>Hola</p></DaySection>)

    const section = screen.getByText('Hola').parentElement as HTMLElement
    expect(section.style.contentVisibility).toBe('')
  })
})
