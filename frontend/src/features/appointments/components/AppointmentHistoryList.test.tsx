import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AppointmentListItem } from '../queries'
import { AppointmentHistoryList } from './AppointmentHistoryList'

const mocks = vi.hoisted(() => ({ items: [] as AppointmentListItem[] }))

const idle = { isPending: false, isError: false, mutate: vi.fn() }
vi.mock('../queries', () => ({
  useAppointments: () => ({ data: mocks.items, isLoading: false, isError: false, refetch: vi.fn() }),
  useSyncAppointmentCalendar: () => idle,
  useSyncAppointmentErp: () => idle,
  useErpAppointmentsConfig: () => ({ data: { active: false } }),
  useRetryAppointmentNotices: () => idle,
}))
vi.mock('../../../shared/auth', () => ({ useMe: () => ({ data: { role: 'vendedor', permissions: [] } }) }))
vi.mock('../../platform/public/useGoogleCalendar', () => ({ useGoogleCalendarStatus: () => ({ data: { connected: true } }) }))
vi.mock('./AppointmentNotices', () => ({ AppointmentNotices: () => null }))

function appointment(id: number, nombre: string): AppointmentListItem {
  return {
    id, created_by_user_id: 1, created_by_name: 'Asesor', lead_id: null, lead_owner_name: null,
    nombre_completo: nombre, dni: '', telefono: '987654321', tratamiento: 'Consulta', detalle: '',
    fecha: '2026-12-03', hora: '10:00', vendedor: 'Asesor', adelanto: 0, duration_minutes: 30,
    custom_fields: {}, comprobante_filename: null, test_mode: false, status: 'created',
    message: null, event_link: null, calendar_event_id: null, calendar_sync_status: 'synced',
    calendar_sync_error: null, created_at: '2026-12-01T15:00:00Z',
  }
}

describe('AppointmentHistoryList: paginación', () => {
  afterEach(() => localStorage.clear())

  it('muestra las citas de a una página y vuelve a la primera al buscar', async () => {
    const user = userEvent.setup()
    mocks.items = Array.from({ length: 12 }, (_, index) => appointment(index + 1, `Paciente ${index + 1}`))
    render(<AppointmentHistoryList />)

    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(10)
    expect(screen.getByText(/1–10 de 12/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Página siguiente' }))
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Paciente 11', 'Paciente 12'])

    await user.type(screen.getByPlaceholderText(/Buscar por contacto/), 'Paciente 1')
    // "Paciente 1", "Paciente 10", "Paciente 11", "Paciente 12": desde la primera página.
    expect(screen.getByText(/1–4 de 4/)).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Paciente 1')
  })
})

describe('AppointmentHistoryList: comprobante', () => {
  it('abre el comprobante guardado y no ofrece nada si solo quedó el nombre', () => {
    mocks.items = [
      { ...appointment(1, 'Con archivo'), comprobante_filename: 'yape.png', comprobante_url: '/media/abc.png' },
      { ...appointment(2, 'Solo nombre'), comprobante_filename: 'yape.png' },
    ]
    render(<AppointmentHistoryList />)

    const [link] = screen.getAllByRole('link', { name: 'Ver comprobante' })
    expect(link.getAttribute('href')).toMatch(/\/media\/abc\.png$/)
    expect(screen.getAllByRole('link', { name: 'Ver comprobante' })).toHaveLength(1)
  })
})
