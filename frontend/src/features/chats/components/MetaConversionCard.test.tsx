import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { LeadActivity } from '../../leads/types'
import { MetaConversionCard } from './MetaConversionCard'

function activity(overrides: Partial<LeadActivity> = {}): LeadActivity {
  return {
    id: 42718,
    event_type: 'meta_conversion_sent',
    actor_type: 'system',
    actor_name: null,
    old_value: null,
    new_value: { evento: 'Lead calificado (primera imagen o video, o primera cita)' },
    metadata: null,
    created_at: '2026-12-12T15:24:31.557Z',
    ...overrides,
  }
}

describe('MetaConversionCard', () => {
  it('muestra el evento informado a Meta con su hora', () => {
    render(<MetaConversionCard activity={activity()} />)

    expect(screen.getByRole('status')).toHaveTextContent('Informado a Meta')
    expect(screen.getByRole('status')).toHaveTextContent('Lead calificado (primera imagen o video, o primera cita)')
  })

  it('agrega el monto cuando el evento lo trae', () => {
    render(<MetaConversionCard activity={activity({
      new_value: { evento: 'Compra (adelanto de la cita)', monto: 'S/ 30.00' },
    })} />)

    expect(screen.getByRole('status')).toHaveTextContent('Compra (adelanto de la cita) · S/ 30.00')
  })

  it('muestra el rechazo de Meta con su motivo', () => {
    render(<MetaConversionCard activity={activity({
      event_type: 'meta_conversion_failed',
      new_value: { evento: 'Lead registrado (desde un anuncio)', error: 'Invalid parameter: ctwa_clid' },
    })} />)

    expect(screen.getByRole('status')).toHaveTextContent('Meta rechazó el evento')
    expect(screen.getByText('Invalid parameter: ctwa_clid')).toBeInTheDocument()
  })

  it('no ocupa lugar si el historial no trae el evento', () => {
    const { container } = render(<MetaConversionCard activity={activity({ new_value: null })} />)

    expect(container).toBeEmptyDOMElement()
  })
})
