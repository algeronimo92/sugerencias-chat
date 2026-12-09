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
  let activa = true
  api
    .on('get', '/api/platform/auth/me', { id: 'op', name: 'Operador', email: 'op@plataforma.test' })
    .on('get', '/api/platform/organizations', {
      head: 'abc',
      items: [{
        id: '1', name: 'Clínica Demo', status: 'active', schema_name: 'tenant_1', storage_prefix: 'tenant-1', plan: 'profesional',
        created_at: null, revision: 'abc', migration_status: 'ok', up_to_date: true, ai_enabled: true,
        ai_monthly_quota: null, domains: [{ id: 'd1', hostname: 'demo.cliniventas.test', is_primary: true }],
      }],
    })
    .on('get', '/api/platform/organizations/{organization_id}/admins', () => [
      { id: 2, name: 'Berta Ríos', email: 'berta@clinica.test', is_active: true, mfa_enabled: activa },
    ])
    .on('post', '/api/platform/organizations/{organization_id}/admins/{user_id}/reset-mfa', () => {
      activa = false
      return { notified: false }
    })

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
  await expect(page.getByText('Sin activar')).toBeVisible()
  await page.screenshot({ path: `test-results/plataforma-2fa-${info.project.name}.png` })
})

test('los códigos de recuperación se pueden copiar y descargar, y avisa cuando quedan pocos', async ({ page, api }, info) => {
  const codigos = ['AAAAA-11111-BBBBB-22222', 'CCCCC-33333-DDDDD-44444', 'EEEEE-55555-FFFFF-66666', 'GGGGG-77777-HHHHH-88888']
  let estado = { enabled: false, recovery_codes_remaining: 0 }
  api
    .on('get', '/api/auth/sessions', [])
    .on('get', '/api/auth/mfa/status', () => estado)
    .on('post', '/api/auth/mfa/start', { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/CRM:admin?secret=JBSWY3DPEHPK3PXP' })
    .on('post', '/api/auth/mfa/confirm', { recovery_codes: codigos })

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Conversaciones', level: 1 })).toBeVisible()
  if (info.project.name === 'celular') {
    await page.getByRole('button', { name: 'Acceso y seguridad' }).click()
  } else {
    await page.getByRole('button', { name: 'Menú de la cuenta' }).click()
    await page.getByRole('menuitem', { name: 'Acceso y seguridad' }).click()
  }
  const dialog = page.getByRole('dialog', { name: 'Acceso y seguridad' })
  await dialog.getByLabel('Contraseña para activar 2FA').fill('secreta-123')
  await dialog.getByRole('button', { name: 'Configurar 2FA' }).click()
  await dialog.getByLabel('Código para activar 2FA').fill('123456')
  await dialog.getByRole('button', { name: 'Activar 2FA' }).click()

  const descargar = dialog.getByRole('button', { name: 'Descargar' })
  await descargar.scrollIntoViewIfNeeded()
  await expectFullyOnScreen(descargar)
  const [archivo] = await Promise.all([page.waitForEvent('download'), descargar.click()])
  expect(archivo.suggestedFilename()).toBe('codigos-de-recuperacion.txt')
  await dialog.getByRole('button', { name: 'Copiar' }).click()
  await expect(dialog.getByRole('button', { name: 'Copiados' })).toBeVisible()
  await page.screenshot({ path: `test-results/codigos-recuperacion-${info.project.name}.png` })

  // Más adelante, con dos códigos: el aviso dice cómo conseguir nuevos.
  estado = { enabled: true, recovery_codes_remaining: 2 }
  await page.reload()
  if (info.project.name === 'celular') {
    await page.getByRole('button', { name: 'Acceso y seguridad' }).click()
  } else {
    await page.getByRole('button', { name: 'Menú de la cuenta' }).click()
    await page.getByRole('menuitem', { name: 'Acceso y seguridad' }).click()
  }
  const aviso = dialog.getByRole('status')
  await expect(aviso).toContainText('Te quedan 2 códigos de recuperación')
  await aviso.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/codigos-pocos-${info.project.name}.png` })
})

test('entrar con un código de recuperación avisa cuántos quedan', async ({ page, api }, info) => {
  let dentro = false
  api
    .on('get', '/api/auth/me', () => (dentro ? ADMIN : { status: 401, body: { detail: 'No autenticado' } }))
    .on('get', '/api/auth/mfa/status', { enabled: true, recovery_codes_remaining: 5 })
    .on('post', '/api/auth/login', ({ body }) => {
      if (!(body as { mfa_code: string | null }).mfa_code) {
        return { status: 403, body: { detail: { code: 'mfa_required', message: 'Ingresa el código de tu app de autenticación' } } }
      }
      dentro = true
      return ADMIN
    })

  await page.goto('/')
  await page.getByLabel('Correo electrónico').fill(ADMIN.email)
  await page.getByLabel('Contraseña', { exact: true }).fill('secreta-123')
  await page.getByRole('button', { name: /Ingresar a/ }).click()
  await page.getByRole('button', { name: /usar un código de recuperación/ }).click()
  await page.getByLabel('Código de recuperación').fill('ABCDE12345FFFFF00009')
  await page.getByRole('button', { name: 'Verificar e ingresar' }).click()

  // El aviso sale mientras la app pasa del login al CRM: tiene que seguir a la vista.
  await expect(page.getByRole('heading', { name: 'Conversaciones', level: 1 })).toBeVisible()
  const aviso = page.getByText('Entraste con un código de recuperación: te quedan 5')
  await expect(aviso).toBeVisible()
  await expectFullyOnScreen(aviso)
  await page.screenshot({ path: `test-results/codigo-recuperacion-aviso-${info.project.name}.png` })
})
