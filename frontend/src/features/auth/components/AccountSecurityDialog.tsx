import { useQueryClient } from '@tanstack/react-query'
import { KeyRound, Laptop, Loader2, LogOut, ShieldCheck, Trash2, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useState } from 'react'
import { Button } from '../../../shared/ui/Button'
import { DialogPrimitive as Dialog, dialogContentPositionClass, dialogOverlayClass } from '../../../shared/ui/Dialog'
import { Input, labelClass } from '../../../shared/ui/Input'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { PIN_LENGTH, useConfirmMfa, useDisableMfa, useLogoutAll, useMe, useMfaStatus, usePinStatus, useRemovePin, useRevokeSession, useSessions, useSetupPin, useStartMfa } from '../queries'
import { endSession } from '../../../shared/queryClient'
import { APP_LOCALE, CLOCK } from '../../../shared/utils/datetime'

interface Props {
  onClose: () => void
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(APP_LOCALE, {
    day: 'numeric', month: 'short', year: 'numeric', ...CLOCK,
  }).format(new Date(value))
}

export function AccountSecurityDialog({ onClose }: Props) {
  const queryClient = useQueryClient()
  const { data: me } = useMe()
  const { data: pinStatus, isLoading: isLoadingPin } = usePinStatus()
  const { data: mfaStatus } = useMfaStatus(me?.role === 'admin')
  const startMfa = useStartMfa()
  const confirmMfa = useConfirmMfa()
  const disableMfa = useDisableMfa()
  const { data: sessions, isLoading: isLoadingSessions } = useSessions()
  const setupPin = useSetupPin()
  const removePin = useRemovePin()
  const revokeSession = useRevokeSession()
  const logoutAll = useLogoutAll()
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [password, setPassword] = useState('')
  const [saved, setSaved] = useState(false)
  const [invalid, setInvalid] = useState<string | null>(null)
  const [mfaPassword, setMfaPassword] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)

  function finishMfaSetup() {
    setRecoveryCodes(null)
    endSession(queryClient)
    onClose()
  }

  /** Por qué no se puede enviar todavía, en palabras. Antes esto solo apagaba
   *  el botón: con el gestor de contraseñas del navegador rellenando el campo
   *  sin disparar el evento de React, el formulario quedaba mudo y el usuario
   *  solo veía un botón que no respondía. */
  function whyNotReady(currentPassword: string) {
    if (pin.length !== PIN_LENGTH || !/^\d+$/.test(pin)) return `El PIN debe tener exactamente ${PIN_LENGTH} dígitos.`
    if (pin !== confirmPin) return 'Los dos PIN no coinciden.'
    if (!currentPassword) return 'Escribe tu contraseña actual para confirmar el cambio.'
    return null
  }

  function submitPin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaved(false)
    // El valor se lee del DOM y no del estado: un gestor de contraseñas puede
    // rellenar el campo sin disparar el onChange de React, y entonces el
    // estado queda vacío aunque el usuario vea la contraseña puesta.
    const field = new FormData(event.currentTarget).get('current_password')
    const currentPassword = typeof field === 'string' && field ? field : password
    const problem = whyNotReady(currentPassword)
    setInvalid(problem)
    if (problem) return
    setupPin.mutate(
      { pin, currentPassword },
      {
        onSuccess: () => {
          setPin('')
          setConfirmPin('')
          setPassword('')
          setSaved(true)
        },
      },
    )
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !recoveryCodes) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClass} />
        <Dialog.Content onEscapeKeyDown={event => { if (recoveryCodes) event.preventDefault() }} onPointerDownOutside={event => { if (recoveryCodes) event.preventDefault() }} className={`${dialogContentPositionClass} flex max-h-[85vh] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden rounded-xl border border-wa-border bg-white shadow-xl dark:border-wa-border-dark dark:bg-wa-panel-dark`}>
          <div className="flex shrink-0 items-center justify-between border-b border-wa-border px-4 py-3 dark:border-wa-border-dark">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-wa-primary" />
              <Dialog.Title className="text-sm font-semibold text-wa-text dark:text-wa-text-dark">Acceso y seguridad</Dialog.Title>
            </div>
            <button type="button" onClick={onClose} disabled={!!recoveryCodes} aria-label="Cerrar" className="text-wa-muted hover:text-gray-600 disabled:opacity-40 dark:hover:text-gray-300"><X className="h-4 w-4" /></button>
          </div>

          <div className="flex-1 space-y-6 overflow-y-auto p-4">
            {me && (me.role !== 'admin' || (mfaStatus && !mfaStatus.enabled)) && <section>
              <div className="mb-2 flex items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-wa-text dark:text-wa-text-dark"><KeyRound className="h-4 w-4" /> PIN rápido</h2>
                  <p className="mt-0.5 text-xs text-wa-muted">Sólo funciona en este dispositivo.</p>
                </div>
                {pinStatus?.available && <span className="rounded-full bg-green-100 px-2 py-1 text-[10px] font-semibold text-green-700 dark:bg-green-950 dark:text-green-300">Activo</span>}
              </div>

              {isLoadingPin ? <Loader2 className="h-4 w-4 animate-spin text-wa-muted" /> : (
                <form onSubmit={submitPin} className="space-y-3 rounded-lg bg-wa-hover p-3 dark:bg-wa-head-dark/60">
                  {invalid && <p className="text-xs text-red-500">{invalid}</p>}
                  {setupPin.error && <p className="text-xs text-red-500">{extractErrorMessage(setupPin.error)}</p>}
                  {removePin.error && <p className="text-xs text-red-500">{extractErrorMessage(removePin.error)}</p>}
                  {saved && <p className="text-xs text-green-600 dark:text-green-400">PIN configurado correctamente.</p>}
                  <div className="grid grid-cols-2 gap-2">
                    <div><label htmlFor="security-pin" className={labelClass}>{pinStatus?.available ? 'Nuevo PIN' : 'PIN'}</label><Input id="security-pin" value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH))} inputMode="numeric" autoComplete="new-password" maxLength={PIN_LENGTH} placeholder={`${PIN_LENGTH} dígitos`} /></div>
                    <div><label htmlFor="security-pin-confirm" className={labelClass}>Repetir PIN</label><Input id="security-pin-confirm" value={confirmPin} onChange={event => setConfirmPin(event.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH))} inputMode="numeric" autoComplete="new-password" maxLength={PIN_LENGTH} placeholder={`${PIN_LENGTH} dígitos`} /></div>
                  </div>
                  {confirmPin && pin !== confirmPin && <p className="text-[11px] text-red-500">Los PIN no coinciden.</p>}
                  <div><label htmlFor="security-password" className={labelClass}>Contraseña actual para confirmar</label><Input id="security-password" name="current_password" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" /></div>
                  <div className="flex items-center justify-between gap-2">
                    {pinStatus?.available ? <button type="button" disabled={removePin.isPending} onClick={() => removePin.mutate()} className="text-xs text-red-600 hover:underline dark:text-red-400">Quitar PIN</button> : <span />}
                    <Button type="submit" disabled={setupPin.isPending}>
                      {setupPin.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {pinStatus?.available ? 'Cambiar PIN' : 'Crear PIN'}
                    </Button>
                  </div>
                </form>
              )}
            </section>}

            {me?.role === 'admin' && (
              <section className="space-y-3 border-t border-wa-border pt-5 dark:border-wa-border-dark">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold text-wa-text dark:text-wa-text-dark"><ShieldCheck className="h-4 w-4" /> Verificación en dos pasos</h2>
                    <p className="mt-1 text-xs text-wa-muted">Usa una app de autenticación con códigos de 6 dígitos. El PIN no reemplaza este paso.</p>
                  </div>
                  {mfaStatus?.enabled && <span className="rounded-full bg-green-100 px-2 py-1 text-[10px] font-semibold text-green-700 dark:bg-green-950 dark:text-green-300">Activo</span>}
                </div>

                {recoveryCodes ? (
                  <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/30">
                    <p className="text-sm font-semibold">Guarda estos códigos de recuperación ahora</p>
                    <p className="text-xs text-wa-muted">Cada código sirve una sola vez. No se volverán a mostrar. Se cerraron las sesiones anteriores; al terminar, ingresa con tu contraseña y código.</p>
                    <ul className="grid grid-cols-2 gap-1 font-mono text-xs">{recoveryCodes.map(code => <li key={code}>{code}</li>)}</ul>
                    <Button type="button" onClick={finishMfaSetup}>Ya guardé los códigos</Button>
                  </div>
                ) : mfaStatus?.enabled ? (
                  <div className="space-y-3 rounded-lg bg-wa-hover p-3 dark:bg-wa-head-dark/60">
                    <p className="text-xs text-wa-muted">Códigos de recuperación disponibles: {mfaStatus.recovery_codes_remaining}</p>
                    <p className="text-xs text-wa-muted">Para desactivar 2FA, confirma tu contraseña y un código de tu app o de recuperación.</p>
                    <Input aria-label="Contraseña para desactivar 2FA" type="password" autoComplete="current-password" value={mfaPassword} onChange={event => setMfaPassword(event.target.value)} placeholder="Contraseña actual" />
                    <Input aria-label="Código para desactivar 2FA" autoComplete="one-time-code" value={mfaCode} onChange={event => setMfaCode(event.target.value.trim())} placeholder="Código de verificación" />
                    {disableMfa.error && <p className="text-xs text-red-500">{extractErrorMessage(disableMfa.error)}</p>}
                    <Button type="button" variant="secondary" disabled={disableMfa.isPending || !mfaPassword || !mfaCode} onClick={() => disableMfa.mutate({ currentPassword: mfaPassword, code: mfaCode }, { onSuccess: () => { setMfaPassword(''); setMfaCode('') } })}>Desactivar 2FA</Button>
                  </div>
                ) : startMfa.data ? (
                  <div className="space-y-3 rounded-lg bg-wa-hover p-3 dark:bg-wa-head-dark/60">
                    <p className="text-xs text-wa-muted">1. Escanea este código con tu app de autenticación (Google Authenticator, Microsoft Authenticator u otra).</p>
                    {/* El QR lleva la clave secreta: se dibuja en el navegador y nunca
                        se pide a un servicio externo. Fondo blanco también en modo
                        oscuro, porque varias cámaras no leen un QR invertido. */}
                    <div className="flex justify-center">
                      <div className="rounded-lg bg-white p-3 shadow-sm">
                        <QRCodeSVG value={startMfa.data.otpauth_uri} size={176} level="M" role="img" aria-label="Código QR para configurar la verificación en dos pasos" />
                      </div>
                    </div>
                    <details className="text-xs text-wa-muted">
                      <summary className="cursor-pointer font-semibold text-wa-primary-strong dark:text-wa-primary">¿No puedes escanearlo? Escribe la clave a mano</summary>
                      <p className="mt-2">Agrega una cuenta en tu app con esta clave (TOTP, SHA-1, 30 segundos):</p>
                      <code className="mt-1 block break-all rounded bg-white p-2 text-sm text-wa-text select-all dark:bg-wa-panel-dark dark:text-wa-text-dark">{startMfa.data.secret}</code>
                    </details>
                    <p className="text-xs text-wa-muted">2. Ingresa el código de 6 dígitos que muestra la app.</p>
                    <Input aria-label="Código para activar 2FA" autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={mfaCode} onChange={event => setMfaCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Código de 6 dígitos" />
                    {confirmMfa.error && <p className="text-xs text-red-500">{extractErrorMessage(confirmMfa.error)}</p>}
                    <Button type="button" disabled={confirmMfa.isPending || mfaCode.length !== 6} onClick={() => confirmMfa.mutate(mfaCode, { onSuccess: data => { setMfaCode(''); setMfaPassword(''); setRecoveryCodes(data.recovery_codes) } })}>Activar 2FA</Button>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-lg bg-wa-hover p-3 dark:bg-wa-head-dark/60">
                    <p className="text-xs text-wa-muted">Confirma tu contraseña para comenzar. Activar 2FA cerrará las sesiones y PIN existentes.</p>
                    <Input aria-label="Contraseña para activar 2FA" type="password" autoComplete="current-password" value={mfaPassword} onChange={event => setMfaPassword(event.target.value)} placeholder="Contraseña actual" />
                    {startMfa.error && <p className="text-xs text-red-500">{extractErrorMessage(startMfa.error)}</p>}
                    <Button type="button" disabled={startMfa.isPending || !mfaPassword} onClick={() => startMfa.mutate(mfaPassword, { onSuccess: () => setMfaPassword('') })}>Configurar 2FA</Button>
                  </div>
                )}
              </section>
            )}

            <section>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-wa-text dark:text-wa-text-dark"><Laptop className="h-4 w-4" /> Sesiones abiertas</h2>
              <p className="mb-2 mt-0.5 text-xs text-wa-muted">Puedes cerrar cualquier equipo que no reconozcas.</p>
              <div className="space-y-2">
                {isLoadingSessions && <Loader2 className="h-4 w-4 animate-spin text-wa-muted" />}
                {sessions?.map(session => (
                  <div key={session.id} className="flex items-center gap-3 rounded-lg border border-wa-border p-3 dark:border-wa-border-dark">
                    <Laptop className="h-4 w-4 shrink-0 text-wa-muted" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-wa-text dark:text-wa-text-dark">{session.device_name} {session.current && <span className="text-wa-primary">· actual</span>}</p>
                      <p className="text-[10px] text-wa-muted">Último uso: {formatDate(session.last_used_at)} · {session.auth_method === 'pin' ? 'PIN' : 'contraseña'}</p>
                    </div>
                    {!session.current && <button type="button" disabled={revokeSession.isPending} onClick={() => revokeSession.mutate(session.id)} aria-label={`Cerrar sesión en ${session.device_name}`} title="Cerrar esta sesión" className="rounded-md p-2 text-wa-muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-lg border border-red-200 p-3 dark:border-red-900">
              <h2 className="text-sm font-semibold text-red-700 dark:text-red-300">¿Perdiste un equipo?</h2>
              <p className="mb-3 mt-1 text-xs text-wa-muted">Cierra todas las sesiones y elimina los PIN de todos tus dispositivos.</p>
              {logoutAll.error && <p className="mb-2 text-xs text-red-500">{extractErrorMessage(logoutAll.error)}</p>}
              <Button variant="secondary" disabled={logoutAll.isPending} onClick={() => logoutAll.mutate()} className="text-red-600 dark:text-red-400">
                {logoutAll.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
                Cerrar sesión en todos los dispositivos
              </Button>
            </section>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
