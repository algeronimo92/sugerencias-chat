import { Loader2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../shared/ui/Button'
import { DialogPrimitive as Dialog, dialogContentPositionClassOverPanel, dialogOverlayClassOverPanel } from '../../../shared/ui/Dialog'
import { Field } from '../../../shared/ui/Field'
import { Input } from '../../../shared/ui/Input'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useRegisterLead } from '../queries'
import { splitName, validateRegistration, type RegistrationErrors } from '../domain/registration'
import type { Chat, LeadRegisterInput, LeadRegistrationOutcome } from '../types'

// Lo que el vendedor lee al guardar: los datos siempre quedan; lo que cambia
// es si hay algo que informar a Meta, y por qué no.
const OUTCOME_MESSAGES: Record<LeadRegistrationOutcome, string> = {
  queued: 'Datos guardados. El lead se informa a Meta en unos segundos; el historial del chat dirá si llegó.',
  duplicate: 'Datos guardados. Este lead ya se había informado a Meta.',
  no_click: 'Datos guardados. Este lead no vino de un anuncio: no hay nada que informar a Meta.',
  disabled: 'Datos guardados. El envío de eventos a Meta está apagado en Integraciones.',
}

interface Props {
  chat: Chat
  onClose: () => void
}

export function RegisterLeadDialog({ chat, onClose }: Props) {
  const initial = splitName(chat.name, chat.apellidos ?? null)
  const [values, setValues] = useState<LeadRegisterInput>({
    nombres: initial.nombres, apellidos: initial.apellidos, dni: chat.dni ?? '', email: chat.email ?? '',
  })
  const [errors, setErrors] = useState<RegistrationErrors>({})
  const [error, setError] = useState<string | null>(null)
  const register = useRegisterLead(chat.chat_id)
  const busy = register.isPending

  function set(key: keyof LeadRegisterInput, value: string) {
    setValues(current => ({ ...current, [key]: value }))
    // Corregir el campo borra su error al instante.
    setErrors(current => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const found = validateRegistration(values)
    if (Object.keys(found).length > 0) {
      setErrors(found)
      return
    }
    setError(null)
    try {
      const result = await register.mutateAsync({
        nombres: values.nombres.trim(),
        apellidos: values.apellidos.trim(),
        dni: (values.dni ?? '').trim() || null,
        email: (values.email ?? '').trim() || null,
      })
      toast.success(OUTCOME_MESSAGES[result.meta_event])
      onClose()
    } catch (err) {
      setError(extractErrorMessage(err))
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClassOverPanel} />
        <Dialog.Content
          asChild
          onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
          onPointerDownOutside={event => { if (busy) event.preventDefault() }}
        >
          <form
            onSubmit={handleSubmit}
            className={`${dialogContentPositionClassOverPanel} w-[calc(100%-2rem)] max-w-sm overflow-hidden rounded-xl border border-line bg-surface shadow-xl`}
          >
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <Dialog.Title className="text-sm font-semibold text-fg">Registrar paciente</Dialog.Title>
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                aria-label="Cerrar"
                className="text-fg-muted transition-colors hover:text-fg disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[70vh] space-y-3 overflow-y-auto px-4 py-3">
              <Dialog.Description className="text-xs text-fg-muted">
                Los datos quedan en la ficha del lead. Si llegó por un anuncio, se informa a Meta que el lead se
                registró; Meta no recibe estos datos.
              </Dialog.Description>
              {error && (
                <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger-fg">
                  {error}
                </p>
              )}
              <Field label="Nombres" error={errors.nombres}>
                <Input value={values.nombres} onChange={event => set('nombres', event.target.value)} autoComplete="off" />
              </Field>
              <Field label="Apellidos" error={errors.apellidos}>
                <Input value={values.apellidos} onChange={event => set('apellidos', event.target.value)} autoComplete="off" />
              </Field>
              <Field label="DNI" hint="Opcional" error={errors.dni}>
                <Input value={values.dni ?? ''} onChange={event => set('dni', event.target.value)} inputMode="numeric" autoComplete="off" />
              </Field>
              <Field label="Correo" hint="Opcional" error={errors.email}>
                <Input value={values.email ?? ''} onChange={event => set('email', event.target.value)} type="email" autoComplete="off" />
              </Field>
            </div>

            <div className="flex border-t border-line">
              <Button variant="ghost" onClick={onClose} disabled={busy} className="h-11 flex-1 rounded-none">
                Cancelar
              </Button>
              <Button type="submit" variant="primary" disabled={busy} className="h-11 flex-1 rounded-none border-l border-line">
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Registrar
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
