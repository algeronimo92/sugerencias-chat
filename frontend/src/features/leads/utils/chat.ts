import type { Chat, LeadChannel } from '../types'

function usefulInitial(value: string | null | undefined): string | undefined {
  return value?.replace(/[0-9#*]\uFE0F?\u20E3/gu, '').match(/[\p{L}\p{N}]/u)?.[0]
}

export function displayUsername(chat: Pick<Chat, 'username'>): string | null {
  const username = chat.username?.trim()
  if (!username || !usefulInitial(username)) return null
  return username.startsWith('@') ? username : `@${username}`
}

/** Identidad principal: username, nombre útil, teléfono y UUID interno. */
export function displayName(chat: Chat): string {
  const name = chat.name?.trim()
  return displayUsername(chat)
    ?? (name && usefulInitial(name) ? name : null)
    ?? (chat.phone?.trim() || `Lead #${chat.chat_id}`)
}

const CHANNEL_LABELS: Record<LeadChannel, string> = { whatsapp: 'WhatsApp', instagram: 'Instagram' }

/** Por dónde escribió el lead. Sin el dato (datos de antes del canal de
 * Instagram), WhatsApp. */
export function leadChannels(chat: Pick<Chat, 'channels'>): LeadChannel[] {
  return chat.channels?.length ? chat.channels : ['whatsapp']
}

/** "WhatsApp", "Instagram" o "WhatsApp e Instagram". */
export function channelsLabel(chat: Pick<Chat, 'channels'>): string {
  return leadChannels(chat).map((channel) => CHANNEL_LABELS[channel]).join(' e ')
}

export function displayPhone(chat: Chat): string {
  return chat.phone ?? 'Sin teléfono asociado'
}

// El teléfono es opcional porque los resultados del buscador de mensajes no lo traen.
export function avatarInitial(chat: Pick<Chat, 'username' | 'name'> & { phone?: Chat['phone'] }): string {
  // Conserva la prioridad del username y busca caracteres Unicode completos.
  const initial = usefulInitial(displayUsername(chat)) ?? usefulInitial(chat.name) ?? usefulInitial(chat.phone)
  return initial?.toUpperCase() ?? '#'
}

export type WaitingTier = 'fresh' | 'warning' | 'urgent'

// Umbrales pensados para respuesta de ventas por WhatsApp: a los 10 min sin
// contestar ya vale la pena llamar la atención (amarillo), y pasada 1 hora
// es un lead que se puede estar enfriando (rojo).
const WARNING_THRESHOLD_MS = 10 * 60_000
const URGENT_THRESHOLD_MS = 60 * 60_000

/** Un chat "espera respuesta" solo si el último mensaje lo mandó el cliente
 * — si el último mensaje es del vendedor, la pelota está del otro lado. */
export function isAwaitingReply(chat: Chat): boolean {
  return chat.last_message_sender === 'cliente' && chat.timestamp !== null
}

/** Hay mensajes sin ver, pero un bot/automatización ya respondió después de
 * la última vez que un vendedor vio el chat — badge de otro color en vez de
 * "no leído" a secas, para no confundir "nadie contestó" con "ya contestó
 * el bot, falta que un humano lo revise". Si el cliente volvió a escribir
 * después de esa respuesta automática, ya no está "atendido": hay un mensaje
 * nuevo sin ninguna respuesta detrás, así que cuenta como no leído a secas. */
export function isBotAttended(chat: Chat): boolean {
  if (chat.unread_count <= 0 || !chat.last_automated_reply_at) return false
  if (
    chat.last_customer_message_at &&
    new Date(chat.last_customer_message_at).getTime() > new Date(chat.last_automated_reply_at).getTime()
  ) {
    return false
  }
  if (!chat.last_read_at) return true
  return new Date(chat.last_automated_reply_at).getTime() > new Date(chat.last_read_at).getTime()
}

export function waitingTier(elapsedMs: number): WaitingTier {
  if (elapsedMs >= URGENT_THRESHOLD_MS) return 'urgent'
  if (elapsedMs >= WARNING_THRESHOLD_MS) return 'warning'
  return 'fresh'
}

/** Tiempo relativo compacto tipo "5m", "2h", "3d" — nunca "ahora" para no
 * competir con la hora absoluta que se ve en el resto de la lista. */
export function formatElapsedShort(elapsedMs: number): string {
  const minutes = Math.floor(elapsedMs / 60_000)
  if (minutes < 1) return '<1m'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}
