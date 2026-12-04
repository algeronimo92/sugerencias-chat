import { X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../shared/ui/Button'
import { DialogPrimitive as Dialog, dialogContentPositionClass, dialogOverlayClass } from '../../../shared/ui/Dialog'
import { Textarea, labelClass } from '../../../shared/ui/Input'

interface Props {
  /** Cuántos leads se están moviendo: 1 en el drag, N en la selección múltiple. */
  count: number
  /** Nombre visible de la etapa destino (de tipo `lost`: Perdido, Baja o una
   *  propia del negocio). */
  stageName: string
  onConfirm: (razon: string | null) => void
  onCancel: () => void
}

/** Se pide la razón al mandar un lead a una etapa de tipo `lost` (Perdido o
 * cualquier otra que el negocio marque así), pero no se exige: dejarla en
 * blanco mueve el lead igual. La razón queda en el lead y, sobre todo, en el
 * historial del chat (metadata.reason de la tarjeta de cambio de estado). */
export function LostReasonDialog({ count, stageName, onConfirm, onCancel }: Props) {
  const [razon, setRazon] = useState('')
  const trimmed = razon.trim()

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onCancel() }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClass} />
        <Dialog.Content asChild>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onConfirm(trimmed || null)
            }}
            className={`${dialogContentPositionClass} w-[calc(100%-2rem)] max-w-sm overflow-hidden rounded-xl border border-line bg-white shadow-xl dark:bg-surface`}
          >
            <div className="flex items-center justify-between border-b border-line px-4 py-3 ">
              <Dialog.Title className="text-sm font-semibold text-fg ">
                {count > 1 ? `Mover ${count} leads a ${stageName}` : `Mover a ${stageName}`}
              </Dialog.Title>
              <button
                type="button"
                onClick={onCancel}
                aria-label="Cerrar"
                className="text-fg-muted transition-colors hover:text-gray-600 dark:hover:text-gray-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-4 py-3">
              <label className={labelClass}>¿Por qué sale del embudo?</label>
              <Textarea
                value={razon}
                onChange={(e) => setRazon(e.target.value)}
                rows={3}
                maxLength={500}
                autoFocus
                placeholder="Precio, se fue con la competencia, no contesta…"
                className="resize-none"
              />
              <p className="mt-1 text-[11px] text-fg-muted ">
                Opcional. Queda en la ficha y en el historial del chat.
              </p>
            </div>

            <div className="flex border-t border-line ">
              <Button variant="ghost" onClick={onCancel} className="h-11 flex-1 rounded-none">
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="primary"
                className="h-11 flex-1 rounded-none border-l border-line "
              >
                Mover a {stageName}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
