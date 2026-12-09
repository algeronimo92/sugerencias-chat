import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, ShieldOff } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../../../shared/ui/Button'
import { Field } from '../../../../../shared/ui/Field'
import { Input } from '../../../../../shared/ui/Input'
import { Modal } from '../../../../../shared/ui/Modal'
import { fetchOrganizationAdmins, resetOrganizationAdminMfa } from '../../../api'
import { platformKeys } from '../../../keys'
import type { AdminNegocio, Organization } from '../../../types'
import { mensajeDeError } from '../errors'
import { AvisoError, Tarjeta } from '../PanelUi'

const FORM_ID = 'restablecer-2fa'

/**
 * La verificación en dos pasos de los administradores del negocio.
 *
 * Dentro del negocio, a quien perdió su teléfono y sus códigos se la
 * restablece otro administrador. Este apartado es para el negocio que tiene
 * uno solo: sin esto quedaba fuera de su propia cuenta hasta editar la base
 * a mano.
 */
export function BusinessAccess({ organizacion }: { organizacion: Organization }) {
  const admins = useQuery({
    queryKey: platformKeys.admins(organizacion.id),
    queryFn: () => fetchOrganizationAdmins(organizacion),
  })
  const [elegido, setElegido] = useState<AdminNegocio | null>(null)
  const [hecho, setHecho] = useState<{ nombre: string; avisado: boolean } | null>(null)

  return (
    <Tarjeta
      titulo="Verificación en dos pasos"
      descripcion="Si un administrador perdió su teléfono y sus códigos de recuperación, y el negocio no tiene otro administrador que se la restablezca, se hace desde acá. Antes confirma su identidad por otro canal (una llamada o el WhatsApp registrado)."
    >
      {admins.isLoading && <p className="text-sm text-fg-muted">Consultando los administradores…</p>}
      {admins.isError && <AvisoError mensaje={mensajeDeError(admins.error)} />}
      {hecho && (
        <p role="status" className="mb-4 rounded-lg border border-line bg-subtle px-3 py-2 text-sm text-fg">
          {hecho.nombre} ya entra solo con su contraseña y se cerraron sus sesiones.{' '}
          {hecho.avisado
            ? 'Se avisó por correo a los administradores del negocio.'
            : 'El aviso por correo no salió: avísale tú y pídele que la vuelva a activar.'}
        </p>
      )}
      {admins.data?.length === 0 && <p className="text-sm text-fg-muted">Este negocio no tiene administradores.</p>}
      {admins.data && admins.data.length > 0 && (
        <ul className="divide-y divide-line">
          {admins.data.map((admin) => (
            <li key={admin.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-fg">{admin.name}{!admin.is_active && <span className="font-normal text-fg-muted"> · desactivado</span>}</p>
                <p className="truncate text-xs text-fg-muted">{admin.email}</p>
              </div>
              {admin.mfa_enabled ? (
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1 text-xs font-medium text-fg">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Activa
                  </span>
                  <Button variant="secondary" size="sm" onClick={() => { setHecho(null); setElegido(admin) }}>Restablecer</Button>
                </div>
              ) : (
                <span className="text-xs text-fg-muted">Sin activar</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {elegido && (
        <DialogoRestablecer
          organizacion={organizacion}
          admin={elegido}
          onClose={() => setElegido(null)}
          onDone={(avisado) => setHecho({ nombre: elegido.name, avisado })}
        />
      )}
    </Tarjeta>
  )
}

function DialogoRestablecer({ organizacion, admin, onClose, onDone }: {
  organizacion: Organization
  admin: AdminNegocio
  onClose: () => void
  onDone: (avisado: boolean) => void
}) {
  const queryClient = useQueryClient()
  const [clave, setClave] = useState('')
  const restablecer = useMutation({
    mutationFn: () => resetOrganizationAdminMfa(organizacion, admin.id, clave),
    onSuccess: ({ notified }) => {
      void queryClient.invalidateQueries({ queryKey: platformKeys.admins(organizacion.id) })
      onDone(notified)
      onClose()
    },
  })

  return (
    <Modal
      title={`¿Restablecer la verificación en dos pasos de ${admin.name}?`}
      description={`${admin.email} pasa a entrar solo con su contraseña hasta que la vuelva a activar.`}
      icon={<ShieldOff className="h-4 w-4" />}
      busy={restablecer.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={restablecer.isPending}>Cancelar</Button>
          <Button type="submit" form={FORM_ID} variant="danger" loading={restablecer.isPending} disabled={clave === ''}>Restablecer</Button>
        </>
      }
    >
      <form
        id={FORM_ID}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (clave !== '') restablecer.mutate()
        }}
      >
        <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-fg-muted">
          <li>Hazlo solo después de confirmar por otro canal que es esa persona quien lo pide.</li>
          <li>Se cierran todas sus sesiones y se avisa por correo a los administradores del negocio.</li>
        </ul>
        <Field label="Tu contraseña del panel" hint="Para confirmar que eres tú quien lo hace.">
          <Input type="password" autoComplete="current-password" autoFocus value={clave} onChange={(event) => setClave(event.target.value)} />
        </Field>
        {restablecer.isError && <AvisoError mensaje={mensajeDeError(restablecer.error)} />}
      </form>
    </Modal>
  )
}
