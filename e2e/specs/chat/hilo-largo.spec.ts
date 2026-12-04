import { message, sentMessage } from '../../fixtures/crm'
import { expect, test } from '../../fixtures/test'

const DAYS = 12
const PER_DAY = 8
const HOUR = 3_600_000

// Doce días de conversación: los de arriba quedan fuera de pantalla y el
// navegador deja de pintarlos (content-visibility), pero siguen en el DOM.
function longThread() {
  const items = []
  for (let day = DAYS; day >= 1; day -= 1) {
    for (let i = 0; i < PER_DAY; i += 1) {
      const sent_at = new Date(Date.now() - day * 24 * HOUR + i * 10 * 60_000).toISOString()
      const content = `Día ${day}, mensaje ${i + 1}. Quería saber si el tratamiento de esta semana sigue en pie y qué cuidados tengo que tener antes.`
      items.push(i % 2 ? sentMessage(content, { sent_at }) : message({ content, sent_at }))
    }
  }
  const first = items[0]
  // El último cita al primero: el salto tiene que encontrarlo aunque su día
  // no se esté pintando.
  items.push(sentMessage('Te respondo lo de aquel primer mensaje', {
    sent_at: new Date(Date.now() - 60_000).toISOString(),
    quoted_message_id: first.id, quoted_sender: 'cliente', quoted_content: first.content, quoted_message_type: 'text',
  }))
  return { items, firstId: first.id }
}

test('un hilo de muchos días abre al final, no pinta lo que no se ve y salta a una cita vieja', async ({ page, api }) => {
  const { items, firstId } = longThread()
  api.on('get', '/api/chats/{chat_id}/messages', { items, has_more: false })

  await page.goto('/chat/51999000111')
  const last = page.getByText('Te respondo lo de aquel primer mensaje')
  await expect(last).toBeInViewport()

  // Los días de arriba quedan contenidos con su altura real reservada.
  const sections = page.locator('[data-day-section]')
  await expect(sections).toHaveCount(DAYS + 1)
  await expect(sections.first()).toHaveCSS('content-visibility', 'auto')
  const reserved = await sections.first().evaluate(el => getComputedStyle(el).containIntrinsicSize)
  expect(reserved).toMatch(/^auto \d+px$/)

  // La cita lleva al primer mensaje y lo deja a la vista.
  await page.getByTitle('Ir al mensaje original').click()
  const target = page.locator(`[data-message-id="${firstId}"]`)
  await expect(target).toBeInViewport()

  // Y volver al final sigue funcionando.
  await page.getByRole('button', { name: 'Ir al último mensaje' }).click()
  await expect(last).toBeInViewport()
})
