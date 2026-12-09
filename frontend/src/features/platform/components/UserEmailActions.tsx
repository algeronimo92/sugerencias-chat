import { KeyRound, Link2, Loader2, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../../shared/ui'
import { copyText } from '../../../shared/utils/clipboard'
import { formatDateTime } from '../../../shared/utils/datetime'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useCreateInvitationLink, useResendInvitation, useSendPasswordReset } from '../hooks/useUsers'
import type { AppUser } from '../types'
import type { UserStatus } from './userStatus'

/** Acciones de correo por estado: reenviar o copiar enlace mientras la
 *  invitación está pendiente; enlace para nueva contraseña cuando ya entró. */
export function UserEmailActions({ user, status }: { user: AppUser; status: UserStatus }) {
  const resend = useResendInvitation()
  const reset = useSendPasswordReset()
  const link = useCreateInvitationLink()
  const fail = (err: unknown) => toast.error(extractErrorMessage(err))

  async function copyLink() {
    let issued: { url: string; expires_at: string }
    try {
      issued = await link.mutateAsync(user.id)
    } catch (err) {
      fail(err)
      return
    }
    const description = `Vence el ${formatDateTime(issued.expires_at)}. El enlace que se mandó antes por correo dejó de valer.`
    if (await copyText(issued.url)) {
      toast.success('Enlace de invitación copiado', { description })
      return
    }
    // Sin portapapeles, el enlace se muestra entero para seleccionarlo a mano.
    toast.error('No se pudo copiar el enlace', { description: issued.url, duration: 15000 })
  }

  if (status === 'inactive') return null
  if (status === 'active') {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="h-9 px-3"
        disabled={reset.isPending}
        onClick={() => reset.mutate(user.id, { onSuccess: () => toast.success(`Enlace para nueva contraseña enviado a ${user.email}`), onError: fail })}
      >
        {reset.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />}
        Enviar enlace para nueva contraseña
      </Button>
    )
  }
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        className="h-9 px-3"
        disabled={resend.isPending}
        onClick={() => resend.mutate(user.id, { onSuccess: () => toast.success(`Invitación reenviada a ${user.email}`), onError: fail })}
      >
        {resend.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Mail className="h-3.5 w-3.5" aria-hidden="true" />}
        Reenviar invitación
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-9 px-3"
        disabled={link.isPending}
        onClick={copyLink}
        title="Crea un enlace nuevo y lo copia. El que se mandó antes deja de valer."
      >
        {link.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Link2 className="h-3.5 w-3.5" aria-hidden="true" />}
        Copiar enlace nuevo
      </Button>
    </>
  )
}
