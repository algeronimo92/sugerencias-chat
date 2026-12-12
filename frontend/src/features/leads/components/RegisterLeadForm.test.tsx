import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { splitName } from '../domain/registration'
import type { Chat } from '../types'
import { RegisterLeadForm } from './RegisterLeadForm'

const CHAT = { chat_id: 'lead-1', name: 'Ana María Pérez', phone: '51987654321', secondary_phone: null, apellidos: 'Pérez', dni: null, email: null } as unknown as Chat
const mutateAsync = vi.fn(async () => ({ meta_event: 'queued', chat: CHAT }))
const success = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => success(...args), error: vi.fn() } }))
vi.mock('../queries', () => ({ useRegisterLead: () => ({ mutateAsync, isPending: false }) }))

describe('RegisterLeadForm', () => {
  beforeEach(() => {
    localStorage.clear()
    mutateAsync.mockClear()
  })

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

    expect(mutateAsync).toHaveBeenCalledWith({ nombres: 'Ana María', apellidos: 'Pérez', dni: '40404040', email: 'ana@clinica.pe', secondary_phone: null })
    expect(success).toHaveBeenCalledWith(expect.stringContaining('se informa a Meta'))
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ meta_event: 'queued' }))
  })

  it('trae el teléfono de WhatsApp del lead y guarda otro número para llamar', async () => {
    const user = userEvent.setup()
    render(<RegisterLeadForm chat={CHAT} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)

    expect(screen.getByLabelText('Teléfono de WhatsApp')).toHaveValue('51987654321')
    await user.type(screen.getByLabelText('Otro teléfono'), '944 111 222')
    await user.click(screen.getByRole('button', { name: 'Guardar y continuar' }))

    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ secondary_phone: '944 111 222' }))
  })

  it('a un lead sin WhatsApp le pide el teléfono', () => {
    render(<RegisterLeadForm chat={{ ...CHAT, phone: null }} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)

    expect(screen.queryByLabelText('Teléfono de WhatsApp')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Teléfono')).toBeInTheDocument()
  })

  it('si se cierra sin guardar, al volver a abrir recupera lo escrito', async () => {
    const user = userEvent.setup()
    const first = render(<RegisterLeadForm chat={{ ...CHAT, apellidos: null }} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)
    await user.type(screen.getByLabelText('Apellidos'), 'Quispe')
    await user.type(screen.getByLabelText('DNI'), '4040')
    first.unmount()

    render(<RegisterLeadForm chat={{ ...CHAT, apellidos: null }} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)

    expect(screen.getByLabelText('Apellidos')).toHaveValue('Quispe')
    expect(screen.getByLabelText('DNI')).toHaveValue('4040')
    expect(screen.getByText('Borrador guardado')).toBeInTheDocument()
  })

  it('descarta el borrador si la ficha del lead cambió desde que se escribió', async () => {
    const user = userEvent.setup()
    const first = render(<RegisterLeadForm chat={CHAT} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)
    await user.type(screen.getByLabelText('Correo'), 'viejo@correo.pe')
    first.unmount()

    render(<RegisterLeadForm chat={{ ...CHAT, dni: '40404040' }} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)

    expect(screen.getByLabelText('DNI')).toHaveValue('40404040')
    expect(screen.getByLabelText('Correo')).toHaveValue('')
    expect(screen.queryByText('Borrador guardado')).not.toBeInTheDocument()
  })

  it('descartar vuelve a los datos del lead y guardar borra el borrador', async () => {
    const user = userEvent.setup()
    render(<RegisterLeadForm chat={CHAT} submitLabel="Guardar y continuar" onSaved={vi.fn()} />)
    await user.type(screen.getByLabelText('DNI'), '4040')
    await act(() => new Promise(resolve => setTimeout(resolve, 500)))

    await user.click(screen.getByRole('button', { name: 'Descartar' }))
    expect(screen.getByLabelText('DNI')).toHaveValue('')
    expect(localStorage.getItem('registro-lead-draft:lead-1')).toBeNull()

    await user.type(screen.getByLabelText('DNI'), '40404040')
    await user.click(screen.getByRole('button', { name: 'Guardar y continuar' }))
    expect(localStorage.getItem('registro-lead-draft:lead-1')).toBeNull()
  })
})
