/**
 * Adjuntos del compositor: elegir, pegar o fotografiar; la pantalla de
 * preview con epígrafe; y el envío con su avance. Vivía dentro de
 * ChatComposer, que pasaba de 700 líneas.
 */

import { useEffect, useRef, useState } from 'react'

import { useActivityHold } from '../../../shared/activity'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { compressImage, keepImageInMemory, uploadSizeError } from '../../../shared/utils/media'
import type { UploadInProgress } from '../components/UploadProgressList'
import type { ReplyTarget } from './useMessages'
import type { useOutboundMessage } from './useOutboundMessage'

// Imagen/video/documento elegido o pegado, a la espera de confirmar el envío
// con epígrafe (la pantalla de preview de WhatsApp). Puede traer varios ítems
// cuando se eligieron varias fotos/videos juntos: se mandan como mensajes
// separados (la Cloud API de WhatsApp no tiene álbum saliente), pero el
// propio hilo del CRM los agrupa en grilla igual que a los que llegan así.
export interface PendingMediaItem { file: File; previewUrl: string; kind: 'image' | 'video' | 'document' }
export interface PendingMedia { items: PendingMediaItem[]; activeIndex: number }

type Send = ReturnType<typeof useOutboundMessage>['mutate']

function toPendingItem(file: File): PendingMediaItem {
  return {
    file,
    previewUrl: URL.createObjectURL(file),
    kind: file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : 'document',
  }
}

export function useComposerMedia({ chatId, send, takeReply }: {
  chatId: string
  send: Send
  /** Devuelve la cita en curso y la limpia: el adjunto la consume. */
  takeReply: () => ReplyTarget | null
}) {
  const [mediaError, setMediaError] = useState<string | null>(null)
  const [pendingMedia, setPendingMedia] = useState<PendingMedia | null>(null)
  const [isSendingMedia, setIsSendingMedia] = useState(false)
  const [uploads, setUploads] = useState<UploadInProgress[]>([])
  const [isCameraOpen, setIsCameraOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Mientras haya algo de esto a medias, la app no se recarga sola para
  // aplicar una versión nueva (ver app/pwaUpdateGuard.ts).
  useActivityHold('pending-media', pendingMedia !== null)
  useActivityHold('sending-media', isSendingMedia)

  // El error es del chat en que ocurrió: al cambiar de lead no queda pegado.
  useEffect(() => {
    setMediaError(null)
    setIsCameraOpen(false)
  }, [chatId])

  function openFilePicker(accept: string, multiple = false, capture?: 'environment' | 'user') {
    const input = fileInputRef.current
    if (!input) return
    input.accept = accept
    input.multiple = multiple
    // El input es uno solo para todos los adjuntos: sin limpiar `capture`, la
    // siguiente elección de archivo volvería a abrir la cámara del celular.
    if (capture) input.setAttribute('capture', capture)
    else input.removeAttribute('capture')
    input.click()
  }

  /** La cámara propia (getUserMedia) funciona igual en escritorio y celular y
   * deja elegir entre frontal y trasera. Donde no existe —contexto inseguro
   * (HTTP), navegador viejo— se cae al input nativo con `capture`, que en el
   * celular abre la app de cámara del sistema. */
  function openCamera() {
    setMediaError(null)
    // `mediaDevices` no existe fuera de un contexto seguro, aunque los tipos
    // del DOM lo den siempre por presente.
    const mediaDevices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices
    if (mediaDevices && typeof mediaDevices.getUserMedia === 'function') {
      setIsCameraOpen(true)
      return
    }
    openFilePicker('image/*', false, 'environment')
  }

  function openPreview(files: File[]) {
    if (!files.length) return
    setMediaError(null)
    setPendingMedia({ items: files.map(toPendingItem), activeIndex: 0 })
  }

  function cameraCaptured(file: File) {
    setIsCameraOpen(false)
    // Misma pantalla de preview que un archivo del disco: epígrafe, recorte y
    // dibujo antes de mandar.
    openPreview([file])
  }

  function closePreview() {
    setPendingMedia((current) => {
      current?.items.forEach((item) => URL.revokeObjectURL(item.previewUrl))
      return null
    })
    setIsSendingMedia(false)
  }

  /** Saca un ítem del lote (la X de su miniatura en la tira). Si era el
   * último, cierra la preview entera — igual que cancelar. */
  function removePendingItem(index: number) {
    setPendingMedia((current) => {
      if (!current) return current
      URL.revokeObjectURL(current.items[index].previewUrl)
      const items = current.items.filter((_, i) => i !== index)
      if (!items.length) return null
      return { items, activeIndex: Math.min(current.activeIndex, items.length - 1) }
    })
  }

  function selectPendingItem(index: number) {
    setPendingMedia((current) => current && { ...current, activeIndex: index })
  }

  function applyCropped(file: File) {
    setPendingMedia((current) => {
      if (!current) return current
      URL.revokeObjectURL(current.items[current.activeIndex].previewUrl)
      const items = [...current.items]
      items[current.activeIndex] = { file, previewUrl: URL.createObjectURL(file), kind: 'image' }
      return { ...current, items }
    })
  }

  async function sendFile(file: File, caption: string, albumId?: string) {
    const target = takeReply()
    // Las imágenes grandes se comprimen en el navegador (como WhatsApp) para no
    // chocar con el límite de tamaño. El video no se puede recomprimir acá.
    const toSend = await compressImage(file)
    const uploadId = crypto.randomUUID()
    setUploads((current) => [...current, { id: uploadId, name: toSend.name, fraction: 0 }])
    const onUploadProgress = (fraction: number | null) => setUploads((current) => fraction === null
      ? current.filter((upload) => upload.id !== uploadId)
      : current.map((upload) => upload.id === uploadId ? { ...upload, fraction } : upload))
    send(
      {
        kind: 'media', contentType: toSend.type, file: toSend, previewUrl: URL.createObjectURL(toSend),
        filename: toSend.name, caption, replyTo: target, albumId, onUploadProgress,
      },
      { onError: (err) => setMediaError(extractErrorMessage(err)) }
    )
  }

  async function confirmPreview(caption: string) {
    if (!pendingMedia) return
    setIsSendingMedia(true)
    const { items } = pendingMedia
    // Con 2+ archivos, todos comparten un id de álbum: la Cloud API de
    // WhatsApp no tiene álbum saliente, así que esto es lo que deja agrupar el
    // lote en grilla dentro del propio hilo del CRM sin adivinar por tiempo.
    const albumId = items.length > 1 ? crypto.randomUUID() : undefined
    // El epígrafe va solo en el último de la tanda, como en WhatsApp: ahí es
    // donde se ve al agruparse en el hilo.
    for (let i = 0; i < items.length; i++) {
      await sendFile(items[i].file, i === items.length - 1 ? caption : '', albumId)
    }
    closePreview()
  }

  async function fileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = '' // permite volver a elegir el mismo archivo después
    if (!picked.length) return
    let files: File[]
    try {
      files = await Promise.all(picked.map(keepImageInMemory))
    } catch {
      setMediaError('No se pudo leer la foto. Vuelve a elegirla.')
      return
    }

    // El backend valida el tipo real permitido; acá solo evitamos un
    // roundtrip para el caso obvio de un archivo sin tipo reconocible.
    if (files.some((file) => !file.type)) {
      setMediaError('No se pudo determinar el tipo de archivo')
      return
    }
    // Un video pesado se recomprime en el servidor al límite de WhatsApp; el
    // tope evita leer en memoria uno que de todos modos no va a entrar.
    const oversized = files.find((file) => uploadSizeError(file) != null)
    if (oversized) {
      setMediaError(`${oversized.name} ${uploadSizeError(oversized)}`)
      return
    }

    // Imagen, video y documento (y varios juntos): pantalla de preview con
    // epígrafe, como WhatsApp. El audio elegido desde el selector de archivos
    // se manda directo, sin preview visual (a diferencia de la nota de voz
    // grabada, que tiene su propia previsualización en VoiceRecorder).
    if (files.length > 1 || !files[0].type.startsWith('audio/')) {
      openPreview(files)
      return
    }

    setMediaError(null)
    await sendFile(files[0], '')
  }

  function paste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const isMedia = (type: string) => type.startsWith('image/') || type.startsWith('video/')
    // Captura de pantalla o archivo copiado (clipboardData.files) e imagen
    // copiada desde una web (clipboardData.items -> getAsFile).
    let file = Array.from(e.clipboardData.files).find((f) => isMedia(f.type)) ?? null
    if (!file) {
      const item = Array.from(e.clipboardData.items).find((i) => i.kind === 'file' && isMedia(i.type))
      file = item?.getAsFile() ?? null
    }
    if (!file) return
    e.preventDefault()
    openPreview([file])
  }

  return {
    mediaError, uploads, pendingMedia, isSendingMedia, isCameraOpen, fileInputRef,
    openFilePicker, openCamera, closeCamera: () => setIsCameraOpen(false), cameraCaptured,
    fileSelected, paste, selectPendingItem, removePendingItem, applyCropped, confirmPreview, closePreview,
  }
}
