import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Chat } from '../../leads/types'
import { ChatItem } from './ChatItem'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const markNoShowMutate = vi.fn()
const deleteLeadMutate = vi.fn()

vi.mock('../../leads/public/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../leads/public/queries')>()
  return {
    ...actual,
    useMarkNoShow: () => ({ mutate: markNoShowMutate, isPending: false }),
    useDeleteLead: () => ({ mutate: deleteLeadMutate, isPending: false }),
  }
})

// Objeto mutable en vez de una constante: cada test elige el rol antes de
// renderizar, y el mock lee el valor vigente en cada llamada.
const currentUser = { role: 'vendedor' as 'vendedor' | 'admin' }
vi.mock('../../auth/public/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../auth/public/queries')>()
  return {
    ...actual,
    useMe: () => ({ data: currentUser }),
  }
})

const CHAT = {
  chat_id: 'chat-1',
  name: 'Ana Torres',
  phone: '51999999999',
  last_message: 'Hola',
  last_message_type: 'text',
  timestamp: '2026-08-19T14:00:00Z',
  last_customer_message_at: '2026-08-19T14:00:00Z',
  unread_count: 2,
  tags: [],
} as unknown as Chat

function wrapper({ children }: PropsWithChildren) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

function renderItem(onClick = vi.fn(), onPreview = vi.fn(), onMarkUnread = vi.fn(), chat: Chat = CHAT) {
  render(
    <ChatItem
      chat={chat}
      isSelected={false}
      isHighlighted={false}
      onClick={onClick}
      onPreview={onPreview}
      onMarkUnread={onMarkUnread}
    />,
    { wrapper },
  )
  return { onClick, onPreview, onMarkUnread }
}

beforeEach(() => {
  currentUser.role = 'vendedor'
  markNoShowMutate.mockReset()
  deleteLeadMutate.mockReset()
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
})

describe('ChatItem vista rápida', () => {
  afterEach(() => vi.useRealTimers())
  it('muestra la ayuda diseñada al enfocar la fila y permite cerrarla con Escape', async () => {
    renderItem()
    const item = screen.getByRole('button', { name: /Ana Torres/ })

    expect(item).not.toHaveAttribute('title')
    fireEvent.focus(item)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Mantén pulsado en móvil o usa clic derecho para ver las opciones')
    fireEvent.keyDown(item, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('muestra el username antes que el pushname', () => {
    renderItem(vi.fn(), vi.fn(), vi.fn(), { ...CHAT, username: '@gporta.21' } as Chat)

    expect(screen.getByText('@gporta.21')).toBeInTheDocument()
    expect(screen.queryByText('Ana Torres')).not.toBeInTheDocument()
  })

  it('muestra las acciones del lead con clic derecho', () => {
    const { onClick, onPreview } = renderItem()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))

    expect(screen.getByRole('menuitem', { name: 'Vista rápida' })).toBeInTheDocument()
    expect(onPreview).not.toHaveBeenCalled()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('permite marcar como no leído desde el menú contextual', () => {
    const readChat = { ...CHAT, unread_count: 0 } as Chat
    const { onClick, onMarkUnread } = renderItem(vi.fn(), vi.fn(), vi.fn(), readChat)

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Marcar como no leído' }))

    expect(onMarkUnread).toHaveBeenCalledOnce()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('muestra la cantidad de mensajes sin leer', () => {
    renderItem()

    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByLabelText('2 mensajes sin leer')).toBeInTheDocument()
  })

  it('abre las opciones al mantener pulsado y solo muestra la vista rápida si se elige', () => {
    vi.useFakeTimers()
    currentUser.role = 'admin'
    const { onClick, onPreview } = renderItem()
    const item = screen.getByRole('button', { name: /Ana Torres/ })

    fireEvent.pointerDown(item, { pointerType: 'touch', isPrimary: true, button: 0, clientX: 120, clientY: 180 })
    act(() => vi.advanceTimersByTime(450))

    expect(screen.getByRole('menu')).toHaveStyle({ left: '120px', top: '180px' })
    expect(screen.getByRole('menuitem', { name: 'Copiar teléfono' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Eliminar lead' })).toBeInTheDocument()

    // Incluso después de varios segundos, soltar el dedo no abre el chat.
    act(() => vi.advanceTimersByTime(2_000))
    fireEvent.pointerUp(item)
    fireEvent.click(item, { detail: 1 })
    expect(onClick).not.toHaveBeenCalled()
    expect(onPreview).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('menuitem', { name: 'Vista rápida' }))
    expect(onPreview).toHaveBeenCalledOnce()
  })

  it('permite desplazarse por la lista sin abrir el menú y conserva el toque breve', () => {
    vi.useFakeTimers()
    const { onClick, onPreview } = renderItem()
    const item = screen.getByRole('button', { name: /Ana Torres/ })
    const touch = { pointerType: 'touch', isPrimary: true, button: 0, clientX: 60, clientY: 120 }

    fireEvent.pointerDown(item, touch)
    fireEvent.pointerMove(item, { ...touch, clientY: 144 })
    act(() => vi.advanceTimersByTime(450))
    fireEvent.pointerUp(item)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.pointerDown(item, touch)
    fireEvent.pointerUp(item)
    fireEvent.click(item, { detail: 1 })
    expect(onClick).toHaveBeenCalledOnce()
    expect(onPreview).not.toHaveBeenCalled()
  })
})

describe('ChatItem menú contextual — copiar, no-show, eliminar y fusionar', () => {
  it('copia el teléfono', () => {
    renderItem()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copiar teléfono' }))

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('51999999999')
  })

  it('marca no-show cuando el lead tiene una próxima cita agendada', () => {
    const chat = { ...CHAT, proxima_cita: '2026-08-20T15:00:00Z' } as Chat
    renderItem(vi.fn(), vi.fn(), vi.fn(), chat)

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Marcar no-show' }))

    expect(markNoShowMutate).toHaveBeenCalledOnce()
  })

  it('no ofrece marcar no-show sin una cita programada', () => {
    renderItem()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))

    expect(screen.queryByRole('menuitem', { name: 'Marcar no-show' })).not.toBeInTheDocument()
  })

  it('oculta fusionar y eliminar para un vendedor', () => {
    renderItem()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))

    expect(screen.queryByRole('menuitem', { name: 'Fusionar con...' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Eliminar lead' })).not.toBeInTheDocument()
  })

  it('un admin puede eliminar el lead tras confirmar', async () => {
    currentUser.role = 'admin'
    renderItem()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Eliminar lead' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }))

    expect(deleteLeadMutate).toHaveBeenCalledWith('chat-1', expect.anything())
  })

  it('un admin ve la opción de fusionar', () => {
    currentUser.role = 'admin'
    renderItem()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Ana Torres/ }))

    expect(screen.getByRole('menuitem', { name: 'Fusionar con...' })).toBeInTheDocument()
  })
})

describe('ChatItem preview del último mensaje', () => {
  it('regresión OpcionA: la respuesta a un botón de plantilla se ve en la lista', () => {
    renderItem(vi.fn(), vi.fn(), vi.fn(), {
      ...CHAT,
      last_message: 'OpcionA',
      last_message_type: 'button',
      last_message_subtype: null,
    } as Chat)

    expect(screen.getByText('OpcionA')).toBeInTheDocument()
  })

  it('una selección de lista muestra el título elegido', () => {
    renderItem(vi.fn(), vi.fn(), vi.fn(), {
      ...CHAT,
      last_message: 'HIFU',
      last_message_type: 'interactive',
      last_message_subtype: 'list_reply',
    } as Chat)

    expect(screen.getByText('HIFU')).toBeInTheDocument()
  })

  it('un adjunto sin texto muestra el rótulo de su tipo', () => {
    renderItem(vi.fn(), vi.fn(), vi.fn(), {
      ...CHAT,
      last_message: null,
      last_message_type: 'interactive',
      last_message_subtype: 'nfm_reply',
    } as unknown as Chat)

    expect(screen.getByText('Formulario')).toBeInTheDocument()
  })
})

describe('ChatItem línea de etapa, vendedora y etiquetas', () => {
  it('muestra la etapa y la vendedora sin abrir el chat', () => {
    renderItem(vi.fn(), vi.fn(), vi.fn(), { ...CHAT, stage: 'nuevo', vendedor: 'Grecia', tags: [{ id: 1, name: 'Botox', color: '#8b5cf6' }] } as unknown as Chat)

    const row = screen.getByRole('button', { name: /Ana Torres/ })
    expect(row).toHaveTextContent('Nuevo')
    expect(row).toHaveTextContent('Grecia')
    expect(row).toHaveTextContent('Botox')
  })

  it('dice "Sin asignar" cuando nadie lo atiende y resume las etiquetas de más', () => {
    const tags = ['Botox', 'Facial', 'VIP'].map((name, id) => ({ id, name, color: '#000000' }))
    renderItem(vi.fn(), vi.fn(), vi.fn(), { ...CHAT, stage: 'nuevo', vendedor: null, tags } as unknown as Chat)

    const row = screen.getByRole('button', { name: /Ana Torres/ })
    expect(row).toHaveTextContent('Sin asignar')
    expect(row).toHaveTextContent('+1')
    expect(row).not.toHaveTextContent('VIP')
  })
})

describe('ChatItem canal', () => {
  it('marca en la fila al lead que escribe por Instagram', () => {
    renderItem(vi.fn(), vi.fn(), vi.fn(), { ...CHAT, phone: null, channels: ['instagram'] } as Chat)
    expect(screen.getByText('Escribe por Instagram')).toBeInTheDocument()
  })

  it('sin el dato, el lead es de WhatsApp', () => {
    renderItem()
    expect(screen.getByText('Escribe por WhatsApp')).toBeInTheDocument()
  })
})
