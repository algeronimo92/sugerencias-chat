import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { installFakeApi } from '../../../../../test/fakeApi'
import { createTestQueryClient, queryWrapper } from '../../../../../test/queryWrapper'
import type { Organization } from '../../../types'
import { BusinessAccess } from './BusinessAccess'

const api = installFakeApi()

const NEGOCIO = { id: 'org-1', name: 'Clínica Norte' } as Organization
const ADMINS = '/api/platform/organizations/org-1/admins'
const RESET = `${ADMINS}/2/reset-mfa`
const BERTA = { id: 2, name: 'Berta', email: 'berta@clinica.com', is_active: true, mfa_enabled: true }
const CARO = { id: 3, name: 'Caro', email: 'caro@clinica.com', is_active: true, mfa_enabled: false }

function renderAccess() {
  return render(<BusinessAccess organizacion={NEGOCIO} />, { wrapper: queryWrapper(createTestQueryClient()) })
}

it('solo deja restablecer a quien la tiene activa', async () => {
  api.current.on('get', ADMINS, { data: [BERTA, CARO] })
  renderAccess()

  expect(await screen.findByText('berta@clinica.com')).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Restablecer' })).toHaveLength(1)
  expect(screen.getByText('Sin activar')).toBeInTheDocument()
})

it('restablecer pide la contraseña del operador y dice si el aviso salió', async () => {
  api.current.on('get', ADMINS, { data: [BERTA] }).on('post', RESET, { data: { notified: false } })
  const user = userEvent.setup()
  renderAccess()

  await user.click(await screen.findByRole('button', { name: 'Restablecer' }))
  const dialog = await screen.findByRole('dialog')
  const confirm = within(dialog).getByRole('button', { name: 'Restablecer' })
  expect(confirm).toBeDisabled()
  await user.type(within(dialog).getByLabelText('Tu contraseña del panel'), 'clave-panel')
  await user.click(confirm)

  expect(await screen.findByRole('status')).toHaveTextContent(/Berta ya entra solo con su contraseña.*El aviso por correo no salió/)
  expect(api.current.calls('post', RESET).map((request) => request.body)).toEqual([{ current_password: 'clave-panel' }])
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('una contraseña equivocada no restablece nada y lo explica', async () => {
  api.current.on('get', ADMINS, { data: [BERTA] }).on('post', RESET, { status: 400, data: { detail: 'La contraseña es incorrecta' } })
  const user = userEvent.setup()
  renderAccess()

  await user.click(await screen.findByRole('button', { name: 'Restablecer' }))
  const dialog = await screen.findByRole('dialog')
  await user.type(within(dialog).getByLabelText('Tu contraseña del panel'), 'mala')
  await user.click(within(dialog).getByRole('button', { name: 'Restablecer' }))

  expect(await within(dialog).findByText('La contraseña es incorrecta')).toBeInTheDocument()
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})
