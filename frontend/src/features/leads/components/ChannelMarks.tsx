import { InstagramMark, WhatsAppMark } from '../../../shared/ui/BrandMarks'
import type { Chat } from '../types'
import { channelsLabel, leadChannels } from '../utils/chat'

const MARKS = { whatsapp: WhatsAppMark, instagram: InstagramMark }

interface Props {
  chat: Pick<Chat, 'channels'>
  className?: string
}

/** Logo de cada canal por el que escribió el lead. Un lead de Instagram no
 * tiene teléfono: sin el logo, en la lista solo se notaba al abrirlo. */
export function ChannelMarks({ chat, className = '' }: Props) {
  const label = channelsLabel(chat)
  return (
    <span className={`inline-flex items-center gap-0.5 ${className}`} title={`Escribe por ${label}`}>
      {leadChannels(chat).map((channel) => {
        const Mark = MARKS[channel]
        return <Mark key={channel} className="h-3.5 w-3.5" />
      })}
      <span className="sr-only">Escribe por {label}</span>
    </span>
  )
}
