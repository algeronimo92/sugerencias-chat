import { Check, Loader2 } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../shared/ui/Button'
import { Field } from '../../../shared/ui/Field'
import { Input } from '../../../shared/ui/Input'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { splitName, validateRegistration, type RegistrationErrors } from '../domain/registration'
import { useRegisterLead } from '../queries'
import { loadRegistrationDraft, useRegistrationDraft } from '../useRegistrationDraft'
import type { Chat, LeadRegisterInput, LeadRegistration, LeadRegistrationOutcome } from '../types'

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
  submitLabel: string
  /** Lo guardado: la ficha ya actualizada y qué pasó con Meta. */
  onSaved: (result: LeadRegistration) => void
  /** Mientras guarda, quien lo contiene no deja cerrar. */
  onBusyChange?: (busy: boolean) => void
  /** Algo a la izquierda del botón de guardar. */
  footerStart?: ReactNode
  className?: string
  bodyClassName?: string
  footerClassName?: string
}

function prefill(chat: Chat): LeadRegisterInput {
  const initial = splitName(chat.name, chat.apellidos)
  return {
    nombres: initial.nombres, apellidos: initial.apellidos, dni: chat.dni ?? '', email: chat.email ?? '',
    secondary_phone: chat.secondary_phone ?? '',
  }
}

/**
 * Los datos de la persona como paciente (nombres, apellidos, DNI, correo,
 * teléfono), prellenados con lo que trajo WhatsApp y lo ya registrado. Lo que
 * el vendedor escribe queda en un borrador por lead hasta guardar: cerrar el
 * panel por error no lo pierde. Es el paso 1 del
 * panel "Registrar / Separar cita" (features/appointments): el formulario es
 * de leads porque escribe la ficha del lead; dónde y con qué pie se muestra
 * lo decide quien lo contiene.
 */
export function RegisterLeadForm({
  chat, submitLabel, onSaved, onBusyChange, footerStart, className, bodyClassName, footerClassName,
}: Props) {
  // Los datos del lead al abrir: el borrador se guarda junto a ellos para
  // saber, al volver, si la ficha cambió mientras tanto.
  const [base] = useState(() => prefill(chat))
  const [restored] = useState(() => loadRegistrationDraft(chat.chat_id, base))
  const [values, setValues] = useState<LeadRegisterInput>(() => restored ?? base)
  const draft = useRegistrationDraft(chat.chat_id, values, base, restored !== null)
  const [errors, setErrors] = useState<RegistrationErrors>({})
  const [error, setError] = useState<string | null>(null)
  const register = useRegisterLead(chat.chat_id)
  const busy = register.isPending

  useEffect(() => { onBusyChange?.(busy) }, [busy, onBusyChange])

  function set(key: keyof LeadRegisterInput, value: string) {
    setValues(current => ({ ...current, [key]: value }))
    draft.markChanged()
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
        secondary_phone: (values.secondary_phone ?? '').trim() || null,
      })
      draft.clear()
      toast.success(OUTCOME_MESSAGES[result.meta_event])
      onSaved(result)
    } catch (err) {
      setError(extractErrorMessage(err))
    }
  }

  function discardDraft() {
    draft.clear()
    setValues(base)
    setErrors({})
  }

  return (
    <form onSubmit={handleSubmit} className={className}>
      <div className={bodyClassName}>
        <p className="text-sm text-fg-muted">
          Los datos quedan en la ficha del lead. Si llegó por un anuncio, se informa a Meta que el lead se
          registró; Meta no recibe estos datos.
        </p>
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-fg">
            {error}
          </p>
        )}
        <Field label="Nombres" error={errors.nombres}>
          <Input value={values.nombres} onChange={event => set('nombres', event.target.value)} autoComplete="off" disabled={busy} />
        </Field>
        <Field label="Apellidos" error={errors.apellidos}>
          <Input value={values.apellidos} onChange={event => set('apellidos', event.target.value)} autoComplete="off" disabled={busy} />
        </Field>
        {chat.phone && (
          <Field label="Teléfono de WhatsApp" hint="Es el número con el que escribe; se cambia desde la ficha del lead.">
            <Input value={chat.phone} readOnly inputMode="tel" />
          </Field>
        )}
        <Field label={chat.phone ? 'Otro teléfono' : 'Teléfono'} hint="Opcional" error={errors.secondary_phone}>
          <Input value={values.secondary_phone ?? ''} onChange={event => set('secondary_phone', event.target.value)} type="tel" inputMode="tel" autoComplete="off" disabled={busy} />
        </Field>
        <Field label="DNI" hint="Opcional" error={errors.dni}>
          <Input value={values.dni ?? ''} onChange={event => set('dni', event.target.value)} inputMode="numeric" autoComplete="off" disabled={busy} />
        </Field>
        <Field label="Correo" hint="Opcional" error={errors.email}>
          <Input value={values.email ?? ''} onChange={event => set('email', event.target.value)} type="email" autoComplete="off" disabled={busy} />
        </Field>
      </div>
      <div className={footerClassName}>
        {footerStart}
        {draft.hasDraft && (
          <p className="mr-auto flex items-center gap-1.5 self-center text-xs text-fg-muted">
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Borrador guardado
            <button type="button" className="font-semibold underline" onClick={discardDraft} disabled={busy}>Descartar</button>
          </p>
        )}
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy ? 'Guardando…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
