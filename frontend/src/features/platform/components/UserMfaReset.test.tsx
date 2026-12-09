import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { installFakeApi } from '../../../test/fakeApi'
import { createTestQueryClient, queryWrapper } from '../../../test/queryWrapper'
import { UsersPanel } from './UsersPanel'

const toastMock = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

const api = installFakeApi()

const base = { is_active: true, invitation_pending: false, phone: null, can_handle_calls: false }
const ANA = { ...base, id: 1, name: 'Ana', email: 'ana@clinica.com', role: 'admin', mfa_enabled: true }
const BERTA = { ...base, id: 2, name: 'Berta', email: 'berta@clinica.com', role: 'admin', mfa_enabled: true }
const CARO = { ...base, id: 3, name: 'Caro', email: 'caro@clinica.com', role: 'vendedor', mfa_enabled: false }
const RESET = '/api/users/2/reset-mfa'
const BOTON = 'Restablecer verificación en dos pasos'

function renderUsers({ myMfa = false, notified = true }: { myMfa?: boolean; notified?: boolean } = {}) {
  api.current
    .on('get', '/api/auth/me', { data: { ...ANA, permissions: [] } })
    .on('get', '/api/users', { data: [ANA, BERTA, CARO] })
    .on('get', '/api/auth/mfa/status', { data: { enabled: myMfa, recovery_codes_remaining: 8 } })
    .on('post', RESET, { data: { notified } })
  return render(<UsersPanel />, { wrapper: queryWrapper(createTestQueryClient()) })
}

beforeEach(() => vi.clearAllMocks())

it('solo se ofrece para otra persona que tiene la verificación activa', async () => {
  renderUsers()

  // Berta la tiene; Caro no; la propia (Ana) se desactiva en Acceso y seguridad.
  expect(await screen.findAllByRole('button', { name: BOTON })).toHaveLength(1)
  expect(screen.getAllByText('Verificación en dos pasos activa')).toHaveLength(2)
})

it('pide la contraseña de quien lo hace antes de restablecer', async () => {
  const user = userEvent.setup()
  renderUsers()

  await user.click(await screen.findByRole('button', { name: BOTON }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/pasa a entrar solo con contraseña/)).toBeInTheDocument()
  const confirm = within(dialog).getByRole('button', { name: 'Restablecer' })
  expect(confirm).toBeDisabled()
  expect(api.current.calls('post', RESET)).toHaveLength(0)

  await user.type(within(dialog).getByLabelText('Tu contraseña'), 'secreta-123')
  await user.click(confirm)

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(api.current.calls('post', RESET).map((request) => request.body)).toEqual([{ current_password: 'secreta-123', code: null }])
  expect(toastMock.success).toHaveBeenCalledWith('Berta ya entra solo con su contraseña', expect.anything())
})

it('si quien lo hace tiene su propia verificación, también pide su código', async () => {
  const user = userEvent.setup()
  renderUsers({ myMfa: true })

  await user.click(await screen.findByRole('button', { name: BOTON }))
  const dialog = await screen.findByRole('dialog')
  await user.type(within(dialog).getByLabelText('Tu contraseña'), 'secreta-123')
  const confirm = within(dialog).getByRole('button', { name: 'Restablecer' })
  expect(confirm).toBeDisabled()
  await user.type(await within(dialog).findByLabelText('Tu código de verificación'), '123456')
  await user.click(confirm)

  await waitFor(() => expect(api.current.calls('post', RESET).map((request) => request.body)).toEqual([
    { current_password: 'secreta-123', code: '123456' },
  ]))
})

it('avisa cuando el correo a los administradores no salió', async () => {
  const user = userEvent.setup()
  renderUsers({ notified: false })

  await user.click(await screen.findByRole('button', { name: BOTON }))
  const dialog = await screen.findByRole('dialog')
  await user.type(within(dialog).getByLabelText('Tu contraseña'), 'secreta-123')
  await user.click(within(dialog).getByRole('button', { name: 'Restablecer' }))

  await waitFor(() => expect(toastMock.warning).toHaveBeenCalledTimes(1))
  expect(toastMock.warning.mock.calls[0][1].description).toMatch(/el aviso por correo no salió/)
  expect(toastMock.success).not.toHaveBeenCalled()
})

it('una contraseña equivocada se explica y no cierra el diálogo', async () => {
  const user = userEvent.setup()
  renderUsers()
  api.current.on('post', RESET, { status: 400, data: { detail: 'La contraseña actual es incorrecta' } })

  await user.click(await screen.findByRole('button', { name: BOTON }))
  const dialog = await screen.findByRole('dialog')
  await user.type(within(dialog).getByLabelText('Tu contraseña'), 'mala')
  await user.click(within(dialog).getByRole('button', { name: 'Restablecer' }))

  expect(await within(dialog).findByRole('alert')).toHaveTextContent('La contraseña actual es incorrecta')
  expect(toastMock.success).not.toHaveBeenCalled()
})
