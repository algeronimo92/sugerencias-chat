import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { connectInstagram, disconnectInstagram, fetchInstagramStatus } from '../api'
import { settingsKeys } from '../keys'
import { useFacebookSdk } from './useFacebookSdk'
import { useMetaPublicConfig } from './useSettings'

export type { InstagramStatus } from '../types'

export function useInstagramStatus() {
  return useQuery({ queryKey: settingsKeys.instagram, queryFn: fetchInstagramStatus })
}

export function useConnectInstagram() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: connectInstagram,
    onSuccess: data => queryClient.setQueryData(settingsKeys.instagram, data),
    // También tras un error: un proxy puede cortar la respuesta aunque el
    // backend ya haya guardado la conexión.
    onSettled: (_data, error) => {
      if (error) queryClient.invalidateQueries({ queryKey: settingsKeys.instagram })
    },
  })
}

export function useDisconnectInstagram() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: disconnectInstagram,
    onSuccess: data => queryClient.setQueryData(settingsKeys.instagram, data),
  })
}

const CANCELLED = 'Se canceló la conexión con Instagram.'

/**
 * "Conectar Instagram" con Instagram API with Unified Login
 * (docs/analisis/21-plan-canal-instagram.md): un Facebook Login for Business
 * con el `config_id` de Instagram. A diferencia del Embedded Signup de
 * WhatsApp no hay `postMessage` que esperar: la cuenta la averigua el backend
 * con el token, así que el `code` alcanza.
 */
export function useInstagramLogin(onCode: (code: string) => void) {
  const { data: metaConfig, isLoading } = useMetaPublicConfig()
  const appId = metaConfig?.app_id || undefined
  const configId = metaConfig?.instagram_config_id || undefined
  const ready = useFacebookSdk(isLoading ? undefined : appId)
  const [error, setError] = useState<string | null>(null)

  function start() {
    if (!window.FB || !configId) return
    setError(null)
    window.FB.login(
      response => {
        const code = response.authResponse?.code
        if (code) onCode(code)
        else if (response.status !== 'connected') setError(CANCELLED)
      },
      { config_id: configId, response_type: 'code', override_default_response_type: true },
    )
  }

  return { loading: isLoading, configured: Boolean(appId && configId), ready, start, error, setError }
}
