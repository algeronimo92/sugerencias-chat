import { Loader2 } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { toast } from 'sonner'
import { publishActivityLease } from '../shared/activity'
import { currentBrandName } from '../shared/branding'
import {
  applyPwaUpdate,
  registerPwaUpdater,
  setPwaUpdatePending,
  usePwaCurrentChatId,
  usePwaCurrentSection,
} from '../shared/pwaUpdate'
import { useChatSocketConnected } from '../realtime/useRealtime'
import { usePendingSends } from '../features/chats/public/usePendingSends'
import { describeUpdateBlocker, updateBlocker } from './pwaUpdateGuard'
import { LATEST_CHECK_TIMEOUT_MS, reloadPageOnce, reloadWhenActivated, settleLatestWorker } from './pwaReload'

// Id fijo para que el aviso no se apile si el efecto vuelve a correr.
const UPDATE_TOAST_ID = 'pwa-update'

// El CRM se deja abierto todo el día en una pestaña. Sin este sondeo el
// navegador solo buscaría una versión nueva al recargar, y un vendedor que
// nunca cierra la app se quedaría semanas con el build viejo.
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000

// Además del sondeo horario se comprueba al volver a la pestaña y al
// reconectar el WebSocket, que es justo lo que pasa tras un despliegue. Pero
// el socket reconecta cada 3 s y un deploy produce reconexiones en ráfaga:
// este tope evita pedir sw.js decenas de veces en un minuto.
export const MIN_UPDATE_CHECK_GAP_MS = 5 * 60 * 1000

// El aviso se retira solo. Fijo (sin duración) quedaba encima de la cabecera
// hasta que alguien lo cerrara: tapaba el chip "Versión nueva · Actualizar" y,
// en pantallas angostas, los íconos; un toque al chip caía en el aviso y no
// hacía nada (2026-11-10). El chip es el indicador fijo; el aviso vuelve al
// volver a la pestaña o al cambiar de chat.
export const UPDATE_TOAST_MS = 20_000

// Si el worker nuevo no toma el control en este tiempo, algo falló: se quita
// el velo de "Actualizando…" y se le pide a la persona que recargue a mano.
// Incluye la espera a que baje una versión más nueva (ver settleLatestWorker).
export const APPLY_TIMEOUT_MS = 15_000 + LATEST_CHECK_TIMEOUT_MS

// Marca que sobrevive a la recarga para poder decir en consola que el build
// que acaba de cargar es el resultado de aplicar una actualización.
const UPDATE_APPLIED_KEY = 'pwa-update-applied'

function rememberUpdateApplied() {
  try {
    sessionStorage.setItem(UPDATE_APPLIED_KEY, '1')
  } catch {
    // Sin sessionStorage (modo privado estricto) solo se pierde el log.
  }
}

function consumeUpdateApplied() {
  try {
    const applied = sessionStorage.getItem(UPDATE_APPLIED_KEY) === '1'
    if (applied) sessionStorage.removeItem(UPDATE_APPLIED_KEY)
    return applied
  } catch {
    return false
  }
}

// Build en el que falló un intento de aplicar la versión nueva. Mientras la
// pestaña siga en ese build, la app no vuelve a intentarlo sola.
//
// El 2026-12-10, en Safari, el worker nuevo no llegó a activarse y cada
// cambio de chat volvía a intentarlo: 25 s de velo a pantalla completa por
// chat, con la app inutilizable. Va en sessionStorage y no en memoria porque
// el propio aviso pedía recargar, y tras recargar la pestaña sigue en el
// build viejo con la versión todavía pendiente. Guardar el build hace que la
// marca caduque sola cuando por fin carga la versión nueva.
const UPDATE_FAILED_KEY = 'pwa-update-failed'

function rememberUpdateFailed() {
  try {
    sessionStorage.setItem(UPDATE_FAILED_KEY, __APP_BUILD__)
    // La recarga que venga no será el resultado de aplicar nada.
    sessionStorage.removeItem(UPDATE_APPLIED_KEY)
  } catch {
    // Sin sessionStorage la marca vive solo en memoria, hasta recargar.
  }
}

function updateFailedOnThisBuild() {
  try {
    return sessionStorage.getItem(UPDATE_FAILED_KEY) === __APP_BUILD__
  } catch {
    return false
  }
}

function describeWorker(worker: ServiceWorker | null | undefined) {
  return worker ? worker.state : 'ninguno'
}

/**
 * Registra el service worker, busca versiones nuevas, avisa cuando hay una y
 * la aplica sola en el primer momento seguro.
 *
 * El momento es el cambio de chat: es la navegación que una vendedora hace
 * seguro en su jornada (casi nunca sale de /chat/*), y lo que tiene a medias
 * ya se terminó o se abandonó. "Seguro" lo decide `updateBlocker`: nada
 * grabándose, sin adjuntos pendientes ni envíos en vuelo, sin respuesta
 * citada ni selección, sin cambios sin guardar en el editor de flujos, sin
 * diálogo abierto y sin otra pestaña del CRM ocupada (aplicar el worker
 * recarga todas). El botón manual pasa por el mismo filtro y, si algo lo
 * frena, lo dice. Mientras se aplica hay un velo con texto visible; sin
 * cuenta atrás (WCAG 2.2.1). Si un intento falla, la app no vuelve a
 * intentarlo sola en ese build: queda el botón manual.
 *
 * Si no se puede aplicar, el aviso no se pierde: descartarlo lo esconde hasta
 * que la persona vuelve a la pestaña o cambia de chat, y la cabecera lo
 * muestra fijo. El 2026-11-09 una pestaña siguió sirviendo el build anterior
 * con el worker nuevo en `waiting` porque el único aviso era un toast
 * descartable que no volvía hasta el siguiente sondeo.
 */
export function PwaUpdatePrompt() {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null)
  const [applying, setApplying] = useState(false)
  // Ver UPDATE_FAILED_KEY. El botón manual sigue disponible.
  const [applyFailed, setApplyFailed] = useState(updateFailedOnThisBuild)
  const lastCheckAtRef = useRef(0)
  const pendingSends = usePendingSends()

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    // Sin esto el plugin hace su propio `location.reload()` al tomar el
    // control el worker nuevo, además del de `reloadWhenActivated`: ver
    // `reloadPageOnce`. También cubre la recarga que llega cuando otra
    // pestaña aplicó la versión.
    onNeedReload: () => reloadPageOnce(),
    onRegisteredSW: (_swUrl, swRegistration) => {
      // Registrar ya comprueba si hay versión nueva: la cuenta como la
      // última comprobación para no repetirla al primer evento.
      lastCheckAtRef.current = Date.now()
      setRegistration(swRegistration ?? null)
      if (consumeUpdateApplied()) console.info(`${currentBrandName()}: versión nueva aplicada, build ${__APP_BUILD__}`)
      else console.info(`${currentBrandName()}: build ${__APP_BUILD__}`)
    },
  })

  const checkForUpdate = useCallback(() => {
    if (!registration) return
    const now = Date.now()
    if (now - lastCheckAtRef.current < MIN_UPDATE_CHECK_GAP_MS) return
    lastCheckAtRef.current = now
    void registration.update().catch(() => {
      // Sin red no hay sw.js que comparar; el siguiente evento lo reintenta.
    })
  }, [registration])

  /** Aplica la versión nueva si es seguro. Devuelve si lo hizo. */
  const tryApplyUpdate = useCallback((trigger: 'manual' | 'navigation') => {
    const blocker = updateBlocker({ pendingSends })
    if (blocker) {
      const reason = describeUpdateBlocker(blocker)
      if (trigger === 'manual') {
        toast.info('Todavía no se puede actualizar', { description: `Ahora mismo ${reason}. Termina eso y vuelve a intentarlo.` })
      } else {
        console.info(`${currentBrandName()}: versión nueva pendiente, no se aplica al navegar porque ${reason}`)
      }
      return false
    }
    toast.dismiss(UPDATE_TOAST_ID)
    setApplying(true)
    rememberUpdateApplied()
    // Antes de aplicar se busca la última versión, sin el tope de 5 minutos:
    // si hubo otro deploy desde la última búsqueda, se salta directo a ese y
    // no hace falta una segunda recarga.
    lastCheckAtRef.current = Date.now()
    void settleLatestWorker(registration).then(() => {
      // El plugin recarga (vía `onNeedReload`) cuando el worker nuevo toma el
      // control, pero solo si la página ya estaba controlada al cargar; el
      // respaldo recarga cuando el worker queda activo. Entre los dos hay una
      // sola recarga. Va después de buscar: `reloadWhenActivated` se engancha
      // al worker que espera en ese momento. En la 1.3.0 del plugin el
      // argumento de `updateServiceWorker` ya no cambia nada.
      reloadWhenActivated(registration)
      void updateServiceWorker(true)
    })
    return true
  }, [pendingSends, registration, updateServiceWorker])

  const offerUpdate = useCallback(() => {
    toast(`Hay una versión nueva de ${currentBrandName()}`, {
      id: UPDATE_TOAST_ID,
      description: 'Actualiza para aplicar los cambios.',
      duration: UPDATE_TOAST_MS,
      // Por el store y no por `tryApplyUpdate`: el aviso puede seguir en
      // pantalla cuando cambian los envíos en vuelo, y tiene que aplicar con
      // el estado de ese momento, no con el de cuando se mostró.
      action: { label: 'Actualizar', onClick: applyPwaUpdate },
      // "Ahora no" solo esconde el aviso. El build sigue pendiente (lo dice
      // el chip de la cabecera) y el toast vuelve al volver a la pestaña o al
      // cambiar de chat.
      cancel: { label: 'Ahora no', onClick: () => {} },
    })
  }, [])

  // Sondeo horario.
  useEffect(() => {
    if (!registration) return
    const intervalId = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS)
    return () => window.clearInterval(intervalId)
  }, [registration, checkForUpdate])

  // Al volver a primer plano: se busca versión nueva y, si ya hay una
  // pendiente, se vuelve a ofrecer. Como Effect Event, el handler ve siempre
  // el estado vigente sin que el listener tenga que reinscribirse cada vez
  // que cambia un callback.
  const onBackToForeground = useEffectEvent(() => {
    checkForUpdate()
    if (needRefresh && !applying) offerUpdate()
  })
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') onBackToForeground()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [])

  // Al pasar de desconectado a conectado. Un despliegue tira el socket y lo
  // vuelve a levantar: es el mejor momento para enterarse del build nuevo.
  const socketConnected = useChatSocketConnected()
  const wasConnectedRef = useRef(socketConnected)
  useEffect(() => {
    if (socketConnected && !wasConnectedRef.current) checkForUpdate()
    wasConnectedRef.current = socketConnected
  }, [socketConnected, checkForUpdate])

  // Las demás pestañas tienen que saber si esta tiene algo a medias.
  useEffect(() => publishActivityLease(), [])

  // Estado compartido con la cabecera (chip) y cómo aplicar la actualización.
  useEffect(() => {
    setPwaUpdatePending(needRefresh)
    registerPwaUpdater(needRefresh ? () => void tryApplyUpdate('manual') : null)
    return () => registerPwaUpdater(null)
  }, [needRefresh, tryApplyUpdate])

  // Cambio de chat con una versión ya pendiente: se aplica si es seguro; si
  // no, se vuelve a ofrecer. `armed` evita aplicar en el mismo render en que
  // aparece el build nuevo o justo al cargar la página en un chat.
  // El lugar es el chat abierto o, fuera de los chats, la sección: quien
  // trabaja en Automatizaciones o en el tablero no cambia de chat nunca.
  const chatId = `${usePwaCurrentSection()}:${usePwaCurrentChatId() ?? ''}`
  const previousChatIdRef = useRef(chatId)
  const armedRef = useRef(false)
  // Effect Event: el efecto corre al aparecer la versión, al cambiar de chat
  // y al soltarse el velo, no cada vez que cambia `tryApplyUpdate` (cambia
  // con cada envío en vuelo). Con el aviso fijo eso no se notaba; ahora que
  // se retira solo, lo haría reaparecer con cada mensaje enviado.
  const applyOnNavigation = useEffectEvent(() => tryApplyUpdate('navigation'))
  useEffect(() => {
    const changed = previousChatIdRef.current !== chatId
    previousChatIdRef.current = chatId
    if (!needRefresh || applying) return
    if (changed && armedRef.current && !applyFailed && applyOnNavigation()) return
    // Primera oferta, o re-oferta al cambiar de chat. `toast` con el mismo
    // id actualiza el aviso si está en pantalla y lo vuelve a mostrar si se
    // había descartado o retirado.
    offerUpdate()
  }, [needRefresh, chatId, applying, applyFailed, offerUpdate])
  useEffect(() => {
    armedRef.current = needRefresh
  }, [needRefresh])

  useEffect(() => {
    if (!needRefresh) toast.dismiss(UPDATE_TOAST_ID)
  }, [needRefresh])

  // Si la recarga no llega, se suelta el velo, se avisa y la app deja de
  // intentarlo sola. Effect Event para leer el registro vigente sin que un
  // cambio de registro reinicie la cuenta.
  const onApplyTimeout = useEffectEvent(() => {
    setApplying(false)
    setApplyFailed(true)
    rememberUpdateFailed()
    // Qué quedó a medias, para diagnosticar sin pedirle nada a la persona.
    console.warn(
      `${currentBrandName()}: no se pudo aplicar la versión nueva desde el build ${__APP_BUILD__}. ` +
        `Worker en espera: ${describeWorker(registration?.waiting)}; activo: ${describeWorker(registration?.active)}; ` +
        `instalando: ${describeWorker(registration?.installing)}; página controlada: ${navigator.serviceWorker?.controller ? 'sí' : 'no'}`,
    )
    // Con el worker nuevo todavía en espera, recargar devuelve el build
    // viejo: el navegador solo lo activa solo cuando no queda ninguna
    // pestaña de la app abierta.
    const stillWaiting = Boolean(registration?.waiting)
    toast.error('No se pudo aplicar la versión nueva', {
      description: stillWaiting
        ? `Cierra todas las pestañas y ventanas de ${currentBrandName()} y vuelve a abrirla. Recargar no alcanza.`
        : 'Recarga la página para intentarlo de nuevo.',
    })
  })
  useEffect(() => {
    if (!applying) return
    const timeoutId = window.setTimeout(() => onApplyTimeout(), APPLY_TIMEOUT_MS)
    return () => window.clearTimeout(timeoutId)
  }, [applying])

  if (!applying) return null
  return (
    <div
      // role="status" ya es una región viva cortés: un aria-live asertivo
      // pisaría lo que el lector de pantalla estuviera anunciando.
      role="status"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-canvas/80 backdrop-blur-sm "
    >
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-5 py-4 text-sm font-medium text-fg shadow-xl ">
        <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
        <span>Actualizando {currentBrandName()}…</span>
      </div>
    </div>
  )
}
