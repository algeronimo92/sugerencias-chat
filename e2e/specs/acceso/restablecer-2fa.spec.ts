import type { ApiResponse } from '../../../frontend/src/shared/http/contract'
import { ADMIN } from '../../fixtures/crm'
import { expectFullyOnScreen, expectNoPageOverflow } from '../../fixtures/screen'
import { expect, test } from '../../fixtures/test'

// Quien perdió el teléfono y los códigos de recuperación no tenía salida: el
// paso del código no decía a quién acudir y nadie podía restablecérsela.

type AppUser = ApiResponse<'/api/users', 'get'>[number]

const cuenta = (overrides: Partial<AppUser>): AppUser => ({
  id: 2, email: 'berta@clinica.test', name: 'Berta Ríos', role: 'admin', is_active: true,
  invitation_pending: false, phone: null, can_handle_calls: false, mfa_enabled: false, ...overrides,
})

test('otro administrador restablece la verificación en dos pasos desde Usuarios', async ({ page, api }, info) => {
  api
    .on('get', '/api/settings', [])
    .on('get', '/api/users', [
      cuenta({ id: ADMIN.id, email: ADMIN.email, name: ADMIN.name }),
      cuenta({ mfa_enabled: true }),
      cuenta({ id: 3, email: 'caro@clinica.test', name: 'Caro Paz', role: 'vendedor' }),
    ])
    .on('get', '/api/auth/mfa/status', { enabled: false, recovery_codes_remaining: 0 })
    .on('post', '/api/users/{user_id}/reset-mfa', { notified: true })

  await page.goto('/configuracion/usuarios')
  const reset = page.getByRole('button', { name: 'Restablecer verificación en dos pasos' })
  // Solo para Berta: Caro no la tiene y la propia se desactiva en Acceso y seguridad.
  await expect(reset).toHaveCount(1)
  await expect(page.getByText('Verificación en dos pasos activa')).toHaveCount(1)
  await expectNoPageOverflow(page)
  await page.screenshot({ path: `test-results/usuarios-2fa-${info.project.name}.png` })

  await reset.click()
  const dialog = page.getByRole('dialog', { name: /Restablecer la verificación en dos pasos de Berta Ríos/ })
  const confirm = dialog.getByRole('button', { name: 'Restablecer', exact: true })
  await expectFullyOnScreen(dialog)
  await expectFullyOnScreen(confirm)
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('Tu contraseña').fill('secreta-123')
  await page.screenshot({ path: `test-results/usuarios-2fa-dialogo-${info.project.name}.png` })
  await confirm.click()

  await expect(page.getByText('Berta Ríos ya entra solo con su contraseña')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(api.calls('post', '/api/users/{user_id}/reset-mfa').map(call => call.body)).toEqual([
    { current_password: 'secreta-123', code: null },
  ])
})

test('el paso del código dice a quién acudir sin teléfono ni códigos', async ({ page, api }, info) => {
  api
    .fail('get', '/api/auth/me', 401, 'No autenticado')
    .on('post', '/api/auth/login', () => ({
      status: 403,
      body: { detail: { code: 'mfa_required', message: 'Ingresa el código de tu app de autenticación' } },
    }))

  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill('berta@clinica.test')
  await page.getByLabel('Contraseña', { exact: true }).fill('secreta-123')
  await page.getByRole('button', { name: /Ingresar a/ }).click()

  await expect(page.getByRole('heading', { name: 'Confirma que eres tú' })).toBeVisible()
  await page.getByText('¿No tienes tu teléfono ni tus códigos?').click()
  const help = page.getByText(/otro administrador de tu negocio/)
  await expect(help).toBeVisible()
  await expectFullyOnScreen(page.getByRole('button', { name: 'Verificar e ingresar' }))
  await expectNoPageOverflow(page)
  await help.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/login-2fa-ayuda-${info.project.name}.png` })
})

test('el operador de plataforma se la restablece al único administrador de un negocio', async ({ page, api }, info) => {
  api
    .on('get', '/api/platform/auth/me', { id: 'op', name: 'Operador', email: 'op@plataforma.test' })
    .on('get', '/api/platform/organizations', {
      head: 'abc',
      items: [{
        id: '1', name: 'Clínica Demo', status: 'active', schema_name: 'tenant_1', storage_prefix: 'tenant-1',
        created_at: null, revision: 'abc', migration_status: 'ok', up_to_date: true, ai_enabled: true,
        ai_monthly_quota: null, domains: [{ id: 'd1', hostname: 'demo.cliniventas.test', is_primary: true }],
      }],
    })
    .on('get', '/api/platform/organizations/{organization_id}/admins', [
      { id: 2, name: 'Berta Ríos', email: 'berta@clinica.test', is_active: true, mfa_enabled: true },
    ])
    .on('post', '/api/platform/organizations/{organization_id}/admins/{user_id}/reset-mfa', { notified: false })

  await page.goto('/platform#negocios/1/acceso')
  await expect(page.getByRole('heading', { name: 'Verificación en dos pasos' })).toBeVisible()
  await expect(page.getByText('berta@clinica.test')).toBeVisible()
  await expectNoPageOverflow(page)

  await page.getByRole('button', { name: 'Restablecer', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /Restablecer la verificación en dos pasos de Berta Ríos/ })
  await expectFullyOnScreen(dialog)
  await dialog.getByLabel('Tu contraseña del panel').fill('clave-panel')
  await page.screenshot({ path: `test-results/plataforma-2fa-dialogo-${info.project.name}.png` })
  await dialog.getByRole('button', { name: 'Restablecer', exact: true }).click()

  // El correo no salió: el operador tiene que enterarse para avisar él.
  await expect(page.getByRole('status')).toContainText('El aviso por correo no salió')
  await page.screenshot({ path: `test-results/plataforma-2fa-${info.project.name}.png` })
})
