import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const [logPath, destination] = process.argv.slice(2)
if (!logPath || !destination) throw new Error('Pass the isolated DSH serve log and the screenshot destination.')
const login = (await readFile(logPath, 'utf8')).match(/^dsh web: (https?:\/\/\S+)/m)?.[1]
if (!login || !['127.0.0.1', 'localhost'].includes(new URL(login).hostname)) {
  throw new Error('No loopback login in the isolated DSH log.')
}
const origin = new URL(login).origin
const browser = await chromium.launch({
  headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  assert.equal((await fetch(`${origin}/ppt-studio/`)).status, 401)
  const context = await browser.newContext({ viewport: { width: 1440, height: 920 }, locale: 'zh-CN' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const response = await page.goto(login, { waitUntil: 'domcontentloaded' })
  assert.equal(response?.status(), 200)
  const bootstrap = await context.request.get(`${origin}/ppt-studio/api/v1/bootstrap`)
  assert.equal(bootstrap.status(), 200)
  const state = await bootstrap.json()
  assert.equal(state.decks.length, 0)
  assert.equal(state.capabilities.engineOk, true)
  assert.equal(state.gallery.starterTemplates.length, 3)
  await page.waitForTimeout(1500)
  for (let i = 0; i < 4; i++) {
    const next = page.getByRole('button', { name: '继续', exact: true })
    if (!(await next.isVisible()) || !(await next.isEnabled())) break
    await next.click()
    await page.waitForTimeout(250)
  }
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /PPT 工作台|PPT Workbench/ }).first().click()
  const frame = page.frameLocator('iframe[src^="/ppt-studio/"]')
  await frame.locator('[data-workbench-toolbar]').waitFor()
  assert.equal(await frame.locator('html').getAttribute('data-glass-mode'), 'webgl2')
  await page.screenshot({ path: destination, animations: 'disabled' })
  await frame.getByRole('button', { name: '打开主对话', exact: true }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('[contenteditable]')]
    .some(element => element.textContent.includes('html-ppt-studio')))
  assert.deepEqual(errors, [])
  console.log('Isolated DSH: unauthenticated 401; authenticated bootstrap 200; empty workspace; 3 templates; real engine healthy.')
  console.log('DSH Slot and same-origin WebGL2 iframe opened; conversation draft populated; zero JavaScript errors.')
} finally {
  await browser.close()
}
