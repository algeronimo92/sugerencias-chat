import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Plug } from 'lucide-react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { IntegrationCard, type IntegrationState } from '../shared/ui/IntegrationCard'
import { IntegrationsPage } from './IntegrationsPage'

// Cada tarjeta real se prueba en su feature: acá importa cómo la página las
// agrupa, las indexa y las pliega. Un doble por tarjeta con su id y su estado.
function stub(id: string, title: string, state: IntegrationState) {
  return function StubCard() {
    return (
      <IntegrationCard id={id} icon={Plug} title={title} state={state}>
        <p>Ajustes de {title}</p>
      </IntegrationCard>
    )
  }
}

vi.mock('../features/platform/public/integrations', () => ({
  WhatsappIntegrationCard: stub('whatsapp', 'WhatsApp', 'connected'),
  InstagramIntegrationCard: stub('instagram', 'Instagram', 'unconfigured'),
  EmailIntegrationCard: stub('correo', 'Correo de envío', 'unconfigured'),
  GoogleCalendarIntegrationCard: stub('calendario', 'Google Calendar', 'connected'),
  ErpIntegrationCard: stub('erp', 'ERP del negocio', 'error'),
  ElevenLabsIntegrationCard: stub('voz', 'ElevenLabs', 'unconfigured'),
  useIntegrationStatuses: () => ({ loading: false, count: 2, total: 4 }),
}))
vi.mock('../features/ai/public/aiIntegration', () => ({
  AiIntegrationCard: stub('ia-sugerencias', 'Sugerencias con IA', 'connected'),
  useAiProviders: () => ({ data: { ready: true }, isLoading: false }),
}))
vi.mock('../features/appointments/public/CalendarEventTemplateEditor', () => ({ CalendarEventTemplateEditor: () => null }))

function renderAt(route = '/integraciones') {
  return render(<MemoryRouter initialEntries={[route]}><IntegrationsPage /></MemoryRouter>)
}

describe('IntegrationsPage', () => {
  it('agrupa las tarjetas con subtítulos y mantiene el resumen', () => {
    renderAt()

    expect(screen.getByText('3 de 5 conectadas')).toBeInTheDocument()
    const messaging = screen.getByRole('region', { name: 'Mensajería' })
    expect(within(messaging).getByRole('heading', { level: 3, name: 'WhatsApp' })).toBeInTheDocument()
    expect(within(messaging).getByRole('heading', { level: 3, name: 'Instagram' })).toBeInTheDocument()
    expect(within(messaging).getByRole('heading', { level: 3, name: 'Correo de envío' })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Agenda' })).getByRole('heading', { name: 'Google Calendar' })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Catálogo' })).getByRole('heading', { name: 'ERP del negocio' })).toBeInTheDocument()
    const ai = screen.getByRole('region', { name: 'Inteligencia artificial' })
    expect(within(ai).getByRole('heading', { name: 'Sugerencias con IA' })).toBeInTheDocument()
    expect(within(ai).getByRole('heading', { name: 'ElevenLabs' })).toBeInTheDocument()
  })

  it('los avisos y recordatorios de cita ya no viven acá: hay un enlace a Configuración', () => {
    renderAt()

    expect(screen.queryByRole('heading', { name: 'Aviso de cita al cliente' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Configurar avisos y recordatorios' })).toHaveAttribute('href', '/configuracion/avisos')
  })

  it('el índice nombra cada integración con su estado en palabras', () => {
    renderAt()

    const index = screen.getByRole('navigation', { name: 'Índice de integraciones' })
    expect(within(index).getByRole('link', { name: 'WhatsApp, Conectado' })).toHaveAttribute('href', '/integraciones#whatsapp')
    expect(within(index).getByRole('link', { name: 'Correo de envío, Sin configurar' })).toBeInTheDocument()
    expect(within(index).getByRole('link', { name: 'ERP del negocio, Con error' })).toHaveAttribute('href', '/integraciones#erp')
    // Sin ancla, la actual es la primera.
    expect(within(index).getByRole('link', { name: 'WhatsApp, Conectado' })).toHaveAttribute('aria-current', 'location')
  })

  it('las conectadas se pliegan; lo que falta o falló queda abierto', () => {
    renderAt()

    expect(screen.getByText('Ajustes de WhatsApp')).not.toBeVisible()
    expect(screen.getByRole('button', { name: 'Gestionar WhatsApp' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Ajustes de Sugerencias con IA')).not.toBeVisible()
    expect(screen.getByText('Ajustes de Correo de envío')).toBeVisible()
    expect(screen.getByText('Ajustes de ERP del negocio')).toBeVisible()
  })

  it('entrar con ancla abre la tarjeta plegada y la marca en el índice', () => {
    renderAt('/integraciones#calendario')

    expect(screen.getByText('Ajustes de Google Calendar')).toBeVisible()
    const index = screen.getByRole('navigation', { name: 'Índice de integraciones' })
    expect(within(index).getByRole('link', { name: 'Google Calendar, Conectado' })).toHaveAttribute('aria-current', 'location')
  })

  it('elegir una conectada en el índice la abre', async () => {
    const user = userEvent.setup()
    renderAt()

    await user.click(within(screen.getByRole('navigation', { name: 'Índice de integraciones' })).getByRole('link', { name: 'Sugerencias con IA, Conectado' }))

    expect(screen.getByText('Ajustes de Sugerencias con IA')).toBeVisible()
  })
})
