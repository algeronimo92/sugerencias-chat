/**
 * Caracterización del acceso: contraseña, verificación en dos pasos, PIN del
 * dispositivo, recuperación e invitaciones. Hasta acá la feature no tenía
 * ningún test y es la puerta de toda la app.
 *
 * Intercepta la red (src/test/fakeApi.ts): lo que se fija es lo que viaja y
 * lo que ve la persona, no qué función interna se llama.
 */

import type { QueryClient } from '@tanstack/react-query'
import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { installFakeApi } from '../../test/fakeApi'
import { createTestQueryClient } from '../../test/queryWrapper'
import { AccountActionPage } from './components/AccountActionPage'
import { AccountSecurityDialog } from './components/AccountSecurityDialog'
import { LoginPage } from './components/LoginPage'
import { authKeys } from './keys'

const toastMock = vi.hoisted(() => ({ warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

const api = installFakeApi()
let queryClient: QueryClient

const ANA = { id: 7, name: 'Ana Torres', email: 'ana@clinica.com', role: 'vendedor' }

function mount(ui: ReactNode) {
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

function mfaRequired(message = 'Ingresa el código de tu app de autenticación') {
  return { status: 403, data: { detail: { code: 'mfa_required', message } } }
}

beforeEach(() => {
  vi.clearAllMocks()
  queryClient = createTestQueryClient()
  // Sin PIN en este dispositivo, salvo que el test diga otra cosa.
  api.current.on('get', '/api/auth/pin/status', { data: { available: false, locked_seconds: 0 } })
})

async function fillCredentials(email = 'ana@clinica.com', password = 'secreta-123') {
  await userEvent.type(await screen.findByLabelText('Correo electrónico'), email)
  await userEvent.type(screen.getByLabelText('Contraseña'), password)
}

describe('ingreso con contraseña', () => {
  it('manda las credenciales y deja la sesión en caché', async () => {
    api.current.on('post', '/api/auth/login', { data: ANA })
    mount(<LoginPage />)

    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    await waitFor(() => expect(queryClient.getQueryData(authKeys.me)).toEqual(ANA))
    expect(api.current.calls('post', '/api/auth/login').map(request => request.body)).toEqual([
      { email: 'ana@clinica.com', password: 'secreta-123', remember_device: true, mfa_code: null },
    ])
  })

  it('no manda nada si falta el correo o la contraseña', async () => {
    mount(<LoginPage />)

    await userEvent.click(await screen.findByRole('button', { name: /Ingresar a/ }))

    expect(await screen.findByText('Ingresa tu email.')).toBeInTheDocument()
    expect(screen.getByText('Ingresa tu contraseña.')).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/login')).toEqual([])
  })

  it('muestra el error del servidor si la contraseña no es correcta', async () => {
    api.current.on('post', '/api/auth/login', { status: 401, data: { detail: 'Correo o contraseña incorrectos' } })
    mount(<LoginPage />)

    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    expect(await screen.findByText('Correo o contraseña incorrectos')).toBeInTheDocument()
    expect(queryClient.getQueryData(authKeys.me)).toBeUndefined()
  })
})

describe('verificación en dos pasos', () => {
  it('pide el código solo cuando el servidor lo exige y lo manda con las mismas credenciales', async () => {
    api.current.on('post', '/api/auth/login', request =>
      (request.body as { mfa_code: string | null }).mfa_code ? { data: ANA } : mfaRequired())
    mount(<LoginPage />)

    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    // «Falta el código» no se muestra como error: es el paso siguiente.
    expect(await screen.findByText('Confirma que eres tú')).toBeInTheDocument()
    expect(screen.queryByText('Ingresa el código de tu app de autenticación')).not.toBeInTheDocument()
    const verify = screen.getByRole('button', { name: 'Verificar e ingresar' })
    expect(verify).toBeDisabled()

    // Solo dígitos, y hasta seis.
    await userEvent.type(screen.getByLabelText('Código de verificación'), '12a34567')
    expect(screen.getByLabelText('Código de verificación')).toHaveValue('123456')
    await userEvent.click(verify)

    await waitFor(() => expect(queryClient.getQueryData(authKeys.me)).toEqual(ANA))
    expect(api.current.calls('post', '/api/auth/login').at(-1)?.body).toEqual({
      email: 'ana@clinica.com', password: 'secreta-123', remember_device: true, mfa_code: '123456',
    })
    expect(api.current.calls('get', '/api/auth/mfa/status')).toEqual([])
    expect(toastMock.warning).not.toHaveBeenCalled()
  })

  it('dice que el código no sirve y deja corregirlo', async () => {
    api.current.on('post', '/api/auth/login', request =>
      (request.body as { mfa_code: string | null }).mfa_code
        ? { status: 403, data: { detail: { code: 'mfa_invalid', message: 'El código no es válido' } } }
        : mfaRequired())
    mount(<LoginPage />)
    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    await userEvent.type(await screen.findByLabelText('Código de verificación'), '000000')
    await userEvent.click(screen.getByRole('button', { name: 'Verificar e ingresar' }))

    expect(await screen.findByText('El código no es válido')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Código de verificación'), '{backspace}')
    expect(screen.queryByText('El código no es válido')).not.toBeInTheDocument()
  })

  it('acepta un código de recuperación con o sin guiones', async () => {
    api.current.on('post', '/api/auth/login', mfaRequired())
    mount(<LoginPage />)
    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    await userEvent.click(await screen.findByRole('button', { name: /usar un código de recuperación/ }))
    const field = screen.getByLabelText('Código de recuperación')
    await userEvent.type(field, 'abcde-12345-fffff-0000')
    expect(screen.getByRole('button', { name: 'Verificar e ingresar' })).toBeDisabled()
    await userEvent.type(field, '9')

    expect(field).toHaveValue('ABCDE-12345-FFFFF-00009')
    expect(screen.getByRole('button', { name: 'Verificar e ingresar' })).toBeEnabled()
  })

  it('entrar con un código de recuperación avisa cuántos quedan; con el de la app, no', async () => {
    api.current
      .on('post', '/api/auth/login', request =>
        (request.body as { mfa_code: string | null }).mfa_code ? { data: ANA } : mfaRequired())
      .on('get', '/api/auth/mfa/status', { data: { enabled: true, recovery_codes_remaining: 3 } })
    mount(<LoginPage />)
    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))
    await userEvent.click(await screen.findByRole('button', { name: /usar un código de recuperación/ }))
    await userEvent.type(screen.getByLabelText('Código de recuperación'), 'abcde12345fffff00009')
    await userEvent.click(screen.getByRole('button', { name: 'Verificar e ingresar' }))

    await waitFor(() => expect(toastMock.warning).toHaveBeenCalledTimes(1))
    expect(toastMock.warning.mock.calls[0][0]).toBe('Entraste con un código de recuperación: te quedan 3')
    expect(toastMock.warning.mock.calls[0][1].description).toMatch(/desactiva la verificación en dos pasos y actívala de nuevo/)
  })

  it('sin teléfono ni códigos, dice a quién pedirle el restablecimiento', async () => {
    api.current.on('post', '/api/auth/login', mfaRequired())
    mount(<LoginPage />)
    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    await userEvent.click(await screen.findByText('¿No tienes tu teléfono ni tus códigos?'))

    expect(screen.getByText(/otro administrador de tu negocio.*Configuración → Usuarios/s)).toBeVisible()
    expect(screen.getByText(/soporte del sistema/)).toBeVisible()
  })

  it('«Usar otra cuenta» vuelve al formulario y borra la contraseña', async () => {
    api.current.on('post', '/api/auth/login', mfaRequired())
    mount(<LoginPage />)
    await fillCredentials()
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    await userEvent.click(await screen.findByRole('button', { name: 'Usar otra cuenta' }))

    expect(await screen.findByLabelText('Contraseña')).toHaveValue('')
  })
})

describe('acceso rápido con PIN', () => {
  beforeEach(() => {
    api.current.on('get', '/api/auth/pin/status', {
      data: { available: true, user_name: 'Ana Torres', masked_email: 'a***@clinica.com', locked_seconds: 0 },
    })
  })

  it('saluda a quien usa el dispositivo y entra con los cuatro dígitos', async () => {
    api.current.on('post', '/api/auth/pin/login', { data: ANA })
    mount(<LoginPage />)

    expect(await screen.findByText('Hola, Ana')).toBeInTheDocument()
    const submit = screen.getByRole('button', { name: 'Ingresar con PIN' })
    expect(submit).toBeDisabled()
    await userEvent.type(screen.getByLabelText('PIN de 4 dígitos'), '12x34')
    await userEvent.click(submit)

    await waitFor(() => expect(queryClient.getQueryData(authKeys.me)).toEqual(ANA))
    expect(api.current.calls('post', '/api/auth/pin/login').map(request => request.body)).toEqual([{ pin: '1234' }])
  })

  it('muestra el rechazo del PIN y permite pasar a correo y contraseña', async () => {
    api.current.on('post', '/api/auth/pin/login', { status: 401, data: { detail: 'PIN incorrecto' } })
    mount(<LoginPage />)

    await userEvent.type(await screen.findByLabelText('PIN de 4 dígitos'), '9999')
    await userEvent.click(screen.getByRole('button', { name: 'Ingresar con PIN' }))
    expect(await screen.findByText('PIN incorrecto')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Acceder con correo y contraseña' }))
    expect(await screen.findByLabelText('Correo electrónico')).toBeInTheDocument()
    expect(screen.queryByText('PIN incorrecto')).not.toBeInTheDocument()
  })
})

describe('recuperar la contraseña', () => {
  it('pide el enlace por correo y confirma sin decir si la cuenta existe', async () => {
    api.current.on('post', '/api/auth/forgot-password', { status: 204 })
    mount(<LoginPage />)

    await userEvent.click(await screen.findByRole('button', { name: '¿Olvidaste tu contraseña?' }))
    await userEvent.type(screen.getByLabelText('Correo electrónico'), '  ana@clinica.com ')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar enlace' }))

    expect(await screen.findByText('Revisa tu correo')).toBeInTheDocument()
    expect(screen.getByText(/Si existe una cuenta activa/)).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/forgot-password').map(request => request.body)).toEqual([
      { email: 'ana@clinica.com' },
    ])
  })
})

describe('enlace de invitación o de recuperación', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))

  function openLink(token: string) {
    window.history.replaceState(null, '', `/cuenta?token=${token}`)
  }

  async function choosePassword(password: string, confirmation = password) {
    await userEvent.type(await screen.findByLabelText(/^Nueva contraseña/), password)
    await userEvent.type(screen.getByLabelText(/^Repite la contraseña/), confirmation)
  }

  it('la invitación saluda por nombre, exige 10 caracteres iguales y activa la cuenta', async () => {
    openLink('inv-1')
    api.current.on('get', '/api/auth/action-token/inv-1', {
      data: { purpose: 'invitation', name: 'Ana Torres', email: 'ana@clinica.com' },
    })
    api.current.on('post', '/api/auth/accept-invitation', { status: 204 })
    mount(<AccountActionPage />)

    expect(await screen.findByText('Hola, Ana Torres')).toBeInTheDocument()
    expect(screen.getByText('Cuenta: ana@clinica.com')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Guardar contraseña' })

    await choosePassword('corta', 'corta')
    expect(save).toBeDisabled()
    await userEvent.clear(screen.getByLabelText(/^Nueva contraseña/))
    await userEvent.clear(screen.getByLabelText(/^Repite la contraseña/))
    await choosePassword('una-clave-larga', 'una-clave-largo')
    expect(screen.getByText('Las contraseñas no coinciden.')).toBeInTheDocument()
    expect(save).toBeDisabled()

    await userEvent.type(screen.getByLabelText(/^Repite la contraseña/), '{backspace}a')
    await userEvent.click(save)

    expect(await screen.findByText('Contraseña guardada')).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/accept-invitation').map(request => request.body)).toEqual([
      { token: 'inv-1', password: 'una-clave-larga' },
    ])
    expect(api.current.calls('post', '/api/auth/reset-password')).toEqual([])
  })

  it('la recuperación guarda por su propia ruta', async () => {
    openLink('rst-1')
    api.current.on('get', '/api/auth/action-token/rst-1', {
      data: { purpose: 'password_reset', name: 'Ana Torres', email: 'ana@clinica.com' },
    })
    api.current.on('post', '/api/auth/reset-password', { status: 204 })
    mount(<AccountActionPage />)

    expect(await screen.findByText('Crea una nueva contraseña')).toBeInTheDocument()
    await choosePassword('otra-clave-larga')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }))

    expect(await screen.findByText('Contraseña guardada')).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/reset-password').map(request => request.body)).toEqual([
      { token: 'rst-1', password: 'otra-clave-larga' },
    ])
  })

  it('un enlace vencido o usado lo dice y no muestra el formulario', async () => {
    openLink('viejo')
    api.current.on('get', '/api/auth/action-token/viejo', { status: 404, data: { detail: 'Enlace inválido' } })
    mount(<AccountActionPage />)

    expect(await screen.findByText('El enlace ya no está disponible')).toBeInTheDocument()
    expect(screen.queryByLabelText(/^Nueva contraseña/)).not.toBeInTheDocument()
  })
})

describe('acceso y seguridad de la cuenta', () => {
  const ADMIN = { ...ANA, role: 'admin' }

  beforeEach(() => {
    queryClient.setQueryData(authKeys.me, ADMIN)
    api.current
      .on('get', '/api/auth/me', { data: ADMIN })
      .on('get', '/api/auth/sessions', { data: [] })
      .on('get', '/api/auth/mfa/status', { data: { enabled: false } })
  })

  it('crear un PIN dice qué falta en vez de quedarse mudo, y lo guarda con la contraseña actual', async () => {
    api.current.on('post', '/api/auth/pin/setup', { data: { available: true, locked_seconds: 0 } })
    mount(<AccountSecurityDialog onClose={() => {}} />)

    await userEvent.type(await screen.findByLabelText('PIN'), '1234')
    await userEvent.type(screen.getByLabelText('Repetir PIN'), '1235')
    await userEvent.click(screen.getByRole('button', { name: 'Crear PIN' }))
    expect(await screen.findByText('Los dos PIN no coinciden.')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Repetir PIN'), '{backspace}4')
    await userEvent.click(screen.getByRole('button', { name: 'Crear PIN' }))
    expect(await screen.findByText('Escribe tu contraseña actual para confirmar el cambio.')).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/pin/setup')).toEqual([])

    await userEvent.type(screen.getByLabelText('Contraseña actual para confirmar'), 'secreta-123')
    await userEvent.click(screen.getByRole('button', { name: 'Crear PIN' }))

    expect(await screen.findByText('PIN configurado correctamente.')).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/pin/setup').map(request => request.body)).toEqual([
      { pin: '1234', current_password: 'secreta-123' },
    ])
  })

  it('activar la verificación en dos pasos muestra los códigos y obliga a guardarlos antes de salir', async () => {
    api.current
      .on('post', '/api/auth/mfa/start', { data: { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/CRM:ana?secret=JBSWY3DPEHPK3PXP' } })
      .on('post', '/api/auth/mfa/confirm', { data: { recovery_codes: ['AAAAA-11111-BBBBB-22222', 'CCCCC-33333-DDDDD-44444'] } })
    const onClose = vi.fn()
    mount(<AccountSecurityDialog onClose={onClose} />)

    await userEvent.type(await screen.findByLabelText('Contraseña para activar 2FA'), 'secreta-123')
    await userEvent.click(screen.getByRole('button', { name: 'Configurar 2FA' }))
    expect(await screen.findByRole('img', { name: /Código QR/ })).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Código para activar 2FA'), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Activar 2FA' }))

    expect(await screen.findByText('AAAAA-11111-BBBBB-22222')).toBeInTheDocument()
    // Mientras los códigos están en pantalla no se puede cerrar por la X.
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeDisabled()
    expect(api.current.calls('post', '/api/auth/mfa/start').map(request => request.body)).toEqual([{ current_password: 'secreta-123' }])
    expect(api.current.calls('post', '/api/auth/mfa/confirm').map(request => request.body)).toEqual([{ code: '123456' }])

    // Activarla cerró las sesiones: al confirmar, la app vuelve al login.
    await userEvent.click(screen.getByRole('button', { name: 'Ya guardé los códigos' }))
    expect(onClose).toHaveBeenCalled()
    expect(queryClient.getQueryData(authKeys.me)).toBeNull()
  })

  it('los códigos recién generados se pueden copiar y descargar', async () => {
    api.current
      .on('post', '/api/auth/mfa/start', { data: { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/CRM:ana?secret=JBSWY3DPEHPK3PXP' } })
      .on('post', '/api/auth/mfa/confirm', { data: { recovery_codes: ['AAAAA-11111-BBBBB-22222', 'CCCCC-33333-DDDDD-44444'] } })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const blobs: Blob[] = []
    // jsdom no trae las URL de blobs.
    URL.createObjectURL = (blob: Blob) => { blobs.push(blob); return 'blob:codigos' }
    URL.revokeObjectURL = vi.fn()
    const downloads: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download) })
    mount(<AccountSecurityDialog onClose={() => {}} />)

    await userEvent.type(await screen.findByLabelText('Contraseña para activar 2FA'), 'secreta-123')
    await userEvent.click(screen.getByRole('button', { name: 'Configurar 2FA' }))
    await userEvent.type(await screen.findByLabelText('Código para activar 2FA'), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Activar 2FA' }))

    await userEvent.click(await screen.findByRole('button', { name: 'Copiar' }))
    expect(await screen.findByRole('button', { name: 'Copiados' })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith('AAAAA-11111-BBBBB-22222\nCCCCC-33333-DDDDD-44444')

    await userEvent.click(screen.getByRole('button', { name: 'Descargar' }))
    expect(downloads).toEqual(['codigos-de-recuperacion.txt'])
    expect(await blobs[0].text()).toContain('AAAAA-11111-BBBBB-22222\nCCCCC-33333-DDDDD-44444')
  })

  it('con pocos códigos de recuperación avisa y dice cómo conseguir nuevos', async () => {
    api.current.on('get', '/api/auth/mfa/status', { data: { enabled: true, recovery_codes_remaining: 2 } })
    mount(<AccountSecurityDialog onClose={() => {}} />)

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Te quedan 2 códigos de recuperación. Para tener códigos nuevos, desactiva la verificación en dos pasos y vuelve a activarla.',
    )
  })

  it('con códigos de sobra solo dice cuántos hay', async () => {
    api.current.on('get', '/api/auth/mfa/status', { data: { enabled: true, recovery_codes_remaining: 8 } })
    mount(<AccountSecurityDialog onClose={() => {}} />)

    expect(await screen.findByText('Códigos de recuperación disponibles: 8')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
