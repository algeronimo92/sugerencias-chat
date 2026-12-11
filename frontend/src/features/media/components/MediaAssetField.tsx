import { FolderOpen, Paperclip } from 'lucide-react'
import { useState } from 'react'
import { resolveMediaUrl } from '../../whatsapp/public/message'
import type { MediaAsset, MediaAssetKind } from '../types'
import { MediaLibraryPicker } from './MediaLibraryPicker'

/** Lo que hace falta para previsualizar un archivo: un asset de la librería o
 *  el adjunto de otra feature que apunta a uno. */
export type PreviewableMedia = Pick<MediaAsset, 'media_url' | 'content_type' | 'filename'>

export function AttachmentPreview({ attachment }: { attachment: PreviewableMedia }) {
  const url = resolveMediaUrl(attachment.media_url) ?? ''
  if (attachment.content_type.startsWith('image/')) {
    return <img src={url} alt={attachment.filename} loading="lazy" className="h-16 w-16 rounded-lg border border-line object-cover " />
  }
  if (attachment.content_type.startsWith('video/')) {
    return <video src={url} preload="metadata" className="h-16 w-16 rounded-lg border border-line bg-black object-contain " />
  }
  return <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-xs text-fg-muted">
    <Paperclip className="h-2.5 w-2.5" />{attachment.filename || attachment.content_type}
  </span>
}

/** El archivo de una acción como "enviar audio" o "enviar solo adjunto": se
 *  elige de la biblioteca o se sube ahí mismo, sin salir del editor. Con
 *  `kind` solo sirve ese tipo (un audio para "enviar audio"). */
export function MediaAssetField({ mediaAssetId, mediaAssets, kind, onChange }: {
  mediaAssetId: number | null
  mediaAssets: MediaAsset[]
  kind?: MediaAssetKind
  onChange: (id: number) => void
}) {
  const [picking, setPicking] = useState(false)
  const selected = mediaAssets.find(asset => asset.id === mediaAssetId) ?? null
  return <div className="space-y-1.5">
    <button type="button" onClick={() => setPicking(true)} className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs font-semibold text-fg-muted hover:bg-subtle dark:hover:bg-surface-raised">
      <FolderOpen className="h-3.5 w-3.5" />{selected ? 'Cambiar archivo' : 'Elegir de la librería de medios'}
    </button>
    {selected && <div className="flex items-center gap-2">
      <AttachmentPreview attachment={selected} />
      <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{selected.filename}</span>
    </div>}
    {picking && <MediaLibraryPicker
      selectedIds={new Set(mediaAssetId ? [mediaAssetId] : [])}
      disabledIds={new Set()}
      canSelect
      onlyKind={kind}
      single
      onSelect={asset => { onChange(asset.id); setPicking(false) }}
      onClose={() => setPicking(false)}
    />}
  </div>
}
