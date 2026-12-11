import { CHAT_ID } from '../../fixtures/crm'
import { expectFullyOnScreen } from '../../fixtures/screen'
import { expect, test } from '../../fixtures/test'

test('con el número conectado a otra aplicación, el chat dice quién atiende en vez de las horas que quedan', async ({ page, api }, info) => {
  // Meta le dio la conversación a la otra aplicación: rechaza el texto libre
  // del CRM aunque la ventana de 24 h siga corriendo. Mostrar "Quedan 23h"
  // haría creer que se puede escribir.
  api.on('get', '/api/chats/{chat_id}/service-window', () => ({
    is_open: false,
    other_app_in_control: true,
    last_customer_message_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
    seconds_remaining: 23 * 3600,
    free_entry_point_open: false,
    free_entry_point_expires_at: null,
    ad_reply_deadline: null,
    channel: 'whatsapp' as const,
    human_agent_open: false,
    human_agent_expires_at: null,
  }))

  await page.goto(`/chat/${CHAT_ID}`)

  const notice = page.getByText('Esta conversación la atiende otra aplicación')
  await expectFullyOnScreen(notice)
  await expect(page.getByText(/plantilla oficial aprobada/)).toBeVisible()
  await expect(page.getByText(/Quedan .* para responder/)).toHaveCount(0)
  await page.screenshot({ path: `test-results/chat-otra-aplicacion-${info.project.name}.png` })
})
