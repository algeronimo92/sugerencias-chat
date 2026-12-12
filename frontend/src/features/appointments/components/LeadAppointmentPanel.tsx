import { Loader2, UserPlus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { DialogPrimitive, dialogOverlayClassOverPanel } from '../../../shared/ui/Dialog'
import { RegisterLeadForm } from '../../leads/public/RegisterLeadForm'
import { isRegistered } from '../../leads/public/registration'
import type { Chat, LeadRegistration } from '../../leads/types'
import type { LeadSnapshot } from '../domain/leadPrefill'
import { AppointmentStep } from './AppointmentStep'
import { StepHeader, Steps, type PanelStep } from './PanelSteps'

interface Props {
  /** La ficha del lead; null mientras la agenda la trae. */
  chat: Chat | null
  lead: LeadSnapshot
  /** Los valores de los campos del negocio del lead ya llegaron. */
  leadReady: boolean
  onClose: () => void
}

/**
 * El recorrido del lead hacia la venta en un solo panel que se desliza desde
 * la derecha (el chat queda a la vista para copiar la fecha u hora que dijo
 * el cliente; en móvil ocupa toda la pantalla): paso 1, sus datos como
 * paciente; paso 2, separar la cita. No se separa cita sin registrar: la cita
 * necesita nombre y DNI reales, y el registro es lo que se informa a Meta
 * como lead. Un lead ya registrado entra directo al paso 2 y puede volver al
 * 1 a corregir. Decisión del dueño (12-2026): eran dos botones para un solo
 * recorrido.
 */
export function LeadAppointmentPanel({ chat, lead, leadReady, onClose }: Props) {
  const [step, setStep] = useState<PanelStep | null>(() => (chat ? initialStep(chat) : null))
  // La ficha que devolvió "Guardar" del paso 1: manda sobre la del padre,
  // que puede tardar un refresco en traer lo recién escrito.
  const [fresh, setFresh] = useState<Chat | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (step === null && chat) setStep(initialStep(chat))
  }, [chat, step])

  const current = fresh ?? chat
  const registered = current ? isRegistered(current) : false
  const leadForAppointment = useMemo<LeadSnapshot>(
    // Un lead sin WhatsApp (Instagram) no trae número: el que se acaba de
    // escribir en el paso 1 es el que la cita necesita.
    () => (fresh ? { ...lead, name: fresh.name, dni: fresh.dni, phone: lead.phone || fresh.secondary_phone } : lead),
    [fresh, lead],
  )

  function saved(result: LeadRegistration) {
    setFresh(result.chat)
    setStep('appointment')
  }

  return (
    <DialogPrimitive.Root open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogPrimitive.Portal>
        {/* En móvil se abre desde el cajón de sugerencias (z-76) y debe
            taparlo, igual que a la barra inferior y su hoja "Más" (z-86). */}
        <DialogPrimitive.Overlay className={dialogOverlayClassOverPanel} />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-[88] flex w-full flex-col pt-safe bg-canvas text-fg shadow-2xl outline-none sm:w-[min(32rem,100vw)] sm:border-l sm:border-line"
        >
          {step === 'register' && current ? (
            <>
              <StepHeader
                icon={UserPlus}
                title={registered ? 'Datos del paciente' : 'Registrar paciente'}
                subtitle={current.name || current.phone || 'Lead sin nombre'}
                busy={busy}
              >
                <Steps current="register" registered={registered} onSelect={setStep} disabled={busy} />
              </StepHeader>
              <RegisterLeadForm
                key={current.chat_id}
                chat={current}
                submitLabel="Guardar y continuar"
                onSaved={saved}
                onBusyChange={setBusy}
                className="flex min-h-0 flex-1 flex-col"
                bodyClassName="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
                footerClassName="flex justify-end border-t border-line bg-surface px-4 pt-4 pb-safe-3"
              />
            </>
          ) : step === 'appointment' ? (
            <AppointmentStep
              lead={leadForAppointment}
              leadReady={leadReady}
              trustPrefill={fresh !== null}
              registered={registered}
              onEditData={() => setStep('register')}
              onBusyChange={setBusy}
              onClose={onClose}
            />
          ) : (
            <>
              <StepHeader icon={UserPlus} title="Separar cita" subtitle={lead.name || lead.phone || 'Lead sin nombre'} busy={false} />
              <p className="flex items-center gap-2 p-4 text-sm text-fg-muted"><Loader2 className="h-4 w-4 animate-spin" />Cargando los datos del lead…</p>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function initialStep(chat: Chat): PanelStep {
  return isRegistered(chat) ? 'appointment' : 'register'
}
