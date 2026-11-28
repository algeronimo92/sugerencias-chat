import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Plug } from 'lucide-react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { IntegrationCard, IntegrationCardsProvider, type IntegrationState } from './IntegrationCard'

function Card({ state, actions }: { state: IntegrationState; actions?: ReactNode }) {
  return (
    <IntegrationCard id="erp" icon={Plug} title="ERP del negocio" description="Trae precios." state={state} actions={actions}>
      <label>URL del ERP <input /></label>
    </IntegrationCard>
  )
}

describe('IntegrationCard', () => {
  it('sin proveedor queda abierta aunque esté conectada (Catálogos, panel de plataforma)', () => {
    render(<Card state="connected" />)

    expect(screen.getByRole('textbox', { name: 'URL del ERP' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Gestionar/ })).not.toBeInTheDocument()
  })

  it('con el proveedor, la conectada se pliega a su cabecera y "Gestionar" la abre', async () => {
    const user = userEvent.setup()
    render(
      <IntegrationCardsProvider value={{ collapseConnected: true, target: null }}>
        <Card state="connected" actions={<button type="button">Desconectar</button>} />
      </IntegrationCardsProvider>,
    )

    expect(screen.getByRole('heading', { name: 'ERP del negocio' })).toBeInTheDocument()
    expect(screen.getByText('Conectado')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'URL del ERP' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Desconectar' })).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: 'Gestionar ERP del negocio' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAttribute('aria-controls', 'erp-content')
    await user.click(toggle)

    expect(screen.getByRole('textbox', { name: 'URL del ERP' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Desconectar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ocultar ERP del negocio' })).toHaveAttribute('aria-expanded', 'true')
  })

  it.each(['unconfigured', 'error', 'syncing'] as const)('%s queda abierta: es lo que hay que atender', state => {
    render(
      <IntegrationCardsProvider value={{ collapseConnected: true, target: null }}>
        <Card state={state} />
      </IntegrationCardsProvider>,
    )

    expect(screen.getByRole('textbox', { name: 'URL del ERP' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Gestionar/ })).not.toBeInTheDocument()
  })

  it('entrar con el ancla de una conectada la abre', () => {
    render(
      <IntegrationCardsProvider value={{ collapseConnected: true, target: 'erp', targetKey: 'a' }}>
        <Card state="connected" />
      </IntegrationCardsProvider>,
    )

    expect(screen.getByRole('textbox', { name: 'URL del ERP' })).toBeVisible()
  })

  it('si se conecta mientras se configura, no se cierra en la cara', async () => {
    const user = userEvent.setup()
    const value = { collapseConnected: true, target: null }
    const { rerender } = render(<IntegrationCardsProvider value={value}><Card state="unconfigured" /></IntegrationCardsProvider>)
    await user.click(screen.getByRole('textbox', { name: 'URL del ERP' }))

    rerender(<IntegrationCardsProvider value={value}><Card state="connected" /></IntegrationCardsProvider>)

    expect(screen.getByRole('textbox', { name: 'URL del ERP' })).toBeVisible()
  })

  it('avisa su estado y usa h3 cuando la página la agrupa bajo un h2', () => {
    const onState = vi.fn()
    render(
      <IntegrationCardsProvider value={{ collapseConnected: false, target: null, headingLevel: 3, onState }}>
        <Card state="error" />
      </IntegrationCardsProvider>,
    )

    expect(onState).toHaveBeenCalledWith('erp', 'error')
    expect(screen.getByRole('heading', { level: 3, name: 'ERP del negocio' })).toBeInTheDocument()
  })
})
