import { CHAT_ID, message, sentMessage } from '../../fixtures/crm'
import { expect, test } from '../../fixtures/test'

type Sent = ReturnType<typeof sentMessage>

test('un adjunto viaja en binario y se ve que está subiendo hasta que el servidor lo recibe', async ({ page, api }) => {
  const messages = [message()]
  let finishUpload: (sent: Sent) => void = () => {}
  api
    .on('get', '/api/chats/{chat_id}/messages', () => ({ items: messages, has_more: false }))
    .on('post', '/api/chats/{chat_id}/media/upload', () => new Promise<Sent>(resolve => { finishUpload = resolve }))

  await page.goto(`/chat/${CHAT_ID}`)
  await expect(page.getByLabel('Escribe un mensaje', { exact: true })).toBeVisible()

  // Un PDF y no una foto: la foto pasa antes por la compresión del navegador,
  // que no es lo que se prueba acá.
  await page.locator('input[type="file"]').setInputFiles({
    name: 'precios.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 lista de precios'),
  })
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()

  // Mientras el servidor no contesta, el archivo figura subiendo.
  await expect(page.getByRole('progressbar', { name: 'Subiendo precios.pdf' })).toBeVisible()
  const [upload] = api.calls('post', '/api/chats/{chat_id}/media/upload')
  // Antes iba en base64 dentro de un JSON; ahora es multipart con el archivo tal cual.
  expect(String(upload.body)).toContain('filename="precios.pdf"')
  expect(String(upload.body)).toContain('%PDF-1.4 lista de precios')

  const sent = sentMessage('', {
    content: null, message_type: 'document', media_url: '/media/precios.pdf', payload: { filename: 'precios.pdf' },
    sent_at: new Date().toISOString(),
  })
  messages.push(sent)
  finishUpload(sent)

  await expect(page.getByRole('progressbar', { name: 'Subiendo precios.pdf' })).toHaveCount(0)
  await expect(page.getByText('precios.pdf')).toBeVisible()
})
