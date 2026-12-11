/** Tiempo real de las llamadas de WhatsApp: qué suena y qué terminó. */

import { invalidate, type RealtimeModule } from '../../realtime/bus'
import { CALL_ANSWERED_EVENT, CALL_ENDED_EVENT } from './callCenterContext'
import { callKeys } from './keys'

export function createCallsRealtime(): RealtimeModule {
  return {
    handlers: {
      lead_visibility_changed: (_event, { queryClient }) => {
        void queryClient.resetQueries({ queryKey: callKeys.all })
      },
      call_incoming: (_event, { queryClient }) => invalidate(queryClient, callKeys.ringing),
      call_updated: (event, { queryClient }) => {
        invalidate(queryClient, callKeys.ringing)
        if (event.status === 'accepted') window.dispatchEvent(new CustomEvent(CALL_ANSWERED_EVENT, { detail: event.call_id }))
      },
      // La respuesta del cliente al pedido de permiso llega como un mensaje
      // más. Sin releer el permiso en ese momento, el botón Llamar seguía
      // apagado hasta recargar la página aunque el cliente ya había aceptado.
      chats_updated: (event, { queryClient }) => {
        const latest = event.latest_message
        if (latest?.message_subtype === 'call_permission_reply') invalidate(queryClient, callKeys.permission(latest.chat_id))
      },
      call_ended: (event, { queryClient }) => {
        // La llamada perdida llega además como notificación guardada
        // (`notification_created`): acá no se avisa, para no duplicar.
        invalidate(queryClient, callKeys.all)
        window.dispatchEvent(new CustomEvent(CALL_ENDED_EVENT, { detail: event.call_id }))
      },
    },
    // Lo que sonó con el socket caído: se relee al reconectar.
    resync: [callKeys.ringing],
  }
}
