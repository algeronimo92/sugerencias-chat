import { useRef, useState } from 'react'
import { Crop, FileText, Loader2, Pencil, Send, Video, X } from 'lucide-react'
import { DialogPrimitive as Dialog } from './Dialog'
import { ImageCropDialog } from './ImageCropDialog'
import { ImageDrawDialog } from './ImageDrawDialog'

function fileExtensionLabel(filename: string, contentType?: string): string {
  const fromName = /\.([a-z0-9]+)$/i.exec(filename)
  if (fromName) return fromName[1].toUpperCase()
  const fromType = /\/([a-z0-9.+-]+)$/i.exec(contentType ?? '')
  if (fromType) return fromType[1].replace(/^x-/, '').toUpperCase()
  return 'ARCHIVO'
}

function formatFileSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Pantalla de previsualización antes de enviar un adjunto, como WhatsApp:
 * imagen/video se muestran grandes; un documento se muestra como una tarjeta
 * con su ícono, nombre y tamaño. En los tres casos se deja escribir un
 * epígrafe (caption) y confirmar el envío con Enter o el botón. Para
 * imágenes, un botón abre además la pantalla de recorte (arrastrar/zoom
 * detrás de un marco fijo, con rotación).
 * Se dibuja dentro del panel de conversación (sin Dialog.Portal) para que, en
 * escritorio, la lista de chats y el panel de sugerencias sigan visibles al
 * costado — igual que en WhatsApp Desktop — en vez de tapar toda la ventana. */
export interface MediaPreviewThumbnail {
  previewUrl: string
  kind: 'image' | 'video' | 'document'
}

export function MediaPreviewDialog({
  previewUrl,
  kind,
  filename,
  contentType,
  fileSize,
  thumbnails,
  activeIndex = 0,
  onSelectThumbnail,
  onRemoveThumbnail,
  isSending = false,
  onSend,
  onCropped,
  onClose,
}: {
  previewUrl: string
  kind: 'image' | 'video' | 'document'
  filename?: string
  /** MIME del archivo; respaldo para el subtítulo de la tarjeta de documento
   * cuando el nombre no trae extensión reconocible. */
  contentType?: string
  /** Tamaño en bytes del archivo, para el subtítulo de la tarjeta de documento. */
  fileSize?: number
  /** Varias fotos/videos elegidos juntos: se pintan como tira de miniaturas
   * en vez de una sola, y el título pasa a "N archivos". undefined o un solo
   * ítem deja el preview de siempre (una miniatura, sin tira). Cada uno se
   * manda como su propio mensaje al confirmar — la Cloud API de WhatsApp no
   * tiene álbum saliente. */
  thumbnails?: MediaPreviewThumbnail[]
  activeIndex?: number
  onSelectThumbnail?: (index: number) => void
  /** Saca un archivo del lote antes de mandar. */
  onRemoveThumbnail?: (index: number) => void
  isSending?: boolean
  onSend: (caption: string) => void
  /** Reemplaza el archivo/preview pendientes en el padre por la versión recortada. */
  onCropped: (file: File) => void
  onClose: () => void
}) {
  const [caption, setCaption] = useState('')
  const [isCropping, setIsCropping] = useState(false)
  const [isDrawing, setIsDrawing] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  function submit() {
    if (isSending) return
    onSend(caption.trim())
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <>
      <Dialog.Root open onOpenChange={(open) => { if (!open && !isSending) onClose() }}>
        <Dialog.Overlay className="absolute inset-0 z-40 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out" />
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => { if (isSending) e.preventDefault() }}
          onPointerDownOutside={(e) => { if (isSending) e.preventDefault() }}
          className="absolute inset-0 z-40 flex h-full w-full flex-col overflow-hidden bg-viewer-canvas text-viewer-fg outline-none"
        >
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 bg-viewer-surface px-3 sm:h-16 sm:px-5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSending}
              aria-label="Cerrar"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-viewer-muted transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
            >
              <X className="h-6 w-6" />
            </button>
            <Dialog.Title className="min-w-0 flex-1 truncate text-sm font-medium text-viewer-fg sm:text-base">
              {thumbnails && thumbnails.length > 1 ? `${thumbnails.length} archivos` : filename || 'Vista previa'}
            </Dialog.Title>
            <div className="flex shrink-0 items-center gap-1">
              {kind === 'image' && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsCropping(true)}
                    disabled={isSending}
                    aria-label="Recortar imagen"
                    title="Recortar"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-viewer-muted transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
                  >
                    <Crop className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsDrawing(true)}
                    disabled={isSending}
                    aria-label="Dibujar sobre la imagen"
                    title="Dibujar"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-viewer-muted transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
                  >
                    <Pencil className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>
          </header>

          <main className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-viewer-canvas px-4 py-5 sm:px-10 sm:py-8">
            {kind === 'image' ? (
              <img
                src={previewUrl}
                alt="Vista previa"
                className="max-h-full max-w-full select-none object-contain shadow-2xl"
              />
            ) : kind === 'video' ? (
              <video src={previewUrl} controls className="max-h-full max-w-full bg-black object-contain shadow-2xl" />
            ) : (
              <div className="flex w-full max-w-sm flex-col items-center gap-5 rounded-3xl border border-white/10 bg-viewer-surface px-8 py-10 text-center shadow-2xl">
                <span className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl bg-viewer-document">
                  <FileText className="h-11 w-11 text-white" />
                </span>
                <div className="min-w-0">
                  <p className="break-words text-base font-medium text-viewer-fg">{filename || 'Documento'}</p>
                  <p className="mt-1 text-sm text-viewer-faint">
                    {fileExtensionLabel(filename || '', contentType)}
                    {fileSize ? ` · ${formatFileSize(fileSize)}` : ''}
                  </p>
                </div>
              </div>
            )}
          </main>

          <footer className="shrink-0 border-t border-white/10 bg-viewer-surface px-3 pb-safe pt-3 sm:px-6">
            <div className="mx-auto flex w-full max-w-3xl items-end gap-3">
              <textarea
                ref={textareaRef}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                onKeyDown={onKeyDown}
                rows={1}
                autoFocus
                placeholder="Escribe un mensaje"
                className="max-h-24 min-h-12 flex-1 resize-none rounded-xl border border-transparent bg-viewer-raised px-4 py-3 text-sm text-viewer-fg outline-none transition-shadow placeholder:text-viewer-faint focus:border-accent/60 focus:ring-1 focus:ring-accent/50 sm:text-base"
              />
              <button
                type="button"
                onClick={submit}
                disabled={isSending}
                aria-label="Enviar"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-fill text-on-accent shadow-lg transition-colors hover:bg-accent-fill/90 disabled:cursor-wait disabled:opacity-60 sm:h-14 sm:w-14"
              >
                {isSending ? <Loader2 className="h-6 w-6 animate-spin" /> : <Send className="h-6 w-6 fill-current" />}
              </button>
            </div>

            {thumbnails && thumbnails.length > 1 ? (
              <div className="mx-auto flex h-20 w-full max-w-3xl items-center gap-2 overflow-x-auto px-1 sm:h-24">
                {thumbnails.map((thumb, index) => (
                  <div key={index} className="relative h-14 w-14 shrink-0 sm:h-16 sm:w-16">
                    <button
                      type="button"
                      onClick={() => onSelectThumbnail?.(index)}
                      aria-label={`Ver archivo ${index + 1} de ${thumbnails.length}`}
                      aria-current={index === activeIndex ? 'true' : undefined}
                      className={`h-full w-full overflow-hidden rounded-md border-2 bg-black transition-opacity ${
 index === activeIndex ? 'border-accent' : 'border-transparent opacity-60 hover:opacity-90'
 }`}
                    >
                      {thumb.kind === 'image' ? (
                        <img src={thumb.previewUrl} alt="" className="h-full w-full object-cover" />
                      ) : thumb.kind === 'video' ? (
                        <span className="relative flex h-full w-full items-center justify-center bg-black">
                          <video src={thumb.previewUrl} muted className="h-full w-full object-cover" />
                          <Video className="absolute h-4 w-4 fill-white text-white" />
                        </span>
                      ) : (
                        <span className="flex h-full w-full items-center justify-center bg-viewer-document">
                          <FileText className="h-5 w-5 text-white" />
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveThumbnail?.(index)}
                      disabled={isSending}
                      aria-label={`Sacar archivo ${index + 1} del envío`}
                      title="Sacar del envío"
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-viewer-surface text-white shadow ring-1 ring-white/20 transition-colors hover:bg-danger/90 disabled:opacity-50"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mx-auto flex h-20 w-full max-w-3xl items-center justify-center sm:h-24">
                <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-md border-2 border-accent bg-black sm:h-16 sm:w-16">
                  {kind === 'image' ? (
                    <img src={previewUrl} alt="Adjunto seleccionado" className="h-full w-full object-cover" />
                  ) : kind === 'video' ? (
                    <video src={previewUrl} muted aria-label="Video seleccionado" className="h-full w-full object-cover" />
                  ) : (
                    <span role="img" aria-label="Documento seleccionado" className="flex h-full w-full items-center justify-center bg-viewer-document">
                      <FileText className="h-6 w-6 text-white" />
                    </span>
                  )}
                </div>
              </div>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Root>

      {isCropping && (
        <ImageCropDialog
          imageUrl={previewUrl}
          filename={filename || 'imagen.jpg'}
          onCancel={() => setIsCropping(false)}
          onConfirm={(file) => {
            setIsCropping(false)
            onCropped(file)
          }}
        />
      )}

      {isDrawing && (
        <ImageDrawDialog
          imageUrl={previewUrl}
          filename={filename || 'imagen.jpg'}
          onCancel={() => setIsDrawing(false)}
          onConfirm={(file) => {
            setIsDrawing(false)
            onCropped(file)
          }}
        />
      )}
    </>
  )
}
