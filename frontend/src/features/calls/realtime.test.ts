import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { RealtimeContext } from '../../realtime/bus'
import type { SocketEventOf } from '../../realtime/socketEvents'
import { CALL_ANSWERED_EVENT } from './callCenterContext'
import { callKeys } from './keys'
import { createCallsRealtime } from './realtime'

function message(subtype: string | null): SocketEventOf<'chats_updated'> {
  return {
    type: 'chats_updated', chat_id: 'lead-1', reason: 'inbound_message', message_statuses: [],
    latest_message: {
      message_id: 'wamid.1', chat_id: 'lead-1', sender: 'client', content: 'Aceptó que le llamen',
      message_type: 'interactive', message_subtype: subtype, name: 'Josefina',
    },
  }
}

describe('tiempo real de las llamadas', () => {
  afterEach(() => vi.restoreAllMocks())

  it('cuando el cliente responde al pedido de permiso, el botón Llamar se entera sin recargar', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { handlers } = createCallsRealtime()

    handlers.chats_updated?.(message('call_permission_reply'), { queryClient } as unknown as RealtimeContext)

    expect(invalidate).toHaveBeenCalledWith({ queryKey: callKeys.permission('lead-1') })
  })

  it('un mensaje cualquiera no vuelve a preguntarle el permiso a Meta', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { handlers } = createCallsRealtime()

    handlers.chats_updated?.(message('button_reply'), { queryClient } as unknown as RealtimeContext)
    handlers.chats_updated?.({ type: 'chats_updated', chat_id: 'lead-1', reason: 'read', message_statuses: [] }, { queryClient } as unknown as RealtimeContext)

    expect(invalidate).not.toHaveBeenCalled()
  })

  it('avisa a la pestaña cuando contestan una llamada, y no por los demás cambios', () => {
    const answered = vi.fn()
    window.addEventListener(CALL_ANSWERED_EVENT, answered)
    const { handlers } = createCallsRealtime()
    const context = { queryClient: new QueryClient() } as unknown as RealtimeContext

    handlers.call_updated?.({ type: 'call_updated', call_id: 42, chat_id: 'lead-1', status: 'connecting', handled_by_user_id: 3 }, context)
    expect(answered).not.toHaveBeenCalled()

    handlers.call_updated?.({ type: 'call_updated', call_id: 42, chat_id: 'lead-1', status: 'accepted', handled_by_user_id: 3 }, context)
    expect(answered).toHaveBeenCalledTimes(1)
    expect((answered.mock.calls[0][0] as CustomEvent<number>).detail).toBe(42)
    window.removeEventListener(CALL_ANSWERED_EVENT, answered)
  })
})
