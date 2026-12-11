import type { CustomerServiceWindow } from '../types'

/** El chat se responde por Instagram: no tiene plantillas, llamadas, adjuntos,
 *  audio, stickers ni reacciones (plan 21 §3.6). Lo decide el canal del último
 *  mensaje del cliente, que el backend informa con la ventana. */
export function isInstagramWindow(window?: CustomerServiceWindow | null): boolean {
  return window?.channel === 'instagram'
}
