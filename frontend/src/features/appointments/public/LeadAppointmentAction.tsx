import { CalendarPlus, UserPlus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLeadCustomFieldValues } from '../../leads/public/queries'
import { isRegistered } from '../../leads/public/registration'
import type { Chat } from '../../leads/types'
import { LeadAppointmentPanel } from '../components/LeadAppointmentPanel'
import type { LeadSnapshot } from '../domain/leadPrefill'

/**
 * El botón de avance del lead en la cabecera del chat: "Registrar" mientras
 * no tiene sus datos de paciente y "Separar cita" cuando ya los tiene. Los dos
 * abren el mismo panel, en el paso que toca. Un solo botón y no dos porque
 * son dos pasos del mismo recorrido y el segundo no existe sin el primero
 * (decisión del dueño, 12-2026). Separar la cita con su adelanto es la venta:
 * vive aquí, a un toque desde la conversación en cualquier ancho.
 */
export function LeadAppointmentAction({ chat }: { chat: Chat }) {
  const [open, setOpen] = useState(false)
  const registered = isRegistered(chat)
  const values = useLeadCustomFieldValues(open ? chat.chat_id : '')
  const lead = useMemo<LeadSnapshot>(() => ({
    id: chat.chat_id,
    name: chat.name,
    phone: chat.phone,
    servicio_interes: chat.servicio_interes,
    vendedor: chat.vendedor,
    dni: chat.dni,
    customFields: values.data ?? {},
  }), [chat.chat_id, chat.name, chat.phone, chat.servicio_interes, chat.vendedor, chat.dni, values.data])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={registered ? 'Separar cita para este lead' : 'Registrar datos de este lead'}
        // Con texto desde tablet: es la acción que lleva a la venta y tiene
        // que leerse, no adivinarse por el ícono. En móvil la cabecera no da
        // para más y queda el ícono, con su nombre accesible.
        className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold text-accent-strong outline-none transition-colors hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-ring max-sm:w-10 max-sm:px-0"
      >
        {registered ? <CalendarPlus className="h-5 w-5 shrink-0" aria-hidden="true" /> : <UserPlus className="h-5 w-5 shrink-0" aria-hidden="true" />}
        <span className="hidden sm:inline">{registered ? 'Separar cita' : 'Registrar'}</span>
      </button>
      {/* Si los campos del lead no cargan, se agenda igual sin prellenarlos. */}
      {open && <LeadAppointmentPanel chat={chat} lead={lead} leadReady={!values.isLoading} onClose={() => setOpen(false)} />}
    </>
  )
}
