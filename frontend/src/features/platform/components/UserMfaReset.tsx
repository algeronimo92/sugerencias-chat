import { ShieldOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, Field, Input, Modal } from '../../../shared/ui'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useMfaStatus } from '../../auth/public/queries'
import { useResetUserMfa } from '../hooks/useUsers'
import type { AppUser } from '../types'

const FORM_ID = 'reset-mfa-form'

/**
 * Restablecer la verificación en dos pasos de otra persona: la salida para
 * quien perdió el teléfono y los códigos de recuperación. Antes no había
 * ninguna y esa cuenta quedaba fuera.
 *
 * Deja la cuenta entrando solo con contraseña, así que no es un clic: quien
 * lo hace confirma su contraseña (y su propio código si tiene 2FA). Una
 * sesión abierta en una computadora ajena no alcanza.
 */
export function UserMfaReset({ user }: { user: AppUser }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" size="sm" className="h-9 px-3" onClick={() => setOpen(true)}>
        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
        Restablecer verificación en dos pasos
      </Button>
      {open && <ResetDialog user={user} onClose={() => setOpen(false)} />}
    </>
  )
}

function ResetDialog({ user, onClose }: { user: AppUser; onClose: () => void }) {
  const { data: myMfa, isLoading } = useMfaStatus()
  const reset = useResetUserMfa()
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const needsCode = Boolean(myMfa?.enabled)
  const ready = !isLoading && password !== '' && (!needsCode || code !== '')

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!ready) return
    reset.mutate(
      { id: user.id, currentPassword: password, code: needsCode ? code : undefined },
      {
        onSuccess: ({ notified }) => {
          onClose()
          const title = `${user.name} ya entra solo con su contraseña`
          if (notified) {
            toast.success(title, { description: 'Se cerraron sus sesiones y se avisó por correo a los administradores.' })
            return
          }
          // El aviso por correo es parte del control: si no salió, que no pase callado.
          toast.warning(title, {
            description: 'Se cerraron sus sesiones, pero el aviso por correo no salió. Avísale tú y pídele que la vuelva a activar.',
            duration: 12000,
          })
        },
      },
    )
  }

  return (
    <Modal
      title={`¿Restablecer la verificación en dos pasos de ${user.name}?`}
      description="Solo si perdió su teléfono y sus códigos de recuperación."
      icon={<ShieldOff className="h-4 w-4" />}
      busy={reset.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={reset.isPending}>Cancelar</Button>
          <Button type="submit" form={FORM_ID} variant="danger" loading={reset.isPending} disabled={!ready}>Restablecer</Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={submit} className="space-y-4">
        <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-fg-muted">
          <li>Su cuenta pasa a entrar solo con contraseña hasta que la vuelva a activar.</li>
          <li>Se cierran todas sus sesiones y se avisa por correo a los administradores.</li>
          <li>Confirma por otro medio que es esa persona quien te lo pide.</li>
        </ul>
        <Field label="Tu contraseña" hint="Para confirmar que eres tú quien lo hace.">
          <Input type="password" autoComplete="current-password" autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />
        </Field>
        {needsCode && (
          <Field label="Tu código de verificación" hint="El de tu propia app de autenticación.">
            <Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.trim())} />
          </Field>
        )}
        {reset.error && <p role="alert" className="text-sm text-danger-fg">{extractErrorMessage(reset.error)}</p>}
      </form>
    </Modal>
  )
}
