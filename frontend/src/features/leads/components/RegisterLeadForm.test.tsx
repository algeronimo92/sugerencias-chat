import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { splitName } from '../domain/registration'
import type { Chat } from '../types'
import { RegisterLeadForm } from './RegisterLeadForm'

const CHAT = { chat_id: 'lead-1', name: 'Ana María Pérez', apellidos: 'Pérez', dni: null, email: null } as unknown as Chat
const mutateAsync = vi.fn(async () => ({ meta_event: 'queued', chat: CHAT }))
const success = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => success(...args), error: vi.fn() } }))
vi.mock('../queries', () => ({ useRegisterLead: () => ({ mutateAsync, isPending: false }) }))

describe('RegisterLeadForm', () => {
  it('separa el nombre que trajo WhatsApp en nombres y apellidos', () => {
    expect(splitName('Ana María Pérez', 'Pérez')).toEqual({ nombres: 'Ana María', apellidos: 'Pérez' })
    expect(splitName('Ana', null)).toEqual({ nombres: 'Ana', apellidos: '' })
  })

  it('no registra sin apellidos ni con un DNI que no son dígitos', async () => {
    const user = userEvent.setup()
    render(<RegisterLeadForm chat={{ ...CHAT, name: 'Ana', apellidos: null }} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)

    await user.type(screen.getByLabelText('DNI'), '12A')
    await user.click(screen.getByRole('button', { name: 'Guardar y continuar' }))

    expect(screen.getByText('Escribe los apellidos.')).toBeInTheDocument()
    expect(screen.getByText('Solo dígitos (DNI: 8).')).toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('guarda los datos, cuenta qué pasó con Meta y entrega la ficha actualizada', async () => {
    const user = userEvent.setup()
    const onSaved = vi.fn()
    render(<RegisterLeadForm chat={CHAT} submitLabel="Guardar y continuar" onSaved={onSaved} />)

    await user.type(screen.getByLabelText('DNI'), '40404040')
    await user.type(screen.getByLabelText('Correo'), 'ana@clinica.pe')
    await user.click(screen.getByRole('button', { name: 'Guardar y continuar' }))

    expect(mutateAsync).toHaveBeenCalledWith({ nombres: 'Ana María', apellidos: 'Pérez', dni: '40404040', email: 'ana@clinica.pe' })
    expect(success).toHaveBeenCalledWith(expect.stringContaining('se informa a Meta'))
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ meta_event: 'queued' }))
  })
})
