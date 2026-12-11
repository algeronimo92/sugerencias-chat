import { CheckCircle2, Link2, Loader2, Unlink } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { InstagramMark } from '../../../shared/ui/BrandMarks'
import { Button } from '../../../shared/ui/Button'
import { IntegrationCard } from '../../../shared/ui/IntegrationCard'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useConnectInstagram, useDisconnectInstagram, useInstagramLogin, useInstagramStatus } from '../hooks/useInstagram'

function Description({ connected, account }: { connected: boolean; account: string | null }) {
  if (!connected) {
    return (
      <p className="text-sm leading-6 text-fg-muted">
        Recibe en los chats los mensajes directos de la cuenta profesional de Instagram del negocio.
        Necesitas una cuenta de empresa o de creador con el acceso a mensajes activado.
      </p>
    )
  }
  return (
    <p className="flex items-start gap-1.5 text-sm leading-6 text-fg-muted">
      <CheckCircle2 className="mt-1 h-3.5 w-3.5 shrink-0 text-accent-strong dark:text-accent" aria-hidden="true" />
      <span>
        Los mensajes directos de {account ?? 'la cuenta'} llegan a los chats con la etiqueta Instagram y se
        responden desde el mismo chat.
      </span>
    </p>
  )
}

function DisconnectConfirmation({ busy, onDone }: { busy: boolean; onDone: () => void }) {
  const disconnect = useDisconnectInstagram()
  const submit = () =>
    disconnect.mutate(undefined, {
      onSuccess: () => {
        onDone()
        toast.success('Instagram desconectado')
      },
      onError: err => toast.error(extractErrorMessage(err)),
    })
  const disabled = busy || disconnect.isPending
  return (
    <div role="group" aria-label="Confirmar desconexión" className="space-y-2 rounded-lg border border-line p-3">
      <p className="text-sm text-fg">
        Los mensajes nuevos de Instagram dejarán de llegar al CRM. Los chats que ya están se quedan.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" disabled={disabled} onClick={submit}>
          {disconnect.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Desconectar
        </Button>
        <Button variant="ghost" onClick={onDone} disabled={disabled}>
          Cancelar
        </Button>
      </div>
    </div>
  )
}

function ConnectButton({ connected, pending, disabled, onClick }: {
  connected: boolean
  pending: boolean
  disabled: boolean
  onClick: () => void
}) {
  const Icon = pending ? Loader2 : Link2
  return (
    <Button variant={connected ? 'ghost' : 'primary'} onClick={onClick} disabled={disabled}>
      <Icon className={pending ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" />
      {connected ? 'Conectar otra cuenta' : 'Conectar Instagram'}
    </Button>
  )
}

/**
 * Los DM de la cuenta profesional de Instagram del negocio, en la misma
 * bandeja que WhatsApp, y las respuestas desde el chat del CRM
 * (docs/analisis/21-plan-canal-instagram.md).
 */
export function InstagramIntegrationCard() {
  const { data: status, isError } = useInstagramStatus()
  const connect = useConnectInstagram()
  const [confirming, setConfirming] = useState(false)
  const login = useInstagramLogin(code =>
    connect.mutate(code, {
      onSuccess: () => toast.success('Instagram conectado'),
      onError: err => login.setError(extractErrorMessage(err)),
    }),
  )
  const connected = Boolean(status?.connected)
  const state = isError ? 'error' : connected ? 'connected' : 'unconfigured'
  const account = status?.username ? `@${status.username}` : null
  const busy = connect.isPending

  return (
    <IntegrationCard
      id="instagram"
      icon={InstagramMark}
      title="Instagram"
      state={state}
      stateLabel={connected && account ? `Conectado · ${account}` : undefined}
    >
      <div className="space-y-3">
        <Description connected={connected} account={account} />

        {!login.loading && !login.configured && (
          <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning-fg dark:border-warning/60">
            El operador de plataforma todavía no configuró el Configuration ID de Instagram.
          </p>
        )}

        {confirming ? (
          <DisconnectConfirmation busy={busy} onDone={() => setConfirming(false)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {login.configured && (
              <ConnectButton connected={connected} pending={connect.isPending} disabled={!login.ready || busy} onClick={login.start} />
            )}
            {connected && (
              <Button variant="ghost" onClick={() => setConfirming(true)} disabled={busy}>
                <Unlink className="h-4 w-4" aria-hidden="true" />
                Desconectar
              </Button>
            )}
          </div>
        )}

        {login.error && <p role="alert" className="text-xs text-danger-fg">{login.error}</p>}
      </div>
    </IntegrationCard>
  )
}
