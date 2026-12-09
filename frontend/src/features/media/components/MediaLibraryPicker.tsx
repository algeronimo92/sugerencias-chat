import { Check, FileText, Film, FolderOpen, Images, Loader2, Music2, Search, UploadCloud, X } from 'lucide-react'
import { useCallback, useDeferredValue, useRef, useState, type DragEvent } from 'react'
import { toast } from 'sonner'
import { useCan } from '../../../shared/permissions'
import { DialogPrimitive as Dialog, dialogContentPositionClassElevated, dialogOverlayClassElevated } from '../../../shared/ui/Dialog'
import { resolveMediaUrl } from '../../whatsapp/public/message'
import { useImageThumbnail } from '../hooks/useImageThumbnail'
import { useLibraryUpload } from '../hooks/useLibraryUpload'
import { fileKind, isPdfAsset, mediaAssetKind } from '../domain/assets'
import { useMediaLibrary } from '../queries'
import type { MediaAsset, MediaAssetKind } from '../types'
import { PreviewLoading } from './PreviewLoading'
import { revealClass } from './revealClass'
interface Props {
  selectedIds: Set<number>
  disabledIds: Set<number>
  canSelect: boolean
  onSelect: (asset: MediaAsset) => void
  onClose: () => void
  /** El único tipo que sirve acá (un paso «Enviar audio» solo manda audios):
   *  no hay filtro de tipo y tampoco se puede subir otra cosa. Antes era solo
   *  el filtro inicial, y dejaba elegir un video para un paso que después
   *  fallaba al enviarlo (2026-12-09). */
  onlyKind?: MediaAssetKind
  /** Se elige un solo archivo (un paso de automatización) en vez de sumar
   *  adjuntos a una plantilla: cambian los textos, no el comportamiento. */
  single?: boolean
}

/** Cómo se nombra cada tipo al pedirlo y qué deja elegir el explorador de
 *  archivos. Los audios suman extensiones porque algunos sistemas entregan un
 *  `.ogg` o un `.m4a` sin tipo y `audio/*` no los mostraría. */
const KIND_COPY: Record<MediaAssetKind | '', { one: string; other: string; noun: string; accept: string }> = {
  '': { one: 'un archivo', other: 'otro', noun: 'archivo', accept: 'image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip' },
  image: { one: 'una imagen', other: 'otra', noun: 'imagen', accept: 'image/*' },
  video: { one: 'un video', other: 'otro', noun: 'video', accept: 'video/*' },
  audio: { one: 'un audio', other: 'otro', noun: 'audio', accept: 'audio/*,.mp3,.wav,.ogg,.m4a,.weba' },
  document: { one: 'un documento', other: 'otro', noun: 'documento', accept: '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip' },
}

const FILTERS: { value: MediaAssetKind | ''; label: string }[] = [
  { value: '', label: 'Todos' },
  { value: 'image', label: 'Imágenes' },
  { value: 'video', label: 'Videos' },
  { value: 'audio', label: 'Audios' },
  { value: 'document', label: 'Documentos' },
]

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function AssetTile({ asset, selected, disabled, canSelect, single, onSelect }: {
  asset: MediaAsset
  selected: boolean
  disabled: boolean
  canSelect: boolean
  single: boolean
  onSelect: (asset: MediaAsset) => void
}) {
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewLoaded, setPreviewLoaded] = useState(false)
  const onLoad = useCallback(() => setPreviewLoaded(true), [])
  const onFail = useCallback(() => setPreviewFailed(true), [])
  const url = resolveMediaUrl(asset.media_url) ?? ''
  const isImage = asset.content_type.startsWith('image/')
  const isVideo = asset.content_type.startsWith('video/')
  const isAudio = asset.content_type.startsWith('audio/')
  const isPdf = !isImage && !isVideo && !isAudio && isPdfAsset(asset)
  const image = useImageThumbnail(asset.media_url, { onLoad, onFail, fallbackToOriginal: !isPdf })
  const TypeIcon = isImage ? Images : isVideo ? Film : isAudio ? Music2 : FileText
  const typeLabel = isImage ? 'Imagen' : isVideo ? 'Video' : isAudio ? 'Audio' : 'Documento'
  const unavailable = !canSelect && !selected && !disabled

  return <button
    type="button"
    disabled={selected || disabled || !canSelect}
    onClick={() => onSelect(asset)}
    title={disabled ? 'Este archivo ya está en la plantilla' : selected ? (single ? 'Es el archivo elegido' : 'Archivo seleccionado') : unavailable ? 'Se alcanzó el límite de adjuntos' : `${single ? 'Elegir' : 'Agregar'} ${asset.filename}`}
    className={`group overflow-hidden rounded-2xl border text-left shadow-sm transition ${selected || disabled ? 'border-accent bg-success-soft' : 'border-line bg-white/90 hover:-translate-y-0.5 hover:border-accent hover:shadow-md dark:bg-surface-raised/90'} disabled:cursor-default disabled:hover:translate-y-0`}
  >
    <span className="relative block h-36 overflow-hidden bg-subtle dark:bg-surface-raised">
      {(isImage || isVideo || isPdf) && !previewFailed ? (
        <>
          {!previewLoaded && <PreviewLoading icon={TypeIcon} className="h-9 w-9" />}
          {isVideo
            ? <video src={url} preload="metadata" onLoadedMetadata={onLoad} onError={onFail} className={revealClass(previewLoaded, 'bg-black object-contain')} />
            : <img ref={image.ref} src={image.src} alt="" loading="lazy" onLoad={image.onLoad} onError={image.onError} className={revealClass(previewLoaded, isPdf ? 'object-top' : undefined)} />}
        </>
      ) : (
        // Un PDF sin miniatura no es un error: es un documento con su ícono.
        <span className="flex h-full flex-col items-center justify-center gap-2 text-fg-muted"><TypeIcon className="h-9 w-9 opacity-70" />{previewFailed && !isPdf && <span className="text-xs font-semibold">Vista previa no disponible</span>}</span>
      )}
      <span className="absolute left-2.5 top-2.5 rounded-full bg-black/65 px-2 py-1 text-xs font-bold text-white backdrop-blur">{typeLabel}</span>
      {(selected || disabled) && <span className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full bg-accent-strong text-white"><Check className="h-4 w-4" /></span>}
    </span>
    <span className="block p-3">
      <span className="block truncate text-xs font-bold text-fg dark:text-white">{asset.filename}</span>
      <span className="mt-1.5 flex items-center justify-between gap-2 text-xs text-fg-muted"><span>{formatBytes(asset.size_bytes)}</span><span>{selected ? (single ? 'Elegido' : 'Seleccionado') : disabled ? 'Ya agregado' : unavailable ? 'Límite alcanzado' : single ? 'Elegir' : 'Agregar archivo'}</span></span>
    </span>
  </button>
}

export function MediaLibraryPicker({ selectedIds, disabledIds, canSelect, onSelect, onClose, onlyKind, single = false }: Props) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<MediaAssetKind | ''>('')
  const kind = onlyKind ?? filter
  const deferredSearch = useDeferredValue(search.trim())
  const { data = [], isLoading } = useMediaLibrary(deferredSearch, kind)
  const copy = KIND_COPY[onlyKind ?? '']
  const { uploadFiles, uploadingName, isConvertingVideo, error, setError } = useLibraryUpload()
  const canUpload = useCan()('media_library.manage') && canSelect
  const fileInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  // Los hijos también disparan enter/leave: se cuenta la profundidad para que
  // el aviso no parpadee al pasar el archivo por encima de una tarjeta.
  const dragDepth = useRef(0)

  /** Sube el archivo a la biblioteca y lo elige: quien lo sube acá es porque
   *  lo quiere usar, no para volver a buscarlo en la lista. */
  async function uploadAndSelect(files: File[]) {
    if (!canUpload || uploadingName || files.length === 0) return
    if (files.length > 1) return setError('Sube un archivo a la vez: aquí se elige uno.')
    const [file] = files
    if (onlyKind && fileKind(file) !== onlyKind) return setError(`«${file.name}» no es ${copy.one}. Aquí solo se puede elegir ${copy.one}.`)
    const [asset] = await uploadFiles([file])
    if (!asset) return
    if (onlyKind && mediaAssetKind(asset) !== onlyKind) return setError(`«${asset.filename}» quedó en la biblioteca, pero no es ${copy.one}.`)
    toast.success(`«${asset.filename}» se subió a la biblioteca`)
    onSelect(asset)
  }

  // Sin permiso para subir igual se ataja el archivo: si no, el navegador lo
  // abre y se pierde el editor que hay detrás.
  const drop = {
    onDragEnter: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      dragDepth.current += 1
      if (canUpload) setDragging(true)
    },
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = canUpload ? 'copy' : 'none'
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      void uploadAndSelect(Array.from(event.dataTransfer.files))
    },
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClassElevated} />
        <Dialog.Content {...drop} className={`${dialogContentPositionClassElevated} flex max-h-[88vh] w-[calc(100%-2rem)] max-w-5xl flex-col overflow-hidden rounded-3xl border bg-subtle shadow-2xl dark:bg-surface ${dragging ? 'border-accent ring-2 ring-accent/40' : 'border-line'}`}>
        <div className="flex items-center justify-between gap-3 border-b border-line bg-white/80 px-5 py-5 dark:bg-surface-raised sm:px-6">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent-strong dark:text-accent"><FolderOpen className="h-5 w-5" /></span>
            <div>
              <Dialog.Title className="text-lg font-bold text-fg dark:text-white">Elegir de la biblioteca</Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-fg-muted">{single
                ? `Elige ${copy.one} de la biblioteca${canUpload ? ` o sube ${copy.other} desde tu equipo` : ''}.`
                : `Selecciona archivos existentes para adjuntarlos a esta plantilla${canUpload ? ', o sube otro desde tu equipo' : ''}.`}</Dialog.Description>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar biblioteca" className="rounded-xl p-2 text-fg-muted hover:bg-subtle dark:hover:bg-selected"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex flex-col gap-3 border-b border-line bg-white/60 p-4 dark:bg-surface/70 sm:px-6 sm:py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative min-w-0 flex-1 lg:max-w-md">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
            <input value={search} onChange={event => setSearch(event.target.value)} autoFocus placeholder={onlyKind ? 'Buscar por nombre' : 'Buscar por nombre o tipo'} aria-label="Buscar archivos" className="h-11 w-full rounded-xl border border-line bg-subtle pl-10 pr-3 text-sm outline-none focus:border-accent dark:bg-surface-raised dark:text-fg" />
          </div>
          {!onlyKind && <div className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-subtle p-1 dark:bg-surface-raised" aria-label="Filtrar por tipo">
            {FILTERS.map(item => <button key={item.value} type="button" onClick={() => setFilter(item.value)} aria-pressed={filter === item.value} className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold transition ${filter === item.value ? 'bg-accent-strong text-white shadow-sm' : 'text-fg-muted hover:bg-surface dark:hover:bg-selected'}`}>{item.label}</button>)}
          </div>}
        </div>

        <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
          {canUpload && <div className={`mb-5 flex flex-col items-start justify-between gap-3 rounded-2xl border-2 border-dashed p-4 transition-colors sm:flex-row sm:items-center ${dragging ? 'border-accent bg-success-soft' : 'border-line bg-white/75 dark:bg-surface-raised/60'}`}>
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent-strong dark:text-accent">{uploadingName ? <Loader2 className="h-5 w-5 animate-spin" /> : <UploadCloud className="h-5 w-5" aria-hidden="true" />}</span>
              <div aria-live="polite">
                <p className="text-sm font-bold text-fg dark:text-white">{uploadingName ? `${isConvertingVideo ? 'Subiendo y convirtiendo' : 'Subiendo'} ${uploadingName}…` : dragging ? 'Suéltalo aquí para subirlo' : `Arrastra aquí ${copy.one} de tu equipo`}</p>
                <p className="mt-0.5 text-xs text-fg-muted">Queda guardado en la biblioteca y se elige al terminar · máximo {kind === 'video' ? '100 MB' : '25 MB'}</p>
              </div>
            </div>
            <button type="button" disabled={!!uploadingName} onClick={() => fileInput.current?.click()} className="shrink-0 rounded-xl bg-accent-strong px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-accent disabled:opacity-60">Subir {copy.noun}</button>
            <input ref={fileInput} type="file" accept={copy.accept} className="hidden" aria-label={`Subir ${copy.noun}`} onChange={event => { void uploadAndSelect(Array.from(event.target.files ?? [])); event.target.value = '' }} />
          </div>}
          {error && <p role="alert" className="mb-5 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger-fg">{error}</p>}
          <div className="mb-4 flex items-end justify-between gap-3"><div><h3 className="text-sm font-bold text-fg dark:text-white">Archivos disponibles</h3><p className="mt-1 text-xs text-fg-muted">Haz clic en una tarjeta para {single ? 'elegirla' : 'agregarla'}.</p></div><span className="rounded-full border border-line bg-white/75 px-3 py-1.5 text-xs font-semibold text-fg-muted dark:bg-surface-raised">{data.length} {data.length === 1 ? 'resultado' : 'resultados'}</span></div>
          {isLoading ? (
            <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-accent-strong" /></div>
          ) : data.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-2xl border border-dashed border-line bg-white/70 px-5 py-12 text-center dark:bg-surface-raised/70"><FolderOpen className="h-9 w-9 text-fg-muted" /><p className="text-sm font-bold text-fg dark:text-white">No hay archivos que coincidan</p><p className="text-xs text-fg-muted">{onlyKind ? `Prueba otra búsqueda${canUpload ? ` o sube ${copy.one}` : ''}.` : 'Prueba otra búsqueda o cambia el tipo de archivo.'}</p></div>
          ) : (
            <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 190px), 1fr))' }}>
              {data.map(asset => <AssetTile key={asset.id} asset={asset} selected={selectedIds.has(asset.id)} disabled={disabledIds.has(asset.id)} canSelect={canSelect} single={single} onSelect={onSelect} />)}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-white/80 px-5 py-3 dark:bg-surface-raised sm:px-6"><p className="text-xs text-fg-muted">{single ? 'Al elegir un archivo se cierra esta ventana.' : !canSelect ? 'Alcanzaste el límite de adjuntos de esta plantilla.' : 'Los archivos seleccionados se agregarán a la plantilla al guardar.'}</p><button type="button" onClick={onClose} className="rounded-xl bg-accent-strong px-4 py-2 text-xs font-bold text-white hover:bg-accent">{single ? 'Cerrar' : 'Listo'}</button></div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
