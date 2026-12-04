/**
 * Backend falso a nivel de red para los tests.
 *
 * Reemplaza el adaptador de axios del cliente compartido: los tests declaran
 * qué responde cada endpoint (método + ruta) y leen los requests que llegaron.
 * Como intercepta la red y no funciones internas, un test escrito así no se
 * rompe cuando se renombra o se mueve la función que hace el request: solo
 * cuando cambia lo que viaja por HTTP.
 *
 * Un request sin respuesta declarada contesta 404, como un endpoint que no
 * existe, y queda registrado igual para poder verificarlo.
 */

import { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, beforeEach } from 'vitest'

import client from '../shared/http/client'
import { asApiError, type ApiError } from '../shared/http/errors'

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'

export interface FakeRequest {
  method: Method
  path: string
  params: Record<string, unknown>
  body: unknown
}

export interface FakeReply {
  status?: number
  data?: unknown
}

type Responder = (request: FakeRequest) => FakeReply | Promise<FakeReply>

interface Route {
  method: Method
  matches: (path: string) => boolean
  respond: Responder
}

function toMatcher(pattern: string | RegExp): (path: string) => boolean {
  return typeof pattern === 'string' ? path => path === pattern : path => pattern.test(path)
}

function parseBody(data: unknown): unknown {
  // Un multipart se lee como sus campos; de un archivo basta con nombre y tipo.
  if (data instanceof FormData) {
    return Object.fromEntries([...data.entries()].map(([key, value]) => [
      key, typeof value === 'string' ? value : { name: value.name, type: value.type },
    ]))
  }
  if (typeof data !== 'string') return data ?? null
  try {
    return JSON.parse(data)
  } catch {
    return data
  }
}

/** Igual que el adaptador real: un pedido que declara `timeout` y no recibe
 * respuesta a tiempo falla sin respuesta, como si no hubiera llegado. */
function withinTimeout<T>(config: InternalAxiosRequestConfig, respond: () => Promise<T>): Promise<T> {
  const limit = config.timeout ?? 0
  if (!limit) return respond()
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new AxiosError(`timeout of ${limit}ms exceeded`, AxiosError.ECONNABORTED, config)),
      limit,
    )
    respond().then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

export class FakeApi {
  readonly requests: FakeRequest[] = []
  private routes: Route[] = []

  /** Declara la respuesta de un endpoint. La última declaración gana. */
  on(method: Method, pattern: string | RegExp, reply: FakeReply | Responder): this {
    const respond = typeof reply === 'function' ? reply : () => reply
    this.routes.unshift({ method, matches: toMatcher(pattern), respond })
    return this
  }

  /** Requests recibidos para un método y ruta. */
  calls(method: Method, pattern: string | RegExp): FakeRequest[] {
    const matches = toMatcher(pattern)
    return this.requests.filter(request => request.method === method && matches(request.path))
  }

  readonly adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const method = (config.method ?? 'get').toLowerCase() as Method
    const url = new URL(config.url ?? '', 'http://fake.test')
    const params: Record<string, unknown> = { ...Object.fromEntries(url.searchParams), ...(config.params ?? {}) }
    const request: FakeRequest = { method, path: url.pathname, params, body: parseBody(config.data) }
    this.requests.push(request)

    const route = this.routes.find(candidate => candidate.method === method && candidate.matches(request.path))
    const reply = route
      ? await withinTimeout(config, async () => route.respond(request))
      : { status: 404, data: { detail: 'Not Found' } }
    const status = reply.status ?? 200
    const response: AxiosResponse = {
      data: reply.data ?? null,
      status,
      statusText: String(status),
      headers: new AxiosHeaders(),
      config,
    }
    if (status >= 400) {
      throw new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_RESPONSE, config, null, response)
    }
    return response
  }
}

/** Para lanzar desde una respuesta declarada: el pedido no llegó al servidor. */
export function networkError(): AxiosError {
  return new AxiosError('Network Error', AxiosError.ERR_NETWORK)
}

/** El error que el cliente compartido entrega ante una respuesta `status`,
 *  para los tests que reemplazan una función del cliente en vez de la red. */
export function apiFailure(status: number, data: unknown = null): ApiError {
  const response = { status, data, statusText: '', headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() } } as AxiosResponse
  return asApiError(new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_RESPONSE, undefined, null, response))!
}

/** Instala un backend falso nuevo en el cliente compartido antes de cada test
 * del archivo. Se llama a nivel de módulo; `api.current` es el del test en
 * curso. */
export function installFakeApi(): { readonly current: FakeApi } {
  const handle = { current: new FakeApi() }
  let previous: typeof client.defaults.adapter
  beforeEach(() => {
    handle.current = new FakeApi()
    previous = client.defaults.adapter
    client.defaults.adapter = handle.current.adapter
  })
  afterEach(() => {
    client.defaults.adapter = previous
  })
  return handle
}

/** Una promesa que el test resuelve cuando quiere: sirve para observar el
 * estado intermedio (la burbuja optimista) antes de que el servidor conteste. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
