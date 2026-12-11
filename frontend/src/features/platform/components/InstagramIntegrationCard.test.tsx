import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InstagramIntegrationCard } from './InstagramIntegrationCard'

const state = vi.hoisted(() => ({
  status: { connected: false, username: null as string | null } as { connected: boolean; username: string | null },
  configured: true,
  start: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
}))

vi.mock('../hooks/useInstagram', () => ({
  useInstagramStatus: () => ({ data: state.status, isError: false }),
  useConnectInstagram: () => ({ mutate: state.connect, isPending: false }),
  useDisconnectInstagram: () => ({ mutate: state.disconnect, isPending: false }),
  useInstagramLogin: () => ({
    loading: false, configured: state.configured, ready: true, start: state.start, error: null, setError: vi.fn(),
  }),
}))

describe('InstagramIntegrationCard', () => {
  beforeEach(() => {
    state.status = { connected: false, username: null }
    state.configured = true
    state.start.mockReset()
    state.disconnect.mockReset()
  })

  it('ofrece conectar la cuenta y abre el login de Meta', async () => {
    render(<InstagramIntegrationCard />)

    await userEvent.click(screen.getByRole('button', { name: 'Conectar Instagram' }))

    expect(state.start).toHaveBeenCalledOnce()
  })

  it('avisa que falta la configuración de la plataforma y no ofrece el botón', () => {
    state.configured = false

    render(<InstagramIntegrationCard />)

    expect(screen.getByText(/no configuró el Configuration ID de Instagram/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Conectar Instagram' })).not.toBeInTheDocument()
  })

  it('conectada, dice la cuenta y pide confirmar antes de desconectar', async () => {
    state.status = { connected: true, username: 'dermicapro' }

    render(<InstagramIntegrationCard />)

    expect(screen.getByText(/Los mensajes directos de @dermicapro llegan a los chats/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Desconectar' }))
    expect(state.disconnect).not.toHaveBeenCalled()
    const confirm = screen.getByRole('group', { name: 'Confirmar desconexión' })
    await userEvent.click(confirm.querySelector('button') as HTMLButtonElement)
    expect(state.disconnect).toHaveBeenCalledOnce()
  })
})
