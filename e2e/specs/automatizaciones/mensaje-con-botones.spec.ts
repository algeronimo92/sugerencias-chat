import { flow } from '../../fixtures/crm'
import { expect, test } from '../../fixtures/test'

// Por JSON: el contrato tipa el flujo como JSON abierto, sin los literales.
/** Un mensaje de texto que sigue por su única salida. */
const DEFINICION = JSON.parse(JSON.stringify({
  conditions: {},
  nodes: [
    { id: 'trigger-1', type: 'trigger', position: { x: 60, y: 200 }, data: { trigger_type: 'conversation_started' } },
    { id: 'mensaje', type: 'action', position: { x: 380, y: 200 }, data: { action: { type: 'send_message', text: '¿Quieres agendar tu evaluación?' } } },
    { id: 'end-1', type: 'end', position: { x: 780, y: 200 }, data: { label: 'Fin', close_conversation: false } },
  ],
  edges: [
    { id: 'e1', source: 'trigger-1', target: 'mensaje', source_handle: 'next' },
    { id: 'e2', source: 'mensaje', target: 'end-1', source_handle: 'next' },
  ],
}))

const BIENVENIDA = {
  ...flow(50, 'Bienvenida'),
  trigger_type: 'conversation_started' as const,
  flow_definition: DEFINICION as ReturnType<typeof flow>['flow_definition'],
  published_flow_definition: DEFINICION as ReturnType<typeof flow>['published_flow_definition'],
}

test.beforeEach(({ api }) => {
  api
    .on('get', '/api/automations', [BIENVENIDA])
    .on('get', '/api/templates', [])
    .on('get', '/api/users', [])
    .on('get', '/api/tags', [])
    .on('get', '/api/media-library', [])
})

// Los botones viven en el bloque Pregunta, aparte en la paleta. Quien los
// buscaba en «Acción → Escribirle al cliente» no los veía y concluía que no se
// podían mandar (2026-12-09).
test('«Enviar mensaje con botones» está entre las formas de escribirle al cliente', async ({ page }, info) => {
  await page.goto(`/automations?automatizacion=${BIENVENIDA.id}&bloque=mensaje`)

  await page.getByRole('combobox', { name: 'Acción' }).click()
  await page.screenshot({ path: `test-results/mensaje-con-botones-selector-${info.project.name}.png` })
  await page.getByRole('option', { name: 'Enviar mensaje con botones' }).click()

  // El paso pasó a ser una Pregunta y conserva el texto que ya estaba escrito.
  await expect(page.getByRole('textbox', { name: 'Mensaje' })).toHaveValue('¿Quieres agendar tu evaluación?')
  await page.getByPlaceholder('Botón 1').fill('Sí, agendar')
  await page.getByRole('button', { name: 'Agregar botón' }).click()
  await page.getByPlaceholder('Botón 2').fill('Más información')

  // Sigue en su lugar (lo que llegaba, llega) y sus salidas son las de una
  // Pregunta; «Siguiente» dejó de existir y su conexión se fue con ella.
  const step = page.locator('.react-flow__node').filter({ hasText: '¿Quieres agendar tu evaluación?' })
  for (const output of ['Sí, agendar', 'Más información', 'Otra respuesta']) {
    await expect(step.getByText(output, { exact: true })).toBeAttached()
  }
  await expect(page.getByRole('region', { name: 'Llega desde' })).not.toContainText('Ningún paso conecta con este.')
  await expect(page.getByRole('region', { name: 'Sale hacia' })).toContainText('Sin conexiones.')
  await expect(page.getByText('El paso ahora es una Pregunta con botones.')).toBeVisible()
  await page.screenshot({ path: `test-results/mensaje-con-botones-pregunta-${info.project.name}.png` })
})
