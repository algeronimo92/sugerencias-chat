import type { ApiResponse } from '../../../frontend/src/shared/http/contract'
import { flow } from '../../fixtures/crm'
import { expectFullyOnScreen } from '../../fixtures/screen'
import { expect, test } from '../../fixtures/test'

type Asset = ApiResponse<'/api/media-library', 'get'>[number]

const asset = (id: number, filename: string, content_type: string): Asset => ({
  id, filename, content_type, media_url: `/media/${filename}`, size_bytes: 59 * 1024,
  uploaded_by_user_id: 1, uploaded_by_name: 'Admin', created_at: '2026-12-01T10:00:00Z', use_count: 0, ai_description: null,
})

const CONVENCER = asset(1, 'convencer cliente.ogg', 'audio/ogg')
const VIDEO = asset(2, 'promo.mp4', 'video/mp4')
const SALUDO = asset(3, 'saludo.ogg', 'audio/ogg')

// Por JSON: el contrato tipa el flujo como JSON abierto, sin los literales.
const DEFINICION = JSON.parse(JSON.stringify({
  conditions: {},
  nodes: [
    { id: 'trigger-1', type: 'trigger', position: { x: 60, y: 200 }, data: { trigger_type: 'conversation_started' } },
    { id: 'audio', type: 'action', position: { x: 380, y: 200 }, data: { action: { type: 'send_audio', media_asset_id: null } } },
    { id: 'end-1', type: 'end', position: { x: 780, y: 200 }, data: { label: 'Fin', close_conversation: false } },
  ],
  edges: [
    { id: 'e1', source: 'trigger-1', target: 'audio', source_handle: 'next' },
    { id: 'e2', source: 'audio', target: 'end-1', source_handle: 'next' },
  ],
}))

const AUTOMATIZACION = {
  ...flow(60, 'Audio de bienvenida'),
  trigger_type: 'conversation_started' as const,
  flow_definition: DEFINICION as ReturnType<typeof flow>['flow_definition'],
  published_flow_definition: DEFINICION as ReturnType<typeof flow>['published_flow_definition'],
}

test.beforeEach(({ api }) => {
  let uploaded = false
  api
    .on('get', '/api/automations', [AUTOMATIZACION])
    .on('get', '/api/templates', [])
    .on('get', '/api/users', [])
    .on('get', '/api/tags', [])
    // Como el backend: con `kind` devuelve solo ese tipo.
    .on('get', '/api/media-library', request => {
      const all = uploaded ? [SALUDO, CONVENCER, VIDEO] : [CONVENCER, VIDEO]
      const kind = request.url.searchParams.get('kind')
      return kind ? all.filter(item => item.content_type.startsWith(`${kind}/`)) : all
    })
    .on('post', '/api/media-library', () => { uploaded = true; return SALUDO })
})

// Antes el selector solo dejaba elegir lo ya subido, y aunque abría en
// «Audios» dejaba pasar a videos e imágenes, que el paso no puede enviar
// (2026-12-09).
test('el paso «Enviar audio» deja subir el audio ahí mismo y solo ofrece audios', async ({ page, api }, info) => {
  await page.goto(`/automations?automatizacion=${AUTOMATIZACION.id}&bloque=audio`)
  await page.getByRole('button', { name: 'Elegir de la librería de medios' }).click()

  const picker = page.getByRole('dialog', { name: 'Elegir de la biblioteca' })
  await expect(picker.getByText('convencer cliente.ogg')).toBeVisible()
  await expect(picker.getByText('promo.mp4')).toHaveCount(0)
  await expect(picker.getByRole('button', { name: 'Videos' })).toHaveCount(0)
  await expectFullyOnScreen(picker.getByRole('button', { name: 'Subir audio' }))
  await page.screenshot({ path: `test-results/subir-audio-selector-${info.project.name}.png` })

  await picker.getByLabel('Subir audio').setInputFiles({ name: 'saludo.ogg', mimeType: 'audio/ogg', buffer: Buffer.from('hola') })

  // Sube, lo elige y cierra: el paso ya muestra el audio nuevo.
  await expect(picker).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Cambiar archivo' })).toBeVisible()
  await expect(page.getByRole('complementary').getByText('saludo.ogg').first()).toBeVisible()
  expect(api.calls('post', '/api/media-library')).toHaveLength(1)
})

test('soltar un video sobre el selector de audio lo rechaza y dice por qué', async ({ page, api }, info) => {
  await page.goto(`/automations?automatizacion=${AUTOMATIZACION.id}&bloque=audio`)
  await page.getByRole('button', { name: 'Elegir de la librería de medios' }).click()
  const picker = page.getByRole('dialog', { name: 'Elegir de la biblioteca' })
  await expect(picker.getByText('convencer cliente.ogg')).toBeVisible()

  const data = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['x'], 'promo.mp4', { type: 'video/mp4' }))
    return transfer
  })
  await picker.dispatchEvent('dragenter', { dataTransfer: data })
  await expect(picker.getByText('Suéltalo aquí para subirlo')).toBeVisible()
  await page.screenshot({ path: `test-results/subir-audio-arrastrando-${info.project.name}.png` })
  await picker.dispatchEvent('drop', { dataTransfer: data })

  await expect(picker.getByRole('alert')).toContainText('«promo.mp4» no es un audio')
  expect(api.calls('post', '/api/media-library')).toHaveLength(0)
})
