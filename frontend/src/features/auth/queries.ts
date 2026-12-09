import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { login, logout, fetchActionToken, completeAccountAction, confirmMfa, disableMfa, logoutAll, fetchMfaStatus, pinLogin, fetchPinStatus, removePin, requestPasswordReset, revokeSession, fetchSessions, setupPin, startMfa } from './api'
import type { ActionTokenInfo, AuthUser } from './types'
export { useMe } from '../../shared/auth'
import { endSession } from '../../shared/queryClient'
import { authKeys } from './keys'

/** Largo del PIN de acceso rápido. Tiene que coincidir con PIN_LENGTH del
 *  backend (services/session_service.py), que es quien lo valida de verdad. */
export const PIN_LENGTH = 4

function useSuccessfulLogin() {
  const queryClient = useQueryClient()
  return (user: AuthUser) => {
    queryClient.setQueryData(authKeys.me, user)
    void queryClient.invalidateQueries({ queryKey: authKeys.pinStatus })
  }
}

/** El código de la app son 6 dígitos; cualquier otra cosa que el servidor
 *  haya aceptado fue un código de recuperación. */
const usedRecoveryCode = (code?: string) => !!code?.trim() && !/^\d{6}$/.test(code.trim())

/** Quien entra con un código de recuperación suele haber perdido el teléfono:
 *  es el momento de decirle cuántos le quedan y cómo rehacer la verificación,
 *  antes de que se le acaben. Si la consulta falla, no se dice nada. */
async function warnAboutRecoveryCodes() {
  const status = await fetchMfaStatus().catch(() => null)
  if (!status?.enabled) return
  const left = status.recovery_codes_remaining
  toast.warning(
    left === 1 ? 'Entraste con un código de recuperación: te queda 1' : `Entraste con un código de recuperación: te quedan ${left}`,
    {
      description: 'Si ya no tienes tu teléfono, en Acceso y seguridad desactiva la verificación en dos pasos y actívala de nuevo con el teléfono que uses ahora.',
      duration: 15_000,
    },
  )
}

export function useLogin() {
  const onSuccess = useSuccessfulLogin()
  return useMutation({
    mutationFn: login,
    onSuccess: (user, payload) => {
      onSuccess(user)
      if (usedRecoveryCode(payload.mfa_code)) void warnAboutRecoveryCodes()
    },
  })
}

export function usePinLogin() {
  const onSuccess = useSuccessfulLogin()
  return useMutation({
    mutationFn: pinLogin,
    onSuccess,
  })
}

export function usePinStatus() {
  return useQuery({
    queryKey: authKeys.pinStatus,
    queryFn: fetchPinStatus,
    staleTime: 30_000,
    retry: false,
  })
}

export function useSetupPin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: setupPin,
    onSuccess: (status) => queryClient.setQueryData(authKeys.pinStatus, status),
  })
}

export function useRemovePin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: removePin,
    onSuccess: () => queryClient.setQueryData(authKeys.pinStatus, { available: false, locked_seconds: 0 }),
  })
}

export function useSessions(enabled = true) {
  return useQuery({
    queryKey: authKeys.sessions,
    queryFn: fetchSessions,
    enabled,
  })
}

export function useRevokeSession() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: revokeSession,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  })
}

export function useLogout() {
  const queryClient = useQueryClient()
  // La sesión se limpia también si la llamada falla (sin red, cookie ya
  // vencida, etc.): del lado del cliente el resultado deseado es el mismo,
  // volver al login, igual que hace el interceptor 401 en api/client.ts.
  const clearSession = () => endSession(queryClient)
  return useMutation({
    mutationFn: logout,
    onSuccess: clearSession,
    onError: clearSession,
  })
}

export function useLogoutAll() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: logoutAll,
    onSuccess: () => endSession(queryClient),
  })
}

export type { MfaStatus } from './types'

export function useMfaStatus(enabled = true) {
  return useQuery({
    queryKey: authKeys.mfaStatus,
    queryFn: fetchMfaStatus,
    enabled,
  })
}

export function useStartMfa() {
  return useMutation({
    mutationFn: startMfa,
  })
}

export function useConfirmMfa() {
  return useMutation({
    mutationFn: confirmMfa,
  })
}

export function useDisableMfa() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: disableMfa,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.mfaStatus }),
  })
}

export type { ActionTokenInfo } from './types'

export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: requestPasswordReset,
  })
}

export function useActionToken(token: string) {
  return useQuery({
    queryKey: authKeys.actionToken(token),
    queryFn: () => fetchActionToken(token),
    enabled: token.length > 0,
    retry: false,
  })
}

export function useCompleteAccountAction(purpose: ActionTokenInfo['purpose'] | undefined) {
  return useMutation({
    mutationFn: (variables: { token: string; password: string }) => completeAccountAction(purpose, variables),
  })
}
