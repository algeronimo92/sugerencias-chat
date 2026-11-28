/**
 * Caracterización del armazón de la aplicación (fase 0 del refactor).
 *
 * Monta la app completa contra un backend falso y fija lo que decide el
 * armazón: qué se muestra según la sesión, quién entra a cada ruta, qué pasa
 * cuando cualquier request devuelve 401 y cómo se resuelven las rutas que no
 * son del CRM (panel de plataforma y enlaces de cuenta). La fase 4 migra el
 * router y la fase 6 los permisos: este test tiene que seguir pasando igual.
 */

import { configure, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import client from '../shared/http/client'
import { SESSION_CHECK_TIMEOUT_MS } from '../shared/auth'
import { ME_QUERY_KEY, queryClient } from '../shared/queryClient'
import { installFakeApi, networkError } from '../test/fakeApi'
import { installFakeSocket } from '../test/fakeSocket'
import App from './App'

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false, () => {}], updateServiceWorker: () => {} }),
}))

const api = installFakeApi()
installFakeSocket()

// Estos tests montan la app entera y cargan sus pantallas de forma diferida:
// con la suite corriendo en paralelo, el segundo que espera `findBy` por
// defecto se queda corto sin que haya nada roto.
configure({ asyncUtilTimeout: 5_000 })

// Cerrar sesión vive en el menú de la cuenta del riel: hay que abrirlo antes.
// "Menú de la cuenta" es también la señal de que el shell ya cargó.
async function signOutFromAccountMenu() {
  await userEvent.click(await screen.findByRole('button', { name: 'Menú de la cuenta' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Cerrar sesión' }))
}

const ADMIN = { id: 1, email: 'admin@clinica.test', name: 'Admin', role: 'admin' }
const SELLER = { id: 2, email: 'vendedor@clinica.test', name: 'Vendedor', role: 'vendedor' }
const ANALYST = { id: 3, email: 'analista@clinica.test', name: 'Ana', role: 'analista' }

function at(path: string) {
  window.history.replaceState({}, '', path)
}

function crmDefaults() {
  api.current
    .on('get', '/api/chats', { data: { items: [], has_more: false } })
    .on('get', '/api/chats/unread-count', { data: { count: 0 } })
    .on('get', '/api/notifications', { data: { items: [], has_more: false, unread_count: 0 } })
    .on('get', '/api/auth/pin/status', { data: { available: false, locked_seconds: 0 } })
}

beforeEach(() => {
  queryClient.clear()
  crmDefaults()
})

describe('sesión', () => {
  it('sin backend muestra el aviso de conexión y reintenta', async () => {
    let attempts = 0
    api.current.on('get', '/api/auth/me', () => {
      attempts += 1
      if (attempts === 1) throw networkError()
      return { data: ADMIN }
    })
    at('/')
    render(<App />)

    expect(await screen.findByText('No se pudo establecer conexión con el servidor.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar conexión' }))
    expect(await screen.findByRole('button', { name: 'Menú de la cuenta' })).toBeInTheDocument()
  })

  it('si el servidor no contesta, el spinner de arranque da paso al aviso de conexión', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    api.current.on('get', '/api/auth/me', () => new Promise<never>(() => {}))
    at('/')
    render(<App />)

    // A mitad del plazo y no a 1 ms del vencimiento: con shouldAdvanceTime el
    // tiempo real que tarda el render se suma al simulado, y en CI cargado ese
    // milímetro se pasaba y el aviso ya estaba (falló así en el PR #238).
    await vi.advanceTimersByTimeAsync(SESSION_CHECK_TIMEOUT_MS / 2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await vi.advanceTimersByTimeAsync(SESSION_CHECK_TIMEOUT_MS / 2)
    expect(await screen.findByText('No se pudo establecer conexión con el servidor.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reintentar conexión' })).toBeInTheDocument()
  })

  it('con la app ya abierta, una consulta de sesión lenta no saca del CRM', async () => {
    let attempts = 0
    api.current.on('get', '/api/auth/me', () => {
      attempts += 1
      return attempts === 1 ? { data: SELLER } : new Promise<never>(() => {})
    })
    at('/')
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Menú de la cuenta' })).toBeInTheDocument()

    vi.useFakeTimers({ shouldAdvanceTime: true })
    void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY })
    await waitFor(() => expect(attempts).toBe(2))
    await vi.advanceTimersByTimeAsync(SESSION_CHECK_TIMEOUT_MS * 4)

    expect(screen.getByRole('button', { name: 'Menú de la cuenta' })).toBeInTheDocument()
    expect(screen.queryByText('Backend no disponible')).not.toBeInTheDocument()
  })

  it('sin sesión muestra el login y al entrar abre el CRM', async () => {
    api.current.on('get', '/api/auth/me', { status: 401 })
    api.current.on('post', '/api/auth/login', { data: SELLER })
    at('/')
    render(<App />)

    await userEvent.type(await screen.findByLabelText('Correo electrónico'), 'vendedor@clinica.test')
    await userEvent.type(screen.getByLabelText('Contraseña'), 'secreta-123')
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    expect(await screen.findByRole('button', { name: 'Menú de la cuenta' })).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/login').map(request => request.body)).toEqual([{
      email: 'vendedor@clinica.test', password: 'secreta-123', remember_device: true, mfa_code: null,
    }])
  })

  it('el código de 2FA se pide en un segundo paso, solo si la cuenta lo tiene', async () => {
    api.current.on('get', '/api/auth/me', { status: 401 })
    api.current.on('post', '/api/auth/login', request => {
      const body = request.body as { mfa_code: string | null }
      if (!body.mfa_code) {
        return { status: 403, data: { detail: { code: 'mfa_required', message: 'Ingresa el código' } } }
      }
      return { data: ADMIN }
    })
    at('/')
    render(<App />)

    // El primer paso ya no tiene campo de código: confundía a quien no tenía 2FA.
    await userEvent.type(await screen.findByLabelText('Correo electrónico'), 'admin@clinica.test')
    expect(screen.queryByLabelText(/Código de verificación/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Contraseña'), 'secreta-123')
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    // La señal del backend abre el paso del código, sin mostrarse como error.
    await userEvent.type(await screen.findByLabelText('Código de verificación'), '123456')
    expect(screen.queryByText('Ingresa el código')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Verificar e ingresar' }))

    expect(await screen.findByRole('button', { name: 'Menú de la cuenta' })).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/login').map(request => (request.body as { mfa_code: string | null }).mfa_code))
      .toEqual([null, '123456'])
  })

  it('un login rechazado muestra el motivo del servidor', async () => {
    api.current.on('get', '/api/auth/me', { status: 401 })
    api.current.on('post', '/api/auth/login', { status: 401, data: { detail: 'Credenciales inválidas' } })
    at('/')
    render(<App />)

    await userEvent.type(await screen.findByLabelText('Correo electrónico'), 'vendedor@clinica.test')
    await userEvent.type(screen.getByLabelText('Contraseña'), 'mala')
    await userEvent.click(screen.getByRole('button', { name: /Ingresar a/ }))

    expect(await screen.findByText('Credenciales inválidas')).toBeInTheDocument()
  })

  it('un 401 en cualquier request vuelve al login', async () => {
    api.current.on('get', '/api/auth/me', { data: SELLER })
    at('/')
    render(<App />)
    await screen.findByRole('button', { name: 'Menú de la cuenta' })

    api.current.on('get', '/api/auth/me', { status: 401 })
    api.current.on('get', '/api/cualquier-cosa', { status: 401 })
    await client.get('/api/cualquier-cosa').catch(() => undefined)

    expect(await screen.findByLabelText('Correo electrónico')).toBeInTheDocument()
  })

  // El dashboard compara al equipo por nombre: por ahora lo leen solo admin y
  // analista. Un enlace guardado no puede dejar al vendedor frente a un error.
  it('un vendedor que abre /dashboard vuelve a sus chats sin pedir las métricas', async () => {
    api.current.on('get', '/api/auth/me', { data: SELLER })
    at('/dashboard')
    render(<App />)

    await screen.findByRole('button', { name: 'Menú de la cuenta' })
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    // El riel usa enlaces: buscar un botón haría pasar la aserción siempre.
    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument()
    expect(api.current.calls('get', '/api/dashboard')).toEqual([])
  })

  it('cerrar sesión avisa al servidor y vuelve al login', async () => {
    api.current.on('get', '/api/auth/me', { data: SELLER })
    api.current.on('post', '/api/auth/logout', () => {
      // El servidor cierra la sesión: desde ahí nada la reconoce.
      api.current.on('get', /.*/, { status: 401 })
      return { status: 204 }
    })
    at('/')
    render(<App />)

    await signOutFromAccountMenu()

    expect(await screen.findByLabelText('Correo electrónico')).toBeInTheDocument()
    expect(api.current.calls('post', '/api/auth/logout')).toHaveLength(1)
  })

  it('si cerrar sesión falla igual vuelve al login', async () => {
    api.current.on('get', '/api/auth/me', { data: SELLER })
    api.current.on('post', '/api/auth/logout', () => {
      throw networkError()
    })
    at('/')
    render(<App />)

    await signOutFromAccountMenu()

    expect(await screen.findByLabelText('Correo electrónico')).toBeInTheDocument()
  })
})

describe('autorización de rutas', () => {
  it.each(['/templates', '/media-library', '/automations', '/catalogs', '/integraciones', '/configuracion/avisos', '/ai-assistant'])(
    'un vendedor que entra a %s vuelve a la bandeja',
    async path => {
      api.current.on('get', '/api/auth/me', { data: SELLER })
      at(path)
      render(<App />)

      await screen.findByRole('button', { name: 'Menú de la cuenta' })
      await waitFor(() => expect(window.location.pathname).toBe('/'))
    },
  )

  it('un admin entra a las rutas de administración', async () => {
    api.current.on('get', '/api/auth/me', { data: ADMIN })
    at('/templates')
    render(<App />)

    await screen.findByRole('button', { name: 'Menú de la cuenta' })
    await waitFor(() => expect(api.current.calls('get', '/api/templates').length).toBeGreaterThan(0))
    expect(window.location.pathname).toBe('/templates')
  })

  it('la configuración del negocio solo la ve un admin', async () => {
    api.current.on('get', '/api/auth/me', { data: SELLER })
    at('/')
    render(<App />)

    await screen.findByRole('button', { name: 'Menú de la cuenta' })
    expect(screen.queryByRole('button', { name: 'Configuración' })).not.toBeInTheDocument()
  })

  it('una ruta desconocida vuelve a la bandeja', async () => {
    api.current.on('get', '/api/auth/me', { data: SELLER })
    at('/no-existe')
    render(<App />)

    await screen.findByRole('button', { name: 'Menú de la cuenta' })
    await waitFor(() => expect(window.location.pathname).toBe('/'))
  })
})

describe('analista', () => {
  it.each(['/', '/kanban', '/tasks', '/templates', '/no-existe'])(
    'desde %s va al dashboard, la única vista que ve',
    async path => {
      api.current.on('get', '/api/auth/me', { data: ANALYST })
      at(path)
      render(<App />)

      await screen.findByRole('button', { name: 'Menú de la cuenta' })
      await waitFor(() => expect(window.location.pathname).toBe('/dashboard'))
      const nav = screen.getByRole('navigation', { name: 'Vista principal' })
      expect(within(nav).getAllByRole('link').map(link => link.textContent)).toEqual(['Dashboard'])
    },
  )

  it('no pide chats, no leídos ni notificaciones, y no puede reportar problemas', async () => {
    api.current.on('get', '/api/auth/me', { data: ANALYST })
    at('/dashboard')
    render(<App />)

    await screen.findByRole('button', { name: 'Menú de la cuenta' })
    // El dashboard se carga de forma diferida y trae la librería de gráficos:
    // con la suite en paralelo tarda más que el resto de las pantallas.
    await waitFor(() => expect(api.current.calls('get', '/api/dashboard').length).toBeGreaterThan(0), { timeout: 15_000 })
    expect(screen.getByText('Analista')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reportar un problema' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Configuración' })).not.toBeInTheDocument()
    expect(api.current.calls('get', '/api/chats')).toEqual([])
    expect(api.current.calls('get', '/api/chats/unread-count')).toEqual([])
    expect(api.current.calls('get', '/api/notifications')).toEqual([])
  })
})

describe('rutas fuera del CRM', () => {
  it('/platform abre el panel de plataforma con su propia sesión', async () => {
    api.current.on('get', '/api/platform/auth/me', { status: 401 })
    at('/platform')
    render(<App />)

    expect(await screen.findByText('Ingresa al panel')).toBeInTheDocument()
    expect(api.current.calls('get', '/api/auth/me')).toEqual([])
  })

  it('un enlace de recuperación abre la pantalla de nueva contraseña sin pedir sesión', async () => {
    api.current.on('get', '/api/auth/action-token/tok-1', {
      data: { purpose: 'password_reset', email: 'ana@clinica.test', name: 'Ana' },
    })
    at('/reset-password?token=tok-1')
    render(<App />)

    expect(await screen.findByText('Crea una nueva contraseña')).toBeInTheDocument()
    expect(api.current.calls('get', '/api/auth/me')).toEqual([])
  })

  it('una invitación saluda a la persona invitada', async () => {
    api.current.on('get', '/api/auth/action-token/tok-2', {
      data: { purpose: 'invitation', email: 'luis@clinica.test', name: 'Luis' },
    })
    at('/accept-invitation?token=tok-2')
    render(<App />)

    expect(await screen.findByText('Hola, Luis')).toBeInTheDocument()
  })
})


it('al entrar como vendedor pide todas las conversaciones permitidas sin imponer su id', async () => {
  api.current.on('get', '/api/auth/me', { data: SELLER })
  at('/')
  render(<App />)
  await screen.findByRole('button', { name: 'Menú de la cuenta' })
  await waitFor(() => expect(api.current.calls('get', '/api/chats').length).toBeGreaterThan(0))
  expect(api.current.calls('get', '/api/chats').every(request => request.params.seller_id == null)).toBe(true)
})
