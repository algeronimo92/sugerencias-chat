import { UserPlus } from 'lucide-react'
import { useState } from 'react'
import type { Chat } from '../types'
import { RegisterLeadDialog } from './RegisterLeadDialog'

/**
 * "Registrar": nombres, apellidos, DNI y correo de la persona, desde la
 * cabecera del chat. Es el momento en que un contacto pasa a ser un paciente
 * con datos, y el que se informa a Meta como lead (LeadSubmitted) cuando vino
 * de un anuncio. Mismo trato visual que "Separar cita": con texto desde
 * tablet, solo el ícono en el celular.
 */
export function RegisterLeadAction({ chat }: { chat: Chat }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Registrar datos de este lead"
        className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold text-accent-strong outline-none transition-colors hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-ring max-sm:w-10 max-sm:px-0"
      >
        <UserPlus className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Registrar</span>
      </button>
      {open && <RegisterLeadDialog chat={chat} onClose={() => setOpen(false)} />}
    </>
  )
}
