import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { Select } from '../../../shared/ui/Input'
import { actionTypeOptions } from './actionTypeOptions'

describe('actionTypeOptions', () => {
  it('el Select ve las opciones agrupadas: envueltas en un componente quedaba vacío', () => {
    render(<Select value="change_service" aria-label="Acción" onChange={() => {}}>{actionTypeOptions()}</Select>)
    expect(screen.getByRole('combobox', { name: 'Acción' })).toHaveTextContent('Cambiar/quitar servicio de interés')
  })

  // Los botones viven en el bloque Pregunta; quien los buscaba entre las
  // formas de escribirle al cliente no los encontraba (2026-12-09).
  it('ofrece «Enviar mensaje con botones» justo debajo del mensaje de texto', async () => {
    render(<Select value="create_task" aria-label="Acción" onChange={() => {}}>{actionTypeOptions({ withButtonsMessage: true })}</Select>)
    await userEvent.click(screen.getByRole('combobox', { name: 'Acción' }))
    const labels = screen.getAllByRole('option').map(option => option.textContent)
    expect(labels.slice(0, 2)).toEqual(['Enviar mensaje de texto', 'Enviar mensaje con botones'])
  })

  it('sin pedirlo no aparece: no es una acción que se pueda guardar', async () => {
    render(<Select value="create_task" aria-label="Acción" onChange={() => {}}>{actionTypeOptions()}</Select>)
    await userEvent.click(screen.getByRole('combobox', { name: 'Acción' }))
    expect(screen.queryByRole('option', { name: 'Enviar mensaje con botones' })).toBeNull()
  })
})
