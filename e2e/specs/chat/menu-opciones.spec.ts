import { expectFullyOnScreen } from '../../fixtures/screen'
import { expect, test } from '../../fixtures/test'

test('la lista abre el menú con pulsación larga en móvil y con clic derecho en escritorio', async ({ page }, info) => {
  await page.goto('/')
  const chat = page.getByRole('button', { name: /Josefina Paredes/ })
  const menu = page.getByRole('menu', { name: /Acciones para Josefina Paredes/ })
  await expect(chat).toBeVisible()

  if (info.project.name === 'celular') {
    const bounds = await chat.boundingBox()
    if (!bounds) throw new Error('La fila del chat no está visible')
    const session = await page.context().newCDPSession(page)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: bounds.x + bounds.width - 18, y: bounds.y + bounds.height / 2 }],
    })
    try {
      await expect(menu).toBeVisible()
    } finally {
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await session.detach()
    }
  } else {
    await chat.click({ button: 'right' })
  }

  await expectFullyOnScreen(menu)
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByText(/Vista rápida ·/)).toHaveCount(0)
  await expect(menu.getByRole('menuitem', { name: 'Copiar teléfono' })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Vista rápida' }).click()
  await expect(page.getByText(/Vista rápida ·/)).toBeVisible()
})
