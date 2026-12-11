import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createHttpHandler } from '../dist/host/routes.js'
import { HostLifetime } from '../dist/host/index.js'
import { normalizeDeckInput } from '@dsh-ppt-studio/contracts'
import { verifyHardware } from './test/browser-hardware.mjs'
import { verifyGlassGuard } from './test/browser-glass-guard.mjs'

const evidence = resolve(process.env.PPT_M4_EVIDENCE ?? 'engine/.tmp/m4-evidence')
await mkdir(evidence, { recursive: true })
const temp = await realpath(await mkdtemp(join(tmpdir(), 'dsh-ppt-browser-')))
const skillDir = process.env.HTML_PPT_STUDIO_DIR ?? join(homedir(), 'ZENK/project/Skills/html-ppt-studio')
const engine = { cwd: resolve('engine'), python: resolve('engine/.venv/bin/python'), skillDir }
let allowModelStub = false
let holdModel
const stubModel = { currentSelection: () => ({ provider: 'stub', model: 'local' }) }
const stubLlm = {
  listProviders: () => [{ id: 'stub' }],
  listModels: () => [{ id: 'local', name: 'Local fixture' }],
  prepareCall: async () => ({
    config: {},
    async *stream({system}) {
      if (system.includes('sections array length must equal sectionCount exactly')) {
        yield { type: 'text-delta', text: JSON.stringify({
          title: '运营复盘',
          subtitle: '管理层审阅草案',
          sections: [
            {heading: '复盘背景', bullets: ['整理已知约束。']},
            {heading: '观察结论', bullets: ['归档已有结论。']},
            {heading: '待补证据', bullets: ['确认原始记录。']},
          ],
          gapData: [{field:'evidence',question:'请补充原始记录。'}],
        }) }
        return
      }
      if (holdModel) await holdModel
      await new Promise(resolve => setTimeout(resolve, 900))
      yield { type: 'text-delta', text: JSON.stringify({ patch: { setTitle: 'Reviewed by local fixture' }, summary: 'Only title changed' }) }
    },
  }),
}
const lifetime = new HostLifetime(join(temp, 'state'), engine, (domain) => domain === 'connection'
  ? { requestRejection: ({ headers }) => headers.cookie?.includes('m4-fixture=true') ? undefined : 401 }
  : allowModelStub ? { llm: stubLlm, agentDefaultModel: stubModel }[domain] : undefined, temp)
const handle = createHttpHandler({
  lookup: lifetime.lookup, workspaces: lifetime.workspaces, core: lifetime.core, staticRoot: resolve('dist/web'),
})
const server = createServer((req, res) => void handle(req, res))
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const origin = `http://127.0.0.1:${port}`
const browser = await chromium.launch({ headless: true, args: ['--disable-webgl'] })
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true })
await context.addInitScript(() => {
  const recorded = []
  window.testDeckEvents = recorded
  window.EventSource = class extends EventSource {
    constructor(...args) {
      super(...args)
      this.addEventListener('deck.external-updated', event => {
        recorded.push({ url: this.url, id: event.lastEventId, version: JSON.parse(event.data).version })
      })
    }
  }
})
await context.addCookies([{ name: 'm4-fixture', value: 'true', url: origin }])
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
const failures = []
let app
const tested = async (label, fn) => {
  try { await fn(); console.log(`PASS ${label}`) }
  catch (error) {
    failures.push(label)
    console.log(`FAIL ${label}: ${error.stack}`)
    console.log(await page.evaluate(() => ({
      dialogs: [...document.querySelectorAll('[role=dialog]')].filter(node => node.getBoundingClientRect().width > 0).map(node => ({header:node.innerText.slice(0,250),alerts:[...node.querySelectorAll('[role=alert]')].map(alert=>alert.innerText)})),
      tabs: [...document.querySelectorAll('[role=tab], [role=radio]')].map(node => [node.textContent, node.getAttribute('aria-checked')]),
    })))
    await page.keyboard.press('Escape')
    if (await page.getByRole('dialog').count()) await page.reload({ waitUntil: 'domcontentloaded' })
    const canvas = toolbar.getByRole('radio', {name:'画布', exact:true})
    if (await canvas.isVisible() && await canvas.getAttribute('aria-checked') === 'false') await canvas.click()
    await page.setViewportSize({width:1280,height:720})
  }
}
const page = await context.newPage()
page.setDefaultTimeout(4500)
const requestFailures = []
const pageErrors = []
page.on('pageerror', error => pageErrors.push(error.message))
page.on('response', response => {
  if (response.status() >= 500) requestFailures.push({ path: new URL(response.url()).pathname, status: response.status() })
})
const toolbar = page.locator('header').first()
const stage = page.getByRole('group', { name: '幻灯片画布', exact: true })
const filmstrip = page.getByRole('complementary', { name: '左侧页面胶片栏' })
const titleTarget = stage.locator('[data-target="title"]')
const jsonSource = page.getByRole('region', { name: '双层 JSON 源稿面板' })
const gatePanel = page.getByRole('region', { name: '确定性质量门禁面板' })
const dialogPane = page.locator('.studio-dialog-solid')
const openLaunch = async () => {
  await dialogPane.waitFor({state:'detached'})
  await toolbar.getByRole('button', { name: '新建 / 导入', exact: true }).click()
}
const closeDialog = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(260) }
const openExport = async () => {
  await dialogPane.waitFor({state:'detached'})
  const action = toolbar.getByRole('button', { name: '导出交付', exact: true })
  await action.and(page.locator('[data-state=idle]')).press('Enter')
}
const choose = async (label, option) => {
  await page.getByRole('combobox', { name: label }).press('Enter')
  await page.getByRole('option', { name: option }).click()
}
const snapshot = async (name) => {
  try { await page.screenshot({ path: join(evidence, `${name}.png`), animations:'disabled', timeout:12000 }) }
  catch { console.log(`Screenshot unavailable for ${name}`) }
}

try {
  app = await lifetime.core()
  if (process.env.PPT_M4_HARDWARE_ONLY === '1') {
    const sample = normalizeDeckInput(JSON.parse(await readFile(join(skillDir, 'templates/saas-growth-review.json'), 'utf8')))
    app.store.atomic(await app.create(temp, sample))
    if (process.env.PPT_M4_GLASS_ONLY === '1') {
      await verifyGlassGuard(origin, evidence)
    } else {
      await verifyGlassGuard(origin, evidence, { hardware: true })
      await verifyHardware(origin,evidence)
    }
  } else {
  const startup = await page.goto(`${origin}/ppt-studio/?glass=css`)
  await page.waitForTimeout(900)
  try { assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-workbench-toolbar]'))),true) } catch(error) { console.log('Browser bootstrap failure',startup?.status(),await page.evaluate(()=>[...document.querySelectorAll('header')].map(node=>[node.getAttribute('aria-label'),node.getBoundingClientRect().toJSON(),getComputedStyle(node).display])),pageErrors); await snapshot('browser-bootstrap'); throw error }
  await tested('AC-01 1280×720 single toolbar, no exterior scrollbar', async () => {
    const geometry = await page.evaluate(() => {
      const node=document.querySelector('header')
      return ({
      width: node.getBoundingClientRect().width, scroll: document.documentElement.scrollHeight,
      mac: Boolean(node.querySelector('[aria-label*="minimize"],[aria-label*="maximize"]')),
      buttons:[...node.querySelectorAll('button')]
        .filter(button=>getComputedStyle(button).visibility==='visible'&&!button.closest('[aria-hidden=true],[inert],.sr-only'))
        .map(button=>({box:button.getBoundingClientRect(),label:button.getAttribute('aria-label')||button.innerText}))
        .filter(({box})=>box.width>0&&box.height>0).map(({box,label})=>[box.left,box.right,box.y+box.height/2,label]),
      })
    })
    assert.equal(geometry.width, 1280)
    assert.equal(geometry.scroll, 720)
    assert.equal(geometry.mac, false)
    assert.deepEqual(geometry.buttons.filter(([left,right])=>left<0||right>1280),[],'toolbar has clipped buttons')
    assert.ok(Math.max(...geometry.buttons.map(([, , center])=>center))-
      Math.min(...geometry.buttons.map(([, , center])=>center))<4)
    assert.equal(await page.locator('html').getAttribute('data-glass-mode'), 'css-fallback')
    await snapshot('02-workbench')
  })
  await tested('AC-05 structured Wish reaches the preview with cover and gaps', async () => {
    allowModelStub = true
    try {
      await openLaunch()
      const dialog = page.getByRole('dialog')
      await dialog.getByPlaceholder(/描述主题/).fill('生成运营复盘草案，原始记录待补。')
      const [response] = await Promise.all([
        page.waitForResponse(item => item.url().endsWith('/launchpad/wish-outline')),
        dialog.getByRole('button', {name:'刷新大纲预览'}).click(),
      ])
      assert.equal(response.status(),200)
      const outline = await response.json()
      assert.equal(outline.engine,'stub/local')
      assert.equal(outline.deck.slides[0].subtitle,'管理层审阅草案')
      await dialog.getByText('请补充原始记录。:',{exact:true}).waitFor()
      const titles = await dialog.getByRole('textbox',{name:/页大纲标题/})
        .evaluateAll(inputs => inputs.map(input => input.value))
      assert.deepEqual(titles,['运营复盘','复盘背景','观察结论','待补证据'])
      await closeDialog()
    } finally {
      allowModelStub = false
    }
  })
  await tested('AC-05 edit, reorder, delete and load a Wish outline with real gap data', async () => {
    assert.equal(app.store.decks(temp).length, 0)
    await openLaunch()
    const dialog = page.getByRole('dialog')
    await dialog.getByPlaceholder(/描述主题/).fill('为管理层制作运营复盘，财务与业务指标待核实。')
    const refresh = dialog.getByRole('button', { name: '刷新大纲预览' })
    const response = page.waitForResponse(r => r.url().endsWith('/launchpad/wish-outline'))
    await refresh.click()
    const actual = await response
    assert.equal(actual.status(), 200)
    const outline = await actual.json()
    assert.ok(outline.gapData.length > 0)
    const gapInputs = dialog.getByPlaceholder('补充真实数据', { exact: true })
    await gapInputs.first().waitFor()
    const gapCard = dialog.locator('div').filter({has: page.getByPlaceholder('补充真实数据', {exact:true})})
      .filter({has: page.getByRole('button', {name:'上移大纲页'})}).last()
    const load = dialog.getByRole('button', { name: '生成完整幻灯片并载入画布' })
    await load.click()
    await dialog.getByRole('alert').getByText(/存在待补真实数据/).waitFor()
    const titles = dialog.getByRole('textbox', {name:/页大纲标题/})
    const initial = await titles.count()
    const amount = '验收录入收入 850 万'
    await gapInputs.first().fill(amount)
    const placeholders = gapCard.getByRole('checkbox', {name:/占位载入/})
    if (await placeholders.count() === 1) {
      await placeholders.first().check()
      assert.equal(await gapInputs.first().isDisabled(), true)
      await placeholders.first().uncheck()
      await gapInputs.first().fill(amount)
    }
    for (let index = 1; index < await placeholders.count(); index++) await placeholders.nth(index).check()
    const edited = '运营复盘 · 已核实业务指标'
    const editor = gapCard.getByRole('textbox', {name:/页大纲标题/})
    const originalPosition = Number((await editor.getAttribute('aria-label')).match(/\d+/)[0]) - 1
    await editor.fill(edited)
    await gapCard.getByRole('combobox', {name:/版式骨架/}).selectOption('compose')
    if (originalPosition > 0) await gapCard.getByRole('button', {name:'上移大纲页'}).click()
    else await gapCard.getByRole('button', {name:'下移大纲页'}).click()
    const moved = originalPosition > 0 ? originalPosition - 1 : 1
    assert.equal(await titles.nth(moved).inputValue(), edited)
    const remove = moved === 0 ? initial - 1 : 0
    await dialog.getByRole('button', {name:'删除大纲页'}).nth(remove).click()
    const [persisted] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/decks')),
      load.click(),
    ])
    assert.equal(persisted.status(), 201)
    const record = await persisted.json()
    const after = app.store.deck(temp, record.id)
    assert.equal(after.deck.slides.length, initial - 1)
    const editedSlide = after.deck.slides[moved > remove ? moved - 1 : moved]
    assert.equal(editedSlide.title, edited)
    assert.equal(editedSlide.layout, 'compose')
    assert.ok(editedSlide.speakerNotes.talk.some(item => item.includes(amount)))
    if (outline.gapData.length > 1) assert.ok(editedSlide.speakerNotes.talk.some(item => item.includes('[待补充]')))
    await dialog.waitFor({state:'hidden'})
    app.store.delete(temp, record.id)
  })

  const seed = normalizeDeckInput(JSON.parse(await readFile(join(skillDir, 'templates/saas-growth-review.json'), 'utf8')))
  const create = await app.create(temp, seed)
  const saved = app.store.atomic(create)
  const endpoint = `**/decks/${saved.id}/events`
  const startupTitle = 'Committed before the initial SSE subscription'
  let openedStream = false
  await page.route(endpoint, async route => {
    if (!openedStream) {
      openedStream = true
      const patch = await app.patch(temp, saved.id, saved.deck.slides[0].id, { setTitle: startupTitle })
      patch()
    }
    await route.continue()
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByText(saved.title, { exact: true }).first().waitFor()
  await tested('SSE first GET and tail race reconciles the version after opening', async () => {
    await page.getByText(startupTitle, { exact: true }).first().waitFor()
    assert.equal(openedStream, true)
  })
  await page.unroute(endpoint)
  await tested('SSE native tool commit and editor synchronization', async () => {
    const slide = saved.deck.slides[0]
    const changed = await app.patch(temp, saved.id, slide.id, { setTitle: 'Host tool live update' })
    changed()
    await page.getByText('Host tool live update', { exact: true }).first().waitFor()
  })
  await tested('AC-09 real selection outline, movement and double-click edit', async () => {
    const headline = titleTarget.getByRole('heading')
    await headline.click()
    assert.equal(await titleTarget.evaluate(node => node.classList.contains('is-selected')), true)
    await page.waitForFunction(() => {
      const selected = document.querySelector('[aria-label="幻灯片画布"] [data-target="title"].is-selected')
      return selected && getComputedStyle(selected).outlineColor === 'rgb(37, 99, 235)'
    })
    assert.equal(await titleTarget.locator('[class*="resize"], [data-resize-handle], [role="slider"]').count(), 0)
    const children = await titleTarget.evaluate(node => [...node.children].map(child => [child.tagName, child.className]))
    assert.equal(children.length, 2)
    assert.match(children[0][1], /stage-select-tag/)
    assert.equal(children[1][0], 'H1')
    const box = await headline.boundingBox()
    assert.ok(box)
    const before = await titleTarget.evaluate(node => getComputedStyle(node).transform)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 8, {steps:5})
    await page.mouse.up()
    const moved = await titleTarget.evaluate(node => new DOMMatrixReadOnly(getComputedStyle(node).transform).e)
    assert.ok(moved > 0)
    await page.keyboard.press('Control+z')
    assert.equal(await titleTarget.evaluate(node => getComputedStyle(node).transform), before)
    await headline.dblclick()
    assert.equal(await headline.getAttribute('contenteditable'), 'true')
    await headline.fill('Edited inside the visible selection')
    await headline.press('Enter')
    await stage.getByText('Edited inside the visible selection', {exact:true}).waitFor()
    await toolbar.getByRole('button', {name:'撤销 (Cmd+Z)'}).click()
    await stage.getByText('Host tool live update', {exact:true}).waitFor()
  })
  await tested('AC-15 overview and presentation toggle and hide the backdrop', async () => {
    await toolbar.getByRole('button', { name: /页面总览网格/ }).click()
    await toolbar.waitFor({ state: 'hidden' })
    const secondTitle = app.store.deck(temp, saved.id).deck.slides[1].title
    const overview = page.getByRole('dialog', { name: /页面总览网格/ })
    await overview.getByRole('button', {name: new RegExp(secondTitle.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&'))}).click()
    await stage.getByText(secondTitle, {exact:true}).waitFor()
    await toolbar.waitFor()
    await page.keyboard.press('f')
    await toolbar.waitFor({ state: 'hidden' })
    await page.getByRole('dialog').getByText(secondTitle, { exact: true }).first().waitFor()
    await snapshot('04-presentation')
    await closeDialog()
    await toolbar.waitFor()
    await filmstrip.getByRole('button', {name:/^第 1 页/}).click()
  })
  await tested('AC-17 / AC-19 PPTX unbound and responsive modal', async () => {
    await page.setViewportSize({ width: 1024, height: 720 })
    assert.equal(await toolbar.getByRole('button', { name: '切换页面胶片栏' }).isVisible(), true)
    await openExport()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await dialog.getByText(/企业母版回填 PPTX/).first().click()
    await dialog.getByText(/未绑定|尚未绑定/).first().waitFor()
    const panel=await dialog.evaluate(node=>({
      background:getComputedStyle(node, '::before').backgroundColor,
      dim:[...document.querySelectorAll('[data-glass-skip]')].map(element=>element.style.getPropertyValue('--glass-dialog-dim')).find(Boolean),
    }))
    assert.equal(panel.background,'rgb(255, 255, 255)')
    assert.equal(panel.dim,'35%')
    assert.equal(await dialog.locator('input[type=file][accept=".pptx,.potx"]').count(), 1)
    assert.equal(await dialog.getByRole('button', {name:'请先绑定母版', exact:true}).isDisabled(), true)
    let exports = 0
    const countExport = request => { if (request.method() === 'POST' && request.url().endsWith('/exports')) exports += 1 }
    page.on('request', countExport)
    await dialog.getByRole('radio', {name:/企业母版回填/}).focus()
    await page.keyboard.press('Enter')
    assert.equal(exports, 0)
    page.off('request', countExport)
    await snapshot('05-pptx-unbound')
    await dialog.getByRole('button', {name:/前往启动台/}).click()
    const launch = page.getByRole('dialog', {name:/启动台/})
    assert.equal(await launch.getByRole('tab', {name:'PPTX 母版拆解'}).getAttribute('aria-selected'), 'true')
    await launch.getByText(/analyze_reference_pptx\.py \+ inspect_pptx_layouts\.py/).waitFor()
    await closeDialog()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await toolbar.waitFor()
  })
  await tested('AC-20 empty Markdown stays open with an inline error', async () => {
    await openLaunch()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: 'Markdown 转 PPT' }).click()
    await dialog.getByRole('textbox',{name:'Markdown 源稿输入'}).fill('')
    await dialog.getByRole('button', { name: '解析大纲', exact: true }).click()
    await dialog.getByText(/Markdown 源稿为?不?能?空/).first().waitFor()
    await closeDialog()
  })
  await tested('AC-14 presenter notes and second-screen synchronization', async () => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await toolbar.getByRole('radio', { name: '演讲者' }).click()
    const edits={purpose:'本页解释真实演讲者验收。',talk:['说明当前页。','聚焦验收证据。'],transition:'下页继续。'}
    const [savedNotes]=await Promise.all([
      page.waitForResponse(response=>response.request().method()==='PUT' && response.url().endsWith(`/decks/${saved.id}`) &&
        response.request().postDataJSON().deck?.slides[0]?.speakerNotes?.transition===edits.transition),
      (async()=>{
        await page.getByRole('textbox', { name: /本页目的/ }).fill(edits.purpose)
        await page.getByRole('textbox', { name: '本页口播要点' }).fill(edits.talk.join('\n'))
        await page.getByRole('textbox', { name: /衔接下一页/ }).fill(edits.transition)
      })(),
    ])
    assert.equal(savedNotes.status(),200)
    const notes = app.store.deck(temp,saved.id).deck.slides[0].speakerNotes
    assert.deepEqual(notes,edits)
    assert.equal(await page.getByText('总时长', { exact: true }).count(), 0)
    const opening = page.waitForEvent('popup')
    await page.getByRole('button', { name: '打开独立观众屏' }).click()
    const audience = await opening
    try {
      await page.getByText('观众屏已同步', { exact: true }).waitFor()
      await page.getByRole('button', { name: '观众屏黑屏 (B)' }).click()
      await page.getByText(/观众屏已黑屏/).waitFor()
      await page.getByRole('button', { name: '同步激光笔 (L)' }).click()
      assert.equal(await page.getByRole('button', { name: '同步激光笔 (L)' }).getAttribute('aria-pressed'), 'true')
      await snapshot('06-presenter')
    } finally {
      await audience.close()
      await toolbar.getByRole('radio', { name: '画布' }).click()
    }
  })
  await tested('AC-11 / AC-12 / AC-13 JSON gate and diagnostic location', async () => {
    await page.setViewportSize({width:1280,height:720})
    const guard = page.getByRole('switch', { name: /自动对比度保护/ })
    if (await guard.getAttribute('aria-checked') === 'true') await guard.click()
    const overlong = '需要把正文说明放入备注。'.repeat(20)
    const subtitle = stage.locator('[data-target="subtitle"] p')
    await subtitle.dblclick()
    await subtitle.fill(overlong)
    await subtitle.press('Enter')
    await titleTarget.getByRole('heading').click()
    await page.getByRole('button', { name: /文字颜色与对比度门禁/ }).click()
    const palette = page.getByRole('dialog', {name:/字色/})
    await palette.getByRole('button', {name:/设置字色为 低对比测试灰/}).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', {name:/全局质量门禁状态 FAIL/}).waitFor()
    await filmstrip.getByRole('button', {name:/^第 1 页.*ERR/}).waitFor()
    await toolbar.getByRole('radio', { name: '双层 JSON' }).click()
    const whole = JSON.parse(await jsonSource.locator('pre').innerText())
    assert.equal(whole.schemaVersion,'ppt-deck.1')
    assert.equal(whole.slides[0].subtitle,overlong)
    assert.deepEqual(Object.keys(whole.slides[0].speakerNotes).sort(),['purpose','talk','transition'])
    assert.ok(Array.isArray(whole.slides[0].speakerNotes.talk))
    await jsonSource.getByRole('radio',{name:/当前页/}).click()
    const current = JSON.parse(await jsonSource.locator('pre').innerText())
    assert.equal(current.schemaVersion,whole.schemaVersion)
    assert.deepEqual(current.slide, whole.slides[0])
    await jsonSource.getByRole('button',{name:'复制 JSON',exact:true}).click()
    assert.deepEqual(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())),current)
    await jsonSource.getByRole('radio',{name:/整稿 slides.json/}).click()
    await jsonSource.getByRole('button',{name:'复制 JSON',exact:true}).click()
    assert.deepEqual(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())),whole)
    await gatePanel.getByText('FAIL',{exact:true}).first().waitFor()
    const density = gatePanel.getByText(/visible text too dense: [2-9]\d\d chars/).first()
    await density.scrollIntoViewIfNeeded()
    await density.waitFor()
    await density.locator('..').getByText(/将正文细节下沉至 speakerNotes\.talk/).waitFor()
    const contrastRow = gatePanel.locator('div').filter({hasText:/styleOverrides\.title.*(?:contrast|APCA)/i})
      .filter({has:page.getByRole('button',{name:'定位修复',exact:true})}).last()
    const locate=contrastRow.getByRole('button',{name:'定位修复',exact:true})
    await locate.click()
    await page.getByText('已带入门禁修复指令',{exact:false}).first().waitFor()
    assert.equal(await titleTarget.evaluate(node=>node.classList.contains('is-selected')),true)
    const active=await page.evaluate(()=>document.activeElement?.tagName)
    assert.equal(active,'INPUT')
  })
  await tested('AC-16 / AC-18 blocked export, browser acknowledgement and JSON round trip',async()=>{
    await openExport()
    const dialog=page.getByRole('dialog')
    await dialog.waitFor()
    await dialog.getByText(/同步源稿 JSON/).first().click()
    const confirm=dialog.getByRole('button',{name:/确认导出/})
    assert.equal(await confirm.isDisabled(),true)
    assert.equal(await dialog.getByRole('slider').count(), 0)
    await dialog.getByText(/检测到 [1-9]\d* 项质量错误/).waitFor()
    await dialog.getByRole('button',{name:'一键自动修复对比度'}).waitFor()
    await dialog.getByRole('checkbox',{name:/我已知晓/}).check()
    assert.equal(await confirm.isEnabled(),true)
    const downloaded=page.waitForEvent('download')
    await dialog.getByRole('radio',{name:/同步源稿 JSON/}).press('Enter')
    const file=await downloaded
    const data=JSON.parse(await readFile(await file.path(),'utf8'))
    assert.equal(data.schemaVersion,'ppt-deck.1')
    const persisted=app.store.deck(temp,saved.id).deck
    assert.deepEqual(data.theme,persisted.theme)
    for (const key of ['title','subtitle','motion','speakerNotes','styleOverrides']) {
      assert.deepEqual(data.slides[0][key],persisted.slides[0][key])
    }
    assert.ok(data.slides[0].styleOverrides?.title?.color)
    assert.ok(data.slides[0].motion)
    const commit=await app.create(temp,data)
    const roundTripped=app.store.atomic(commit)
    assert.equal(roundTripped.gateStatus,'FAIL')
    app.store.delete(temp, roundTripped.id)
    await dialog.waitFor({state:'hidden'})
  })
  await tested('browser print creates a 16:9 PDF from the real clean HTML artifact', async () => {
    await openExport()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(/16:9 矢量 PDF/).first().click()
    const risk = dialog.getByRole('checkbox', {name: /我已知晓/})
    if (await risk.count()) await risk.check()
    const opening = page.waitForEvent('popup')
    await dialog.getByRole('button', { name: /确认导出/ }).click()
    const printPage = await opening
    try {
      await printPage.waitForURL('blob:**', { timeout: 15000 })
      const dimensions = await printPage.evaluate(() => [...document.styleSheets]
        .flatMap(sheet => [...sheet.cssRules]).find(rule => rule.constructor.name === 'CSSPageRule')?.cssText)
      assert.match(dimensions, /size:\s*1280px 720px/)
      const file = await printPage.pdf({ preferCSSPageSize: true })
      const box = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(file.toString('latin1'))
      assert.ok(box)
      assert.ok(Math.abs(Number(box[1]) / Number(box[2]) - 16 / 9) < 0.01)
    } finally { await printPage.close() }
  })
  await tested('AC-12 automatic guard corrects the same unsafe swatch and shows its Toast', async () => {
    await titleTarget.getByRole('heading').click()
    const guard = page.getByRole('switch', {name:/自动对比度保护/})
    if (await guard.getAttribute('aria-checked') !== 'true') await guard.click()
    await page.getByRole('button', {name:/文字颜色与对比度门禁/}).click()
    await page.getByRole('dialog', {name:/字色/})
      .getByRole('button', {name:/设置字色为 低对比测试灰/}).click()
    await page.getByText(/字色 #94a3b8.*自动校准为/).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', {name:/文字颜色与对比度门禁 \((AAA|AA)\)/}).waitFor()
    assert.notEqual(await titleTarget.evaluate(node=>getComputedStyle(node).color),'rgb(148, 163, 184)')
  })
  await tested('AC-19 HUD geometry, responsive drawers and both dialogs trap keyboard focus', async () => {
    const inspector = page.getByRole('complementary',{name:'右侧检查器与 Harness'})
    const format = page.getByRole('region',{name:'快捷排版工具栏'})
    const agent = page.getByRole('region',{name:'Agent 局部修正栏'})
    const left = toolbar.getByRole('button',{name:'切换页面胶片栏'})
    const right = toolbar.getByRole('button',{name:'切换右侧检查器'})
    for (const width of [1280,1024]) {
      await page.setViewportSize({width,height:720})
      await titleTarget.getByRole('heading').click()
      const [top, slide, bottom] = await Promise.all([format.boundingBox(),stage.boundingBox(),agent.boundingBox()])
      assert.ok(top && slide && bottom)
      assert.ok(top.y+top.height<=slide.y+0.5, 'format HUD overlaps the slide')
      assert.ok(slide.y+slide.height<=bottom.y+0.5, 'agent HUD overlaps the slide')
      assert.ok(Math.abs(slide.width/slide.height-16/9)<0.02)
      if (width === 1024) {
        assert.equal(await filmstrip.isVisible(),false)
        assert.equal(await inspector.isVisible(),false)
        await left.click(); await filmstrip.waitFor()
        assert.ok((await filmstrip.boundingBox()).x >= 0)
        await page.keyboard.press('Escape')
        await right.click(); await inspector.waitFor()
        const bounds = await inspector.boundingBox()
        assert.ok(bounds.x+bounds.width<=width)
        await page.keyboard.press('Escape')
      } else {
        assert.equal(await filmstrip.isVisible(),true)
        assert.equal(await inspector.isVisible(),true)
        assert.equal(await left.isVisible(),false)
      }
      for (const [open,name] of [[openLaunch,/启动台/],[openExport,/导出交付中心/]]) {
        await open()
        const dialog = page.getByRole('dialog',{name})
        await dialog.waitFor()
        assert.equal(await dialog.getAttribute('aria-hidden'),'false')
        const keyboard = async (key) => {
          const focus = []
          for (let step=0; step<44; step++) {
            await page.keyboard.press(key)
            const state = await dialog.evaluate(node => {
              const active = document.activeElement
              if (!node.contains(active)) return null
              const all = [...node.querySelectorAll('*')]
              const css = getComputedStyle(active)
              return {id:all.indexOf(active), ring:
                active.matches(':focus-visible') && (css.outlineStyle!=='none' && parseFloat(css.outlineWidth)>0 ||
                  css.boxShadow!=='none') }
            })
            assert.ok(state,'keyboard focus escaped the dialog')
            focus.push(state)
            if (focus.filter(item=>item.id===state.id).length>1) break
          }
          assert.ok(new Set(focus.map(item=>item.id)).size>1)
          assert.ok(focus.some(item=>item.ring),'no visible keyboard focus indication')
          assert.ok(new Set(focus.map(item=>item.id)).size<focus.length,'focus did not cycle')
        }
        await keyboard('Tab')
        await keyboard('Shift+Tab')
        await closeDialog()
        await dialog.waitFor({state:'hidden'})
      }
    }
    await page.setViewportSize({width:1280,height:720})
  })
  await tested('AC-02 six themes update the real editor stage', async () => {
    const stage = page.getByRole('group', { name: '幻灯片画布', exact: true })
    for (const [style, label] of [
      ['swiss', '瑞士国际主义'], ['magazine', '电子杂志风'], ['minimal', '极简强对比'],
      ['academic', '学术研究报告'], ['bento-warm', '暖灰便当卡片'], ['pitch-dark', '暗夜发布会'],
    ]) {
      await choose('选择视觉主题', label)
      await stage.and(page.locator(`[data-style="${style}"]`)).waitFor()
    }
    const ink = await stage.evaluate(node => getComputedStyle(node).getPropertyValue('--text-primary').trim())
    assert.match(ink, /^#(?:f|e)/i)
  })
  await tested('AC-03 the dark-theme safety action resolves an unsafe dark gray', async () => {
    await choose('选择视觉主题', '暗夜发布会')
    const stage = page.getByRole('group', { name: '幻灯片画布', exact: true })
    await stage.locator('[data-target="title"]').click()
    const guard = page.getByRole('switch', { name: /自动对比度保护/ })
    if (await guard.getAttribute('aria-checked') === 'true') await guard.click()
    await page.getByRole('button', { name: /文字颜色与对比度门禁/ }).click()
    await page.getByRole('button', { name: /设置字色为 暗灰测试/ }).click()
    const palette = page.getByRole('dialog', { name: /字色/ })
    await palette.getByText('FAIL', {exact:true}).waitFor()
    await palette.getByRole('button', { name: /一键安全色/ }).click()
    await page.getByRole('button', { name: /文字颜色与对比度门禁 \((AAA|AA)\)/ }).waitFor()
  })
  await tested('AC-04 gallery applies style and preserves slide content', async () => {
    await toolbar.getByText('已同步', {exact:true}).waitFor()
    const original = app.store.deck(temp, saved.id)
    await openLaunch()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: '行业样板画廊' }).click()
    assert.equal(await dialog.getByRole('button', { name: /仅套用此风格/ }).count(), 3)
    const persisted = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().includes(saved.id))
    await dialog.getByRole('button', { name: /仅套用此风格/ }).first().click()
    assert.equal((await persisted).status(), 200)
    const updated = app.store.deck(temp, saved.id)
    assert.deepEqual(updated.deck.slides, original.deck.slides)
  })
  await tested('AC-07 compose, AC-08 motion, AC-09 filmstrip drag and undo', async () => {
    const filmstrip = page.getByRole('complementary', { name: '左侧页面胶片栏' })
    const first = filmstrip.getByRole('button', { name: /^第 1 页/ })
    const third = filmstrip.getByRole('button', { name: /^第 3 页/ })
    const titleFromLabel = (label) => label?.replace(/^第 \d+ 页 |，状态 .*$/g, '')
    const initial = titleFromLabel(await first.getAttribute('aria-label'))
    await third.dragTo(first, { targetPosition: { x: 20, y: 20 } })
    assert.notEqual(titleFromLabel(await first.getAttribute('aria-label')), initial)
    await page.keyboard.press('Control+z')
    assert.equal(titleFromLabel(await first.getAttribute('aria-label')), initial)
    await filmstrip.getByRole('button', {name: '新增幻灯片并选择版式骨架'}).click()
    const menu = page.getByRole('menu')
    assert.equal(await menu.getByRole('menuitem').count(), 12)
    await menu.getByRole('menuitem', {name: /自由组合页/}).click()
    const stage = page.getByRole('group', {name: '幻灯片画布'})
    await stage.waitFor()
    await choose('声明式动效 (motion)', '错峰依次')
    await page.getByRole('button', {name: '试播本页动效'}).click()
    await stage.and(page.locator('.is-motion-play[data-motion="stagger"]')).waitFor()
    await stage.and(page.locator('.is-motion-play')).waitFor({state:'hidden'})
    await page.getByRole('button', {name: '添加组合块'}).click()
    await page.getByRole('menuitem', {name: /SVG 数据图表块/}).click()
    const chart = stage.getByRole('img', {name:'新增指标对比图表', exact:true})
    await chart.waitFor()
    for (const [label, selector] of [
      [/柱状图/, 'rect'], [/横向条形图/, 'rect'], [/折线图/, 'polyline'], [/环形占比图/, 'circle'],
    ]) {
      await choose('图表类型', label)
      assert.ok(await chart.locator(selector).count())
    }
    await choose('声明式动效 (motion)', '指标跃出')
    await page.getByRole('button', {name:'试播本页动效'}).click()
    await stage.and(page.locator('.is-motion-play[data-motion="pop-kpi"]')).waitFor()
    assert.equal(await stage.locator('.s-card').first().evaluate(node => getComputedStyle(node).animationName),'pptPopKpi')
    await stage.and(page.locator('.is-motion-play')).waitFor({state:'hidden'})
  })
  await tested('AC-02 papers, card styles, fonts and SVG follow themes and accent', async () => {
    const chart = stage.getByRole('img',{name:'新增指标对比图表',exact:true})
    await chart.waitFor()
    const paint = chart.locator('circle[stroke="var(--accent)"]').first()
    const samples = []
    for (const [style,label] of [
      ['swiss','瑞士国际主义'],['magazine','电子杂志风'],['minimal','极简强对比'],
      ['academic','学术研究报告'],['bento-warm','暖灰便当卡片'],['pitch-dark','暗夜发布会'],
    ]) {
      await choose('选择视觉主题',label)
      await stage.and(page.locator(`[data-style="${style}"]`)).waitFor()
      samples.push(await stage.evaluate(node => {
        const card = node.querySelector('.s-card')
        const paper = node.querySelector('.slide-card')
        const headline = node.querySelector('[data-target="title"] h2')
        return [getComputedStyle(paper).backgroundColor,getComputedStyle(card).backgroundColor,getComputedStyle(headline).fontFamily]
      }))
    }
    for (const values of samples[0].map((_,column)=>samples.map(sample=>sample[column]))) {
      assert.ok(new Set(values).size>1,'theme styles never changed')
    }
    assert.ok(await stage.evaluate(node=>/^[#][fe]/i.test(getComputedStyle(node).getPropertyValue('--text-primary').trim())))
    await titleTarget.getByRole('heading').click()
    await page.getByRole('button',{name:/文字颜色与对比度门禁 \((AAA|AA)\)/}).waitFor()
    const previous = await paint.evaluate(node=>getComputedStyle(node).stroke)
    const accent = await stage.evaluate(node=>getComputedStyle(node).getPropertyValue('--accent').trim())
    await page.getByRole('button',{name:accent,exact:true}).click()
    await page.getByRole('button',{name:'主色 极光绿',exact:true}).click()
    const changed = await paint.evaluate(node=>getComputedStyle(node).stroke)
    assert.notEqual(changed,previous)
    assert.equal(changed,'rgb(52, 211, 153)')
    await page.keyboard.press('Escape')
    await choose('选择视觉主题','暖灰便当卡片')
  })
  await tested('AC-06 cancelling replacement preserves the local working deck', async () => {
    const stage = page.getByRole('group', { name: '幻灯片画布', exact: true })
    const headline = stage.locator('[data-target="title"] :is(h1,h2)')
    await headline.dblclick()
    await headline.fill('Preserve this local working deck')
    await headline.press('Enter')
    const title = await headline.innerText()
    await openLaunch()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: 'Markdown 转 PPT' }).click()
    await dialog.getByRole('textbox', {name:'Markdown 源稿输入'}).fill('## A replacement outline\n\nPreserve the working deck in this test.')
    const converted = page.waitForResponse(response => response.url().includes('markdown') && response.request().method() === 'POST')
    await dialog.getByRole('button', {name:'解析大纲', exact:true}).click()
    assert.equal((await converted).status(), 200)
    await dialog.locator('input[value="A replacement outline"]').waitFor()
    await dialog.getByRole('button', {name:'生成完整幻灯片并载入画布'}).click()
    const warning = dialog.getByRole('alertdialog')
    await warning.waitFor()
    await warning.getByRole('button', {name:'取消', exact:true}).click()
    await warning.waitFor({state:'hidden'})
    await closeDialog()
    assert.equal(await headline.innerText(), title)
  })
  await tested('AC-10 Agent running, cancellation and diff review through a local model stub', async () => {
    allowModelStub = true
    await toolbar.getByText('已同步', {exact:true}).waitFor()
    const stage = page.getByRole('group', { name: '幻灯片画布', exact: true })
    const title = stage.locator('[data-target="title"]')
    const original = await title.innerText()
    const agent = page.getByRole('region', {name:'Agent 局部修正栏'})
    const send = agent.getByRole('button',{name:'局部修订',exact:true})
    await agent.getByRole('textbox').fill('Revise this slide title with the isolated model fixture')
    await send.click()
    await agent.getByRole('button',{name:'取消',exact:true}).click()
    await send.waitFor()
    assert.equal(await title.innerText(),original)
    await send.click()
    const review = page.getByRole('region', {name:'Agent 修订对比审查'})
    await stage.getByText('Reviewed by local fixture',{exact:true}).waitFor()
    await review.getByRole('button',{name:'对比原稿'}).click()
    assert.equal(await title.innerText(),original)
    await review.getByRole('button',{name:'撤回',exact:true}).click()
    await review.waitFor({state:'hidden'})
    assert.equal(await title.innerText(),original)
    await send.click()
    await review.waitFor()
    const [applied] = await Promise.all([
      page.waitForResponse(response=>response.url().endsWith('/decision')),
      review.getByRole('button',{name:/采纳修改/}).click(),
    ])
    assert.equal(applied.status(),200)
    await stage.getByText('Reviewed by local fixture',{exact:true}).waitFor()
    assert.ok(app.store.deck(temp,saved.id).deck.slides.some(slide=>slide.title==='Reviewed by local fixture'))
  })
  await tested('AC-20 slider drag creates one undo entry for 20 pointer steps', async () => {
    const slider = page.getByRole('slider', { name: '画布留白 (px)' })
    const original = await slider.inputValue()
    const track = slider.locator('xpath=ancestor::*[@data-slot="slider-track"]')
    await track.scrollIntoViewIfNeeded()
    const box = await track.boundingBox()
    assert.ok(box)
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.68, y, {steps:10})
    await page.waitForTimeout(450)
    await page.mouse.move(box.x + box.width * 0.82, y, {steps:10})
    await page.mouse.up()
    assert.notEqual(await slider.inputValue(), original)
    await toolbar.getByRole('button', {name:'撤销 (Cmd+Z)'}).click()
    await slider.and(page.locator(`input[value="${original}"]`)).waitFor({state:'attached'})
    assert.equal(await slider.inputValue(), original)
  })
  await tested('a remote write reports an editor conflict and preserves the local text', async () => {
    await toolbar.getByText('已同步', {exact:true}).waitFor()
    const stage = page.getByRole('group', { name: '幻灯片画布', exact: true })
    const filmstrip = page.getByRole('complementary', { name: '左侧页面胶片栏' })
    await filmstrip.getByRole('button', { name: /^第 1 页/ }).click()
    const headline = stage.locator('[data-target="title"] :is(h1,h2)')
    const deckApi = `**/decks/${saved.id}`
    let releaseSave
    const permitSave = new Promise(resolve => { releaseSave = resolve })
    const gateSave = async route => {
      if (route.request().method() === 'PUT') await permitSave
      await route.continue()
    }
    await page.route(deckApi, gateSave)
    try {
      await headline.dblclick()
      await headline.fill('Locally edited, not yet synchronized')
      await headline.press('Enter')
      const existing = app.store.deck(temp, saved.id)
      const staged = await app.patch(temp, saved.id, existing.deck.slides[0].id, {setTitle:'External tool version'})
      staged()
      await page.getByText(/文稿已从主对话更新/).waitFor()
      assert.equal(await headline.innerText(), 'Locally edited, not yet synchronized')
      await page.getByRole('button', {name:'载入外部版本'}).click()
      await stage.getByText('External tool version', {exact:true}).waitFor()
    } finally {
      releaseSave()
      await page.unroute(deckApi, gateSave)
    }
  })
  await tested('the actual Autofix ETag is used for the next editor PUT', async () => {
    const existing = app.store.deck(temp, saved.id)
    const staged = await app.patch(temp, saved.id, existing.deck.slides[0].id, {region:'title',setStyle:{color:'#eeeeee'}})
    staged()
    await toolbar.getByText('已同步', {exact:true}).waitFor()
    await openExport()
    const dialog = page.getByRole('dialog')
    const repair = dialog.getByRole('button', {name:'一键自动修复对比度'})
    const fixed = page.waitForResponse(response => response.url().endsWith('/autofix'))
    await repair.click()
    const result = await fixed
    assert.equal(result.status(),200)
    const etag = result.headers().etag
    assert.ok(etag)
    await closeDialog()
    const headline = page.getByRole('group', {name:'幻灯片画布', exact:true}).locator('[data-target="title"] :is(h1,h2)')
    const savedAfterFix = page.waitForResponse(response => response.url().endsWith(`/decks/${saved.id}`) && response.request().method() === 'PUT')
    await headline.dblclick()
    await headline.fill('Edited with the Autofix version')
    await headline.press('Enter')
    const persisted = await savedAfterFix
    assert.equal(persisted.status(), 200)
    assert.equal(persisted.request().headers()['if-match'], etag)
  })
  await tested('both actual SSE streams deliver the same event but trigger one editor reconciliation', async () => {
    await toolbar.getByText('已同步', {exact:true}).waitFor()
    const agent = page.getByRole('region', {name:'Agent 局部修正栏'})
    const deckApi = `**/decks/${saved.id}`
    let releaseModel
    let releaseRead
    holdModel = new Promise(resolve => { releaseModel = resolve })
    const permitRead = new Promise(resolve => { releaseRead = resolve })
    let reads = 0
    const gateRead = async route => {
      if (route.request().method() === 'GET') {
        reads += 1
        await permitRead
      }
      await route.continue()
    }
    try {
      const opened = page.waitForResponse(response => /\/agent\/turns\/[^/]+\/events$/.test(response.url()))
      await agent.getByRole('textbox').fill('Wait for the external tool in the isolated fixture')
      await agent.getByRole('button', {name:'局部修订', exact:true}).click()
      assert.equal((await opened).status(), 200)
      await page.route(deckApi, gateRead)
      const current = app.store.deck(temp, saved.id)
      const staged = await app.patch(temp, saved.id, current.deck.slides[0].id, { setTitle: 'Shared SSE event title' })
      const write = staged()
      const events = await page.waitForFunction(version => {
        const observed = window.testDeckEvents.filter(event => event.version === version)
        return new Set(observed.map(event => event.url)).size === 2 && observed
      }, write.version)
      const deliveries = await events.jsonValue()
      assert.equal(new Set(deliveries.map(event => event.id)).size, 1)
      releaseRead()
      await page.getByText('Shared SSE event title', {exact:true}).first().waitFor()
      assert.equal(reads, 1)
      await agent.getByRole('button', {name:'取消', exact:true}).click()
    } finally {
      releaseRead()
      releaseModel()
      holdModel = undefined
      await page.unroute(deckApi, gateRead)
    }
  })
  await tested('AC-04 full gallery load honors overwrite confirmation and persists the actual template',async()=>{
    const headline = titleTarget.getByRole('heading')
    await headline.dblclick()
    await headline.fill('保留到用户批准覆盖')
    await headline.press('Enter')
    await openLaunch()
    const dialog = page.getByRole('dialog',{name:/启动台/})
    await dialog.getByRole('tab',{name:'行业样板画廊'}).click()
    const [template] = await Promise.all([
      page.waitForResponse(response=>response.request().method()==='GET' && /\/gallery\/[^/]+$/.test(response.url())),
      dialog.getByRole('button',{name:'载入整套样板',exact:true}).first().click(),
    ])
    assert.equal(template.status(),200)
    const original = await template.json()
    const coverage = dialog.getByRole('alertdialog')
    await coverage.waitFor()
    await coverage.getByRole('button',{name:'取消',exact:true}).click()
    assert.equal(await headline.innerText(),'保留到用户批准覆盖')
    await dialog.getByRole('button',{name:'载入整套样板',exact:true}).first().click()
    await coverage.waitFor()
    const [created] = await Promise.all([
      page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith('/decks')),
      coverage.getByRole('button',{name:/直接替换/}).click(),
    ])
    assert.equal(created.status(),201)
    const record = await created.json()
    const stored = app.store.deck(temp,record.id).deck
    assert.deepEqual(stored.slides.map(slide=>[slide.id,slide.title]),original.slides.map(slide=>[slide.id,slide.title]))
    assert.deepEqual(stored.theme,original.theme)
    await dialog.waitFor({state:'hidden'})
  })
  await tested('AC-11 upload a JSON file from the double-layer panel and verify the stored deck',async()=>{
    await page.reload({waitUntil:'domcontentloaded'})
    await toolbar.getByText('已同步',{exact:true}).waitFor()
    await toolbar.getByRole('radio',{name:'双层 JSON'}).click()
    const original = JSON.parse(await jsonSource.locator('pre').innerText())
    const importedTitle = '通过双层 JSON 面板导入'
    const [created] = await Promise.all([
      page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith('/decks')),
      jsonSource.locator('input[type=file]').setInputFiles({name:'slides.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify({...original,deckTitle:importedTitle})),
      }),
    ])
    assert.equal(created.status(),201)
    const record = await created.json()
    const imported = app.store.deck(temp,record.id).deck
    assert.equal(imported.deckTitle,importedTitle)
    assert.deepEqual(imported.slides.map(slide=>slide.speakerNotes),original.slides.map(slide=>slide.speakerNotes))
    await toolbar.getByRole('radio',{name:'画布'}).click()
  })
  await tested('AC-16 successful contrast repair enables the previously blocked export',async()=>{
    const unsafe = structuredClone(seed)
    unsafe.deckTitle = '仅对比度错误的导出验收'
    unsafe.slides[0].styleOverrides = {title:{color:'#eeeeee'}}
    const fixture=app.store.atomic(await app.create(temp,unsafe))
    assert.equal(fixture.gateStatus,'FAIL')
    await page.reload({waitUntil:'domcontentloaded'})
    await toolbar.getByTitle(unsafe.deckTitle,{exact:true}).waitFor()
    await openExport()
    const dialog=page.getByRole('dialog',{name:/导出交付中心/})
    const confirm=dialog.getByRole('button',{name:/确认导出/})
    assert.equal(await confirm.isDisabled(),true)
    const [fixed]=await Promise.all([
      page.waitForResponse(response=>response.url().endsWith('/autofix')),
      dialog.getByRole('button',{name:'一键自动修复对比度'}).click(),
    ])
    assert.equal(fixed.status(),200)
    const repair=await fixed.json()
    assert.equal(repair.validationSummary.errorCount,0)
    await confirm.waitFor()
    assert.equal(await confirm.isEnabled(),true)
    assert.equal(await dialog.getByRole('checkbox',{name:/我已知晓/}).count(),0)
    await closeDialog()
  })
  await tested('reduced-motion and no JavaScript runtime errors', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForFunction(() => document.documentElement.dataset.glassMode === 'reduced-motion')
    assert.deepEqual(pageErrors, [])
    assert.deepEqual(requestFailures, [])
  })
  }
} finally {
  await browser.close()
  await lifetime.close()
  await new Promise(resolve => server.close(resolve))
  await rm(temp, { recursive: true, force: true })
}
if (failures.length) {
  console.log(`Browser failures: ${failures.join(', ')}`)
  process.exitCode = 1
}
