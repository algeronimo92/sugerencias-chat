/**
 * Smoke test del hilo completo.
 *
 * ChatThread se partió en cuatro (useThreadScroll, useChatTimeline,
 * ChatComposer y MessageBubble) y no había ni un test que montara el
 * componente. Esto no cubre el detalle de cada burbuja: cubre que el armado
 * siga en pie —header, mensajes propios y del cliente, cita, compositor y los
 * botones de móvil— que es lo que se rompe al mover JSX de archivo.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { Chat, LeadActivity } from '../../leads/types'
import type { Message } from '../../whatsapp/types'
import { ChatThread } from './ChatThread'

const CHAT: Chat = {
  chat_id: '7b08f4d9-855f-4718-b95f-9c021da52f77',
  phone: '51958334533',
  name: 'Ana Torres',
  // Con apellidos el lead cuenta como registrado y la cabecera ofrece
  // "Separar cita"; sin ellos ofrecería "Registrar".
  apellidos: 'Torres',
  stage: 'nuevo',
  unread_count: 0,
} as Chat

function message(overrides: Partial<Message> & { id: number }): Message {
  return {
    sender: 'cliente',
    content: 'Hola',
    sent_at: '2026-07-20T15:00:00Z',
    media_url: null,
    wa_message_id: `wa-${overrides.id}`,
    status: 'READ',
    ...overrides,
  } as Message
}

const MESSAGES: Message[] = [
  message({ id: 1, content: 'Hola, quiero información del tratamiento' }),
  message({ id: 2, sender: 'vendedor', content: 'Claro, te cuento todo' }),
  message({
    id: 3,
    sender: 'vendedor',
    content: 'Te dejo el precio',
    quoted_message_id: 1,
    quoted_sender: 'cliente',
    quoted_content: 'Hola, quiero información del tratamiento',
  }),
  message({ id: 4, message_type: 'image', media_url: '/media/resultado.jpg', content: 'Resultado' }),
]

vi.mock('../hooks/useMessages', async () => {
  const actual = await vi.importActual<typeof import('../hooks/useMessages')>('../hooks/useMessages')
  return {
    ...actual,
    useMessages: () => ({
      data: { pages: [{ items: MESSAGES }] },
      isLoading: false,
      error: null,
      fetchNextPage: vi.fn(async () => ({ isError: false })),
      hasNextPage: false,
      isFetchingNextPage: false,
    }),
    useSendMessage: () => ({ mutate: vi.fn(), retryMessage: vi.fn(), discardMessage: vi.fn(), error: null }),
    useSendAudio: () => ({ mutate: vi.fn() }),
    useSendMedia: () => ({ mutate: vi.fn() }),
    useSendLocation: () => ({ mutate: vi.fn() }),
    usePinnedMessages: () => ({ data: [] }),
    usePinMessage: () => ({ mutate: vi.fn() }),
    useUnpinMessage: () => ({ mutate: vi.fn() }),
  }
})

vi.mock('../hooks/useInternalNotes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/useInternalNotes')>()),
  useInternalNotes: () => ({ data: [] }),
  useCreateInternalNote: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}))
// El historial del lead de cada test: vacío salvo que el test ponga algo.
const leadActivity = vi.hoisted(() => ({ data: [] as LeadActivity[] }))
vi.mock('../../leads/public/useLeadMeta', () => ({ useLeadActivity: () => ({ data: leadActivity.data }) }))
vi.mock('../../auth/queries', () => ({ useMe: () => ({ data: { id: 7, role: 'vendedor', name: 'Gerson' } }) }))
// La ventana de cada test: null es un chat de WhatsApp sin consultar todavía.
const serviceWindow = vi.hoisted(() => ({ data: null as null | Record<string, unknown> }))
vi.mock('../hooks/useCustomerServiceWindow', () => ({
  useCustomerServiceWindow: () => ({ data: serviceWindow.data, isLoading: false }),
}))
vi.mock('../../templates/public/useTemplates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../templates/public/useTemplates')>()),
  useTemplates: () => ({ data: [] }),
  useRecordTemplateUse: () => ({ mutate: vi.fn() }),
  useToggleTemplateFavorite: () => ({ mutate: vi.fn() }),
}))

function wrapper({ children }: PropsWithChildren) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

function renderThread(props: Partial<Parameters<typeof ChatThread>[0]> = {}) {
  return render(<ChatThread chat={CHAT} {...props} />, { wrapper })
}

describe('ChatThread', () => {
  it('muestra el nombre del lead en el header', () => {
    renderThread()
    // El selector acota al header: el nombre también aparece dentro de la
    // cita, que lo atribuye como autor del mensaje original.
    expect(screen.getByText('Ana Torres', { selector: 'p' })).toBeInTheDocument()
  })

  it('pinta los mensajes del cliente y los propios', () => {
    renderThread()
    // Aparece dos veces: como burbuja y dentro de la cita del mensaje 3.
    expect(screen.getAllByText('Hola, quiero información del tratamiento')).toHaveLength(2)
    expect(screen.getByText('Claro, te cuento todo')).toBeInTheDocument()
    expect(screen.getByText('Te dejo el precio')).toBeInTheDocument()
  })

  it('intercala en el hilo el evento informado a Meta, pero no el resto del historial', () => {
    leadActivity.data = [
      {
        id: 1, event_type: 'tag_added', actor_type: 'system', actor_name: null, old_value: null,
        new_value: { tag: { id: 22, name: 'Envió foto', color: '#16a34a' } }, metadata: null, created_at: '2026-12-12T15:24:33Z',
      },
      {
        id: 2, event_type: 'meta_conversion_sent', actor_type: 'system', actor_name: null, old_value: null,
        new_value: { evento: 'Lead calificado (primera imagen o video, o primera cita)' }, metadata: null, created_at: '2026-12-12T15:24:31Z',
      },
    ]
    try {
      renderThread()
      expect(screen.getByText('Informado a Meta')).toBeInTheDocument()
      expect(screen.getByText(/Lead calificado/)).toBeInTheDocument()
      expect(screen.queryByText(/Envió foto/)).not.toBeInTheDocument()
    } finally {
      leadActivity.data = []
    }
  })

  it('muestra la cita de un mensaje que responde a otro', () => {
    renderThread()
    // El recuadro de la cita repite el texto del original, atribuido al cliente.
    const quote = screen.getByTitle('Ir al mensaje original')
    expect(quote).toHaveTextContent('Ana Torres')
    expect(quote).toHaveTextContent('Hola, quiero información del tratamiento')
  })

  it('deja escribir un mensaje y ofrece enviarlo', async () => {
    const user = userEvent.setup()
    renderThread()

    const textarea = screen.getByPlaceholderText(/Escribe un mensaje/)
    expect(screen.queryByLabelText('Enviar mensaje')).not.toBeInTheDocument()

    await user.type(textarea, 'Gracias')

    expect(textarea).toHaveValue('Gracias')
    expect(screen.getByLabelText('Enviar mensaje')).toBeInTheDocument()
  })

  it('adapta el compositor al contenido hasta un máximo y luego activa el scroll', () => {
    renderThread()
    const textarea = screen.getByPlaceholderText(/Escribe un mensaje/) as HTMLTextAreaElement

    Object.defineProperty(textarea, 'scrollHeight', { value: 84, configurable: true })
    fireEvent.change(textarea, { target: { value: 'Una plantilla de varias líneas' } })
    expect(textarea.style.height).toBe('84px')
    expect(textarea.style.overflowY).toBe('hidden')

    Object.defineProperty(textarea, 'scrollHeight', { value: 240, configurable: true })
    fireEvent.change(textarea, { target: { value: 'Una plantilla mucho más extensa' } })
    expect(textarea.style.height).toBe('128px')
    expect(textarea.style.overflowY).toBe('auto')
  })

  it('al responder una burbuja, la cita aparece en el compositor y se puede cancelar', async () => {
    const user = userEvent.setup()
    renderThread()

    // Cada mensaje citable ofrece su botón de responder.
    const replyButtons = screen.getAllByLabelText('Responder a este mensaje')
    await user.click(replyButtons[0])

    const cancel = screen.getByLabelText('Cancelar respuesta')
    expect(cancel).toBeInTheDocument()

    await user.click(cancel)
    expect(screen.queryByLabelText('Cancelar respuesta')).not.toBeInTheDocument()
  })

  it('permite pasar a nota interna y volver', async () => {
    const user = userEvent.setup()
    renderThread()

    await user.click(screen.getByText('Cambiar a nota interna'))

    // El compositor de WhatsApp deja lugar al de notas.
    expect(screen.queryByPlaceholderText(/Escribe un mensaje/)).not.toBeInTheDocument()
    expect(screen.getByText(/Nota interna/)).toBeInTheDocument()
  })

  it('solo muestra los botones de móvil cuando el padre los pasa', () => {
    const { unmount } = renderThread()
    expect(screen.queryByLabelText('Volver a la lista de chats')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Abrir ficha del lead')).not.toBeInTheDocument()
    // Separar cita está siempre en la cabecera, también en escritorio, donde
    // la ficha ya se ve al costado.
    expect(screen.getByRole('button', { name: 'Separar cita para este lead' })).toBeInTheDocument()
    unmount()

    const onBack = vi.fn()
    renderThread({ onBack, onOpenSuggestions: vi.fn() })
    expect(screen.getByLabelText('Volver a la lista de chats')).toBeInTheDocument()
    expect(screen.getByLabelText('Abrir ficha del lead')).toBeInTheDocument()
  })

  it('habilita descargar en la barra al seleccionar un mensaje multimedia', async () => {
    const user = userEvent.setup()
    renderThread()

    // "Seleccionar" vive detrás del "⋮" de cada burbuja; se abre el de la
    // última (el mensaje con imagen) y se toca el ítem del menú.
    const moreButtons = screen.getAllByLabelText('Más acciones')
    await user.click(moreButtons.at(-1) as HTMLElement)
    await user.click(screen.getByRole('menuitem', { name: 'Seleccionar' }))

    expect(screen.getByLabelText('Descargar multimedia seleccionada')).toBeEnabled()
  })

  it('en un chat de Instagram deja solo el texto: sin adjuntar ni grabar', () => {
    serviceWindow.data = {
      is_open: true, last_customer_message_at: null, expires_at: null, seconds_remaining: 3600,
      free_entry_point_open: false, free_entry_point_expires_at: null, ad_reply_deadline: null,
      channel: 'instagram', human_agent_open: false, human_agent_expires_at: null,
    }
    try {
      renderThread()

      expect(screen.getByText('Mensaje de Instagram')).toBeInTheDocument()
      expect(screen.queryByLabelText('Adjuntar archivo')).not.toBeInTheDocument()
      expect(screen.getByLabelText('Enviar mensaje')).toBeInTheDocument()
    } finally {
      serviceWindow.data = null
    }
  })
})
