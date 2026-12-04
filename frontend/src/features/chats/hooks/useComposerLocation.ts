/**
 * Mandar la ubicación desde el compositor: pedirla al navegador, mostrarla
 * para confirmar (como WhatsApp) y enviarla.
 */

import { useEffect, useState } from 'react'

import { extractErrorMessage } from '../../../shared/utils/errors'
import type { ReplyTarget } from './useMessages'
import type { useOutboundMessage } from './useOutboundMessage'

type Send = ReturnType<typeof useOutboundMessage>['mutate']
type Coordinates = { latitude: number; longitude: number }

/** GeolocationPositionError trae códigos fijos (1/2/3); cada uno tiene una
 * causa y solución distinta, igual que hicimos con los errores de micrófono. */
function describeGeolocationError(err: GeolocationPositionError): string {
  if (err.code === err.PERMISSION_DENIED) {
    return (
      'El navegador tiene bloqueado el acceso a la ubicación para este sitio. ' +
      'Para habilitarlo: haz clic en el ícono de candado (o de información) a la ' +
      'izquierda de la URL → "Permisos del sitio" → Ubicación → Permitir, y vuelve a cargar la página.'
    )
  }
  if (err.code === err.POSITION_UNAVAILABLE) {
    return 'No se pudo determinar tu ubicación actual.'
  }
  if (err.code === err.TIMEOUT) {
    return 'Se agotó el tiempo esperando la ubicación. Intenta de nuevo.'
  }
  return 'No se pudo obtener la ubicación.'
}

export function useComposerLocation({ chatId, send, takeReply }: {
  chatId: string
  send: Send
  takeReply: () => ReplyTarget | null
}) {
  const [locationError, setLocationError] = useState<string | null>(null)
  const [isLocating, setIsLocating] = useState(false)
  const [pendingLocation, setPendingLocation] = useState<Coordinates | null>(null)

  useEffect(() => {
    setLocationError(null)
    setPendingLocation(null)
  }, [chatId])

  function locate() {
    setLocationError(null)
    if (!navigator.geolocation) {
      setLocationError('Tu navegador no soporta geolocalización')
      return
    }
    setIsLocating(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocating(false)
        // Igual que WhatsApp: primero mostramos dónde nos ubicó el GPS y
        // pedimos confirmación, en vez de mandarla directo.
        setPendingLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude })
      },
      (err) => {
        setIsLocating(false)
        setLocationError(describeGeolocationError(err))
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    )
  }

  function confirm() {
    if (!pendingLocation) return
    const location = pendingLocation
    setPendingLocation(null)
    send({ kind: 'location', ...location, replyTo: takeReply() }, {
      onError: (err) => setLocationError(extractErrorMessage(err)),
    })
  }

  return { locationError, isLocating, pendingLocation, locate, confirm, cancel: () => setPendingLocation(null) }
}
