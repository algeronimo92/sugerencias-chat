import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReminderHistoryPage } from '../types'
import { ReminderHistoryModal } from './ReminderHistoryModal'

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))

vi.mock('../../../shared/http/client', () => ({ default: api }))

const failed: ReminderHistoryPage = {
  items: [{
    id: 9, offset_minutes: 1440, starts_at: '2026-12-10T20:00:00+00:00', appointment_id: 41, event_summary: 'Botox',
    recipient_name: 'Ana', status: 'failed', reason: 'Meta no respondió', delivery_status: null, created_at: '2026-12-09T20:00:00+00:00',
  }],
  total: 1,
  page: 1,
  page_size: 10,
}

function renderModal() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><ReminderHistoryModal onClose={() => {}} /></QueryClientProvider>)
}

describe('ReminderHistoryModal', () => {
  beforeEach(() => {
    api.get.mockReset()
    api.post.mockReset()
    api.get.mockResolvedValue({ data: failed })
    api.post.mockResolvedValue({ data: { status: 'sent' } })
  })

  it('filtra los fallidos y reintenta uno', async () => {
    const user = userEvent.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: 'Solo fallidos' }))
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(
      '/api/appointments/reminders/history', { params: { page: 1, page_size: expect.any(Number), status: 'failed' } },
    ))

    await user.click(await screen.findByRole('button', { name: /Reintentar ahora/ }))
    expect(api.post).toHaveBeenCalledWith('/api/appointments/reminders/9/retry')
  })
})
