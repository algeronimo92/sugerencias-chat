import { Loader2, X } from 'lucide-react'
import { DialogPrimitive as Dialog, dialogContentPositionClass, dialogOverlayClass } from '../../../shared/ui/Dialog'
import { MapPreview } from '../../../shared/ui/MapPreview'
interface Props {
  latitude: number
  longitude: number
  isSending: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function LocationConfirmDialog({ latitude, longitude, isSending, onConfirm, onCancel }: Props) {
  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !isSending) onCancel() }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClass} />
        <Dialog.Content
          onEscapeKeyDown={event => { if (isSending) event.preventDefault() }}
          onPointerDownOutside={event => { if (isSending) event.preventDefault() }}
          className={`${dialogContentPositionClass} w-[calc(100%-2rem)] max-w-xs overflow-hidden rounded-xl border border-line bg-white shadow-xl dark:bg-surface`}
        >
        <div className="flex items-center justify-between px-4 py-3 border-b border-line ">
          <Dialog.Title className="text-sm font-semibold text-fg ">Enviar tu ubicación actual</Dialog.Title>
          <button type="button"
            onClick={onCancel}
            aria-label="Cerrar"
            className="text-fg-muted hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <MapPreview latitude={latitude} longitude={longitude} />

        <div className="flex border-t border-line ">
          <button type="button"
            onClick={onCancel}
            className="flex-1 py-2.5 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-subtle dark:hover:bg-surface-raised transition-colors"
          >
            Cancelar
          </button>
          <button type="button"
            onClick={onConfirm}
            disabled={isSending}
            className="flex-1 py-2.5 text-sm font-medium text-white bg-accent hover:bg-accent-strong disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 border-l border-line "
          >
            {isSending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Enviar ubicación
          </button>
        </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
