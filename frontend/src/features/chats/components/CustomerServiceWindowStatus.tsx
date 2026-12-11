import { AlertTriangle, BadgePercent, Clock3, LockKeyhole, Megaphone, MessageCircle, Split, UserRound } from 'lucide-react'
import { isInstagramWindow } from '../domain/channel'
import { useEffect, useState, type ReactNode } from 'react'
import { Tooltip } from '../../../shared/ui/Tooltip'
import type { CustomerServiceWindow } from '../types'
import { APP_LOCALE, CLOCK } from '../../../shared/utils/datetime'

function useRemainingSeconds(expiresAt: string | null | undefined) {
  const [remaining, setRemaining] = useState(0)
  useEffect(() => {
    function update() {
      setRemaining(expiresAt ? Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)) : 0)
    }
    update()
    const interval = window.setInterval(update, 1000)
    return () => window.clearInterval(interval)
  }, [expiresAt])
  return remaining
}

function formatRemaining(seconds: number) {
  const days = Math.floor(seconds / 86400)
  if (days > 0) return `${days}d ${Math.floor((seconds % 86400) / 3600)}h`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m ${secs.toString().padStart(2, '0')}s`
}

function formatExpiry(expiresAt: string) {
  return new Date(expiresAt).toLocaleString(APP_LOCALE, {
    day: 'numeric',
    month: 'short',
    ...CLOCK,
  })
}

/**
 * Aviso de la ventana de 24 h en la cabecera del chat: solo el icono y el
 * tiempo (o una palabra), en el color del estado y sin pastilla. La frase
 * entera va en el Tooltip de la app y, para el lector de pantalla, oculta.
 * Antes era una pastilla verde con "Quedan 18h 57m para responder" que
 * ocupaba media cabecera y usaba el globo nativo del navegador.
 */
function WindowStatus({ icon, short, full, hint, tone }: {
  icon: ReactNode
  short: ReactNode
  full: string
  hint: string
  tone: string
}) {
  return (
    <Tooltip content={hint}>
      <span
        tabIndex={0}
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded text-xs font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring ${tone}`}
      >
        <span className="shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">{icon}</span>
        <span aria-hidden="true">{short}</span>
        <span className="sr-only">{full}</span>
      </span>
    </Tooltip>
  )
}

function OtherAppBadge() {
  return (
    <WindowStatus
      icon={<Split />}
      short="Otra app"
      full="La atiende otra aplicación"
      hint="Este número de WhatsApp también está conectado a otra aplicación, y ahora es ella la que atiende esta conversación. Desde aquí solo salen plantillas aprobadas hasta que la conversación vuelva al CRM."
      tone="font-semibold text-warning-fg"
    />
  )
}

function InstagramClosedBadge({ data }: { data: CustomerServiceWindow }) {
  if (data.human_agent_open && data.human_agent_expires_at) {
    return (
      <WindowStatus
        icon={<UserRound />}
        short="Solo personas"
        full="Solo una persona del equipo puede responder"
        hint={`Pasaron más de 24 h desde su último mensaje por Instagram. Hasta el ${formatExpiry(data.human_agent_expires_at)} puede responder una persona del equipo; las automatizaciones ya no.`}
        tone="text-warning-fg"
      />
    )
  }
  return (
    <WindowStatus
      icon={<LockKeyhole />}
      short="Vencido"
      full="Venció el plazo para responder"
      hint="Pasaron más de 7 días desde su último mensaje por Instagram. Instagram no deja escribirle hasta que vuelva a escribir."
      tone="font-semibold text-danger-fg"
    />
  )
}

function WhatsappClosedBadge({ data, freeEntryRemaining }: { data?: CustomerServiceWindow; freeEntryRemaining: number }) {
  if (freeEntryRemaining > 0) {
    const time = formatRemaining(freeEntryRemaining)
    return (
      <WindowStatus
        icon={<BadgePercent />}
        short={time}
        full={`Plantillas gratis · ${time}`}
        hint={`Venció la ventana de 24 h: para escribirle usa una plantilla aprobada. Como llegó por un anuncio, Meta no cobra ningún mensaje a este cliente hasta el ${formatExpiry(data?.free_entry_point_expires_at as string)}, ni siquiera los de marketing.`}
        tone="text-info-fg"
      />
    )
  }
  return (
    <WindowStatus
      icon={<LockKeyhole />}
      short="Vencido"
      full="Venció el plazo para responder"
      hint="Pasaron más de 24 h desde el último mensaje del cliente. Para escribirle, usa una plantilla aprobada de WhatsApp."
      tone="font-semibold text-danger-fg"
    />
  )
}

function openWindowHint(data: CustomerServiceWindow | undefined, freeEntryRemaining: number) {
  const until = formatExpiry(data?.expires_at as string)
  if (isInstagramWindow(data)) {
    return `Ventana de Instagram: puedes responder hasta el ${until}. Después, durante unos días más, solo una persona del equipo.`
  }
  const freeEntry = freeEntryRemaining > 0
    ? ` Como llegó por un anuncio, Meta no cobra ningún mensaje a este cliente hasta el ${formatExpiry(data?.free_entry_point_expires_at as string)}.`
    : ''
  return `Ventana de 24 h de WhatsApp: puedes responder con mensajes libres hasta el ${until}. Después, solo con plantillas aprobadas.${freeEntry}`
}

function remainingTone(remaining: number) {
  if (remaining <= 2 * 3600) return 'font-semibold text-danger-fg'
  if (remaining <= 6 * 3600) return 'text-warning-fg'
  return 'text-fg-muted'
}

function OpenWindowBadge({ data, remaining, freeEntryRemaining }: {
  data?: CustomerServiceWindow
  remaining: number
  freeEntryRemaining: number
}) {
  const time = formatRemaining(remaining)
  return (
    <WindowStatus
      icon={remaining <= 2 * 3600 ? <AlertTriangle /> : <Clock3 />}
      short={time}
      full={`Quedan ${time} para responder`}
      hint={openWindowHint(data, freeEntryRemaining)}
      tone={remainingTone(remaining)}
    />
  )
}

export function CustomerServiceWindowBadge({ data, isLoading }: { data?: CustomerServiceWindow; isLoading: boolean }) {
  const remaining = useRemainingSeconds(data?.expires_at)
  const freeEntryRemaining = useRemainingSeconds(data?.free_entry_point_expires_at)
  if (isLoading && !data) {
    return (
      <span className="whitespace-nowrap text-xs text-fg-muted">
        <span aria-hidden="true">Comprobando…</span>
        <span className="sr-only">Comprobando plazo de respuesta…</span>
      </span>
    )
  }
  // Va primero: con el número conectado a otra aplicación, Meta rechaza el
  // texto libre aunque el contador siga en verde. Mostrar las horas que
  // quedan haría creer que se puede escribir.
  if (data?.other_app_in_control) return <OtherAppBadge />
  // Sin mensajes del cliente nunca hubo ventana de 24 h: no es un vencimiento.
  if (data && data.last_customer_message_at == null) {
    return (
      <WindowStatus
        icon={<MessageCircle />}
        short="Sin mensajes"
        full="Todavía no te escribió"
        hint="Este lead todavía no escribió por WhatsApp. La ventana de 24 h arranca con su primer mensaje."
        tone="text-fg-muted"
      />
    )
  }
  const isOpen = !!data?.is_open && remaining > 0
  if (isOpen) return <OpenWindowBadge data={data} remaining={remaining} freeEntryRemaining={freeEntryRemaining} />
  if (data && isInstagramWindow(data)) return <InstagramClosedBadge data={data} />
  return <WhatsappClosedBadge data={data} freeEntryRemaining={freeEntryRemaining} />
}

function OtherAppNotice() {
  return (
    <div className="flex gap-2 border-t border-warning/30 bg-warning-soft px-3 py-2.5 text-xs text-warning-fg">
      <Split className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">Esta conversación la atiende otra aplicación</p>
        <p className="mt-0.5 text-xs opacity-80">
          El número también está conectado a otra aplicación y WhatsApp solo le deja escribir a ella. Desde aquí puedes
          enviar una plantilla oficial aprobada; el texto libre vuelve cuando la conversación regrese al CRM.
        </p>
      </div>
    </div>
  )
}

function AdReplyNotice({ remaining }: { remaining: number }) {
  return (
    <div className="flex gap-2 border-t border-info/30 bg-info-soft px-3 py-2 text-xs text-info-fg">
      <Megaphone className="mt-0.5 h-4 w-4 shrink-0" />
      <p>
        <span className="font-semibold">Llegó por un anuncio.</span> Si le respondes en los próximos{' '}
        <span className="font-semibold tabular-nums">{formatRemaining(remaining)}</span>, Meta no cobra ningún
        mensaje a este cliente durante hasta 7 días (solo si tocó el anuncio desde el celular).
      </p>
    </div>
  )
}

function FreeEntryNotice({ data }: { data: CustomerServiceWindow }) {
  return (
    <div className="flex gap-2 border-t border-info/30 bg-info-soft px-3 py-2.5 text-xs text-info-fg">
      <BadgePercent className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">Venció la ventana de 24 h, pero las plantillas son gratis</p>
        <p className="mt-0.5 text-xs opacity-80">
          WhatsApp solo acepta plantillas aprobadas hasta que el cliente vuelva a escribir. Como llegó por un anuncio,
          Meta no cobra ningún mensaje hasta el {formatExpiry(data.free_entry_point_expires_at as string)}, ni siquiera
          los de marketing.
        </p>
      </div>
    </div>
  )
}

function InstagramClosedNotice({ data }: { data: CustomerServiceWindow }) {
  if (data.human_agent_open && data.human_agent_expires_at) {
    return (
      <div className="flex gap-2 border-t border-warning/30 bg-warning-soft px-3 py-2.5 text-xs text-warning-fg">
        <UserRound className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-semibold">Pasaron 24 h: solo puede responder una persona</p>
          <p className="mt-0.5 text-xs opacity-80">
            {`Instagram deja que alguien del equipo conteste hasta el ${formatExpiry(data.human_agent_expires_at)}. Las automatizaciones ya no le escriben.`}
          </p>
        </div>
      </div>
    )
  }
  return (
    <div className="flex gap-2 border-t border-danger/30 bg-danger-soft px-3 py-2.5 text-xs text-danger-fg">
      <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">Venció el plazo para responder por Instagram</p>
        <p className="mt-0.5 text-xs opacity-80">
          Instagram no deja escribirle hasta que el cliente vuelva a escribir. No hay plantillas para reabrir la conversación.
        </p>
      </div>
    </div>
  )
}

function NeverWroteNotice() {
  return (
    <div className="flex gap-2 border-t border-line bg-subtle px-3 py-2.5 text-xs text-fg-muted ">
      <MessageCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold text-fg ">Todavía no te escribió</p>
        <p className="mt-0.5 text-xs opacity-80">
          Inicia tú la conversación. Si el mensaje no llega, usa una plantilla aprobada de WhatsApp.
        </p>
      </div>
    </div>
  )
}

function ExpiredNotice() {
  return (
    <div className="flex gap-2 border-t border-danger/30 bg-danger-soft px-3 py-2.5 text-xs text-danger-fg">
      <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">Venció el plazo de 24 h para responder</p>
        <p className="mt-0.5 text-xs opacity-80">
          Pasó más de un día desde el último mensaje del cliente. Puedes intentar enviar igual, pero WhatsApp podría
          limitarlo o rechazarlo. Para que llegue seguro, usa una plantilla oficial aprobada.
        </p>
      </div>
    </div>
  )
}

function ExpiringNotice({ remaining }: { remaining: number }) {
  return (
    <div className="flex gap-2 border-t border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <p>
        <span className="font-semibold">Quedan {formatRemaining(remaining)} para responder.</span> Envía el seguimiento
        antes de que venza el plazo de 24 h.
      </p>
    </div>
  )
}

export function CustomerServiceWindowNotice({ data }: { data?: CustomerServiceWindow }) {
  const remaining = useRemainingSeconds(data?.expires_at)
  const adReplyRemaining = useRemainingSeconds(data?.ad_reply_deadline)
  const freeEntryRemaining = useRemainingSeconds(data?.free_entry_point_expires_at)
  if (!data) return null
  // Va antes que todo, incluso que el aviso del anuncio: mientras la atienda
  // otra aplicación, responder "a tiempo" con texto libre no es posible.
  if (data.other_app_in_control) return <OtherAppNotice />
  // Va antes que el resto: responder a tiempo es lo que abre la ventana
  // gratis, y pasado el plazo ya no se puede recuperar.
  if (adReplyRemaining > 0) return <AdReplyNotice remaining={adReplyRemaining} />
  const isOpen = !!data.is_open && remaining > 0
  if (!isOpen && freeEntryRemaining > 0) return <FreeEntryNotice data={data} />
  if (!isOpen && isInstagramWindow(data)) return <InstagramClosedNotice data={data} />
  if (isOpen && remaining > 2 * 3600) return null
  if (data.last_customer_message_at == null) return <NeverWroteNotice />
  if (!isOpen) return <ExpiredNotice />
  return <ExpiringNotice remaining={remaining} />
}
