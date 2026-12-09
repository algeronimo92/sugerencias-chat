/** Reglas puras sobre un archivo de la biblioteca: su tipo y cómo nombrarlo. */
import type { MediaAsset, MediaAssetKind } from '../types'
import { APP_LOCALE } from '../../../shared/utils/datetime'

export const MEDIA_KIND_LABELS: Record<MediaAssetKind, string> = {
  image: 'Imagen',
  video: 'Video',
  audio: 'Audio',
  document: 'Documento',
}

/** Cómo se nombra cada tipo al pedirlo y qué deja elegir el explorador de
 *  archivos; `''` es "cualquiera". Los audios suman extensiones porque algunos
 *  sistemas entregan un `.ogg` o un `.m4a` sin tipo y `audio/*` no los
 *  mostraría. */
export const MEDIA_KIND_UPLOAD: Record<MediaAssetKind | '', { one: string; other: string; noun: string; accept: string }> = {
  '': { one: 'un archivo', other: 'otro', noun: 'archivo', accept: 'image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip' },
  image: { one: 'una imagen', other: 'otra', noun: 'imagen', accept: 'image/*' },
  video: { one: 'un video', other: 'otro', noun: 'video', accept: 'video/*' },
  audio: { one: 'un audio', other: 'otro', noun: 'audio', accept: 'audio/*,.mp3,.wav,.ogg,.m4a,.weba' },
  document: { one: 'un documento', other: 'otro', noun: 'documento', accept: '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip' },
}

export function mediaAssetKind(asset: Pick<MediaAsset, 'content_type'>): MediaAssetKind {
  if (asset.content_type.startsWith('image/')) return 'image'
  if (asset.content_type.startsWith('video/')) return 'video'
  if (asset.content_type.startsWith('audio/')) return 'audio'
  return 'document'
}

/** Extensiones que el backend reconoce cuando el navegador no dice el tipo
 *  (espejo de `EXTENSION_CONTENT_TYPES`, `media/media_upload.py`). */
const KIND_BY_EXTENSION: Record<string, MediaAssetKind> = {
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image',
  mp4: 'video', webm: 'video', mov: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', weba: 'audio',
}

/** El tipo de un archivo recién elegido del equipo, antes de subirlo. Algunos
 *  sistemas entregan un `.ogg` o un `.m4a` sin tipo: ahí decide la extensión,
 *  igual que en el backend. */
export function fileKind(file: Pick<File, 'type' | 'name'>): MediaAssetKind {
  if (file.type) return mediaAssetKind({ content_type: file.type })
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase() ?? ''
  return KIND_BY_EXTENSION[extension] ?? 'document'
}

/** Un PDF tiene miniatura (su primera página) y se abre en el visor; el
 * resto de documentos solo se descargan o abren en otra pestaña. */
export function isPdfAsset(asset: Pick<MediaAsset, 'filename' | 'content_type'>): boolean {
  return asset.content_type === 'application/pdf' || /\.pdf$/i.test(asset.filename)
}

export function formatMediaSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toLocaleString(APP_LOCALE, { maximumFractionDigits: 1 })} MB`
}

export function formatMediaDuration(seconds: number): string {
  const total = Math.round(seconds)
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${rest.toString().padStart(2, '0')}`
}

/** "PDF", "DOCX"… a partir del nombre; si no tiene extensión, del tipo MIME. */
export function mediaExtensionLabel(asset: Pick<MediaAsset, 'filename' | 'content_type'>): string {
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(asset.filename)?.[1]
  if (fromName) return fromName.toUpperCase()
  const subtype = asset.content_type.split('/')[1] ?? ''
  return subtype.replace(/^x-/, '').slice(0, 5).toUpperCase()
}
