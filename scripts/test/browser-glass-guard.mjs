import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'

// Run the built workbench in the DSH iframe topology with the real Host and Python sidecar.
// The host realm remains native. Instrument only the child before the application loads.
function instrumentCanvas() {
  const original = HTMLCanvasElement.prototype.getContext
  window.glassContexts = new Set()
  window.preAppGetContext = HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const context = Reflect.apply(original, this, [type, ...args])
    if (type === 'webgl2' && context) window.glassContexts.add(context)
    return context
  }
}

function forceContextEvent(context, kind, timeout) {
  const extension = context.glassTestExtension ?? context.getExtension('WEBGL_lose_context')
  if (!extension) throw new Error('WEBGL_lose_context unavailable on the selected official canvas')
  context.glassTestExtension = extension
  return new Promise(resolve => {
    const controller = new AbortController()
    const finish = (observed) => {
      clearTimeout(timer)
      controller.abort()
      resolve(observed)
    }
    const timer = setTimeout(() => finish(false), timeout)
    context.canvas.addEventListener(`webglcontext${kind}`, () => finish(true), { signal: controller.signal })
    if (kind === 'lost') extension.loseContext()
    else extension.restoreContext()
  })
}

async function verifyStrictMode(context, record) {
  // Vite serves the real provider and React development build. A layout-effect child
  // creates an offscreen context on each StrictMode pass and exposes actual root.unmount().
  const vite = await createServer({
    root: resolve('web'),
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [{
      name: 'glass-guard-lifecycle-fixture',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url !== '/ppt-studio/glass-guard-lifecycle.html') return next()
          const html = await server.transformIndexHtml(req.url, `<!doctype html>
            <div id="root"></div>
            <script type="module">
              import {createElement, StrictMode, useLayoutEffect} from 'react'
              import {createRoot} from 'react-dom/client'
              import {GlassCapabilityProvider} from '/src/providers/GlassCapabilityProvider.tsx'
              window.lifecycleCanvases = []
              function CanvasProbe() {
                useLayoutEffect(() => {
                  const canvas = document.createElement('canvas')
                  if (!canvas.getContext('webgl2')) throw new Error('Development WebGL2 context unavailable')
                  window.lifecycleCanvases.push(canvas)
                }, [])
                return null
              }
              const root = createRoot(document.getElementById('root'))
              window.unmountGlass = () => root.unmount()
              root.render(createElement(StrictMode, null, createElement(GlassCapabilityProvider, null, createElement(CanvasProbe))))
            </script>`)
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end(html)
        })
      },
    }],
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await vite.listen()
    await page.addInitScript(instrumentCanvas)
    await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}/ppt-studio/glass-guard-lifecycle.html`)
    await page.waitForFunction(() => window.lifecycleCanvases?.length === 2)
    const result = await page.evaluate(() => {
      const [initial, replayed] = window.lifecycleCanvases
      const guard = window.__pptGlassGuard
      const wrapped = guard.isWrapped()
      const exercise = canvas => {
        canvas.dispatchEvent(new Event('webglcontextlost'))
        const lost = guard.getLossCount()
        canvas.dispatchEvent(new Event('webglcontextrestored'))
        return [lost, guard.getLossCount()]
      }
      const beforeUnmount = [exercise(initial), exercise(replayed)]
      replayed.dispatchEvent(new Event('webglcontextlost'))
      window.unmountGlass()
      const afterUnmount = window.lifecycleCanvases.map(exercise)
      return {
        wrapped, beforeUnmount, afterUnmount,
        restored: HTMLCanvasElement.prototype.getContext === window.preAppGetContext,
        originalClean: !Object.hasOwn(window.preAppGetContext, Symbol.for('dsh-ppt-studio.glass-webgl-guard')),
        wrappedAfterUnmount: guard.isWrapped(),
      }
    })
    record(`StrictMode replay and actual React unmount ${JSON.stringify(result)}`)
    assert.deepEqual(result, {
      wrapped: true, beforeUnmount: [[1, 0], [1, 0]], afterUnmount: [[0, 0], [0, 0]],
      restored: true, originalClean: true, wrappedAfterUnmount: false,
    })
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
    await vite.close()
  }
}

export async function verifyGlassGuard(origin, evidence, { hardware = false } = {}) {
  const browser = await chromium.launch(hardware
    ? { headless: false, args: ['--no-focus-on-launch'] }
    : { headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const record = line => console.log(`GLASS ${line}`)
  try {
    const cdp = await browser.newBrowserCDPSession()
    const { gpu } = await cdp.send('SystemInfo.getInfo')
    const renderer = gpu.auxAttributes.glRenderer
    record(`GPU ${JSON.stringify({ hardware, renderer, feature: gpu.featureStatus.webgl2 })}`)
    if (hardware) assert.doesNotMatch(renderer, /SwiftShader|Software/i)
    await cdp.detach()

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true })
    await context.addCookies([{ name: 'm4-fixture', value: 'true', url: origin }])
    await context.addInitScript({ content: `if (window !== window.top) (${instrumentCanvas})()` })
    await context.addInitScript({ content: `window.forceGlassContextEvent = ${forceContextEvent}` })
    const host = await context.newPage()
    const errors = []
    host.on('pageerror', error => errors.push(error.message))
    host.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await host.route(`${origin}/__glass-host`, route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><link rel="icon" href="data:,"><script>window.hostGetContext = HTMLCanvasElement.prototype.getContext</script><iframe title="PPT 工作台" style="width:1240px;height:680px;border:0" src="/ppt-studio/"></iframe>',
    }))
    await host.goto(`${origin}/__glass-host`)
    const frame = host.frames()[1]
    const toolbar = frame.getByRole('button', { name: /导出交付/ })
    const mode = frame.locator('html')
    const waitForGlass = async () => {
      await toolbar.waitFor()
      await frame.waitForFunction(() => document.documentElement.dataset.glassMode === 'webgl2' &&
        [...window.glassContexts].filter(gl => !gl.canvas.isConnected && !gl.isContextLost()).length >= 2)
      assert.equal(await frame.evaluate(() => window.__pptGlassGuard.isWrapped()), true)
      await frame.evaluate(() => {
        window.glassPair = [...window.glassContexts].filter(gl => !gl.canvas.isConnected && !gl.isContextLost()).slice(0, 2)
      })
    }
    const force = (index, kind, timeout) => frame.evaluate(({ index, kind, timeout }) =>
      window.forceGlassContextEvent(window.glassPair[index], kind, timeout), { index, kind, timeout })
    await waitForGlass()
    const afterCommit = () => frame.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return { mode: document.documentElement.dataset.glassMode, count: window.__pptGlassGuard.getLossCount() }
    })

    assert.equal(await force(0, 'lost', 4000), true)
    const firstLoss = await afterCommit()
    assert.deepEqual(firstLoss, { mode: 'webgl2', count: 1 })
    const restoredEvent = await force(0, 'restored', 3000)
    if (!restoredEvent) {
      await frame.evaluate(() => window.glassPair[0].canvas.dispatchEvent(new Event('webglcontextrestored')))
    }
    const afterRestore = await afterCommit()
    assert.deepEqual(afterRestore, { mode: 'webgl2', count: 0 })
    assert.equal(await force(1, 'lost', 4000), true)
    const nextLoss = await afterCommit()
    assert.deepEqual(nextLoss, { mode: 'webgl2', count: 1 })
    record(`single loss and reset ${JSON.stringify({ firstLoss, restoredEvent, syntheticRestore: !restoredEvent, afterRestore, nextLoss })}`)

    await frame.goto(`${origin}/ppt-studio/`)
    await waitForGlass()
    assert.equal(await force(0, 'lost', 4000), true)
    assert.deepEqual(await afterCommit(), { mode: 'webgl2', count: 1 })
    assert.equal(await force(1, 'lost', 4000), true)
    const verifyReleased = async (expectedCount) => {
      await frame.waitForFunction(() => document.documentElement.dataset.glassMode === 'css-fallback')
      await afterCommit()
      const result = await frame.evaluate(() => {
        const guard = window.__pptGlassGuard
        const counts = [guard.getLossCount()]
        const exercise = canvas => {
          canvas.dispatchEvent(new Event('webglcontextlost'))
          counts.push(guard.getLossCount())
          canvas.dispatchEvent(new Event('webglcontextrestored'))
          counts.push(guard.getLossCount())
        }
        for (const gl of window.glassPair ?? []) exercise(gl.canvas)
        const fresh = document.createElement('canvas')
        const callable = Boolean(fresh.getContext('webgl2'))
        exercise(fresh)
        return {
          counts, callable, wrapped: guard.isWrapped(),
          restored: HTMLCanvasElement.prototype.getContext === window.preAppGetContext,
          originalClean: !Object.hasOwn(window.preAppGetContext, Symbol.for('dsh-ppt-studio.glass-webgl-guard')),
        }
      })
      record(`CSS release ${JSON.stringify({ query: new URL(frame.url()).search, ...result })}`)
      assert.deepEqual(result, {
        counts: Array(expectedCount === 2 ? 7 : 3).fill(expectedCount),
        callable: true, wrapped: false, restored: true, originalClean: true,
      })
    }
    await verifyReleased(2)
    assert.equal(await mode.getAttribute('data-glass-mode'), 'css-fallback')
    await host.screenshot({ path: `${evidence}/10-glass-css-fallback.png` })

    await toolbar.click()
    const dialog = frame.getByRole('dialog', { name: /导出交付中心/ })
    await dialog.getByText(/纯净交互 HTML/).first().click()
    const risk = dialog.getByRole('checkbox', { name: /我已知晓/ })
    if (await risk.count()) await risk.check()
    const [file, response] = await Promise.all([
      host.waitForEvent('download', { timeout: 30000 }),
      host.waitForResponse(res => res.request().method() === 'POST' && /\/decks\/[^/]+\/exports$/.test(new URL(res.url()).pathname)),
      dialog.getByRole('button', { name: /确认导出/ }).click(),
    ])
    assert.ok(response.ok(), `Host export failed with HTTP ${response.status()}`)
    assert.match(file.suggestedFilename(), /\.html$/)
    const artifact = `${evidence}/11-degraded-export.html`
    await file.saveAs(artifact)
    assert.match(await readFile(artifact, 'utf8'), /<!doctype html>/i)
    await dialog.waitFor({ state: 'hidden' })
    record(`degraded Host/Python export ${response.status()} ${file.suggestedFilename()}`)

    await frame.goto(`${origin}/ppt-studio/?glass=css`)
    await toolbar.waitFor()
    await verifyReleased(0)
    await frame.goto(`${origin}/ppt-studio/`)
    await waitForGlass()
    const hostState = await host.evaluate(() => ({
      identityKept: HTMLCanvasElement.prototype.getContext === window.hostGetContext,
      originalClean: !Object.hasOwn(window.hostGetContext, Symbol.for('dsh-ppt-studio.glass-webgl-guard')),
      guardAbsent: !Object.hasOwn(window, '__pptGlassGuard'),
    }))
    record(`same-origin host isolation ${JSON.stringify(hostState)}`)
    assert.deepEqual(hostState, { identityKept: true, originalClean: true, guardAbsent: true })
    assert.deepEqual(errors, [], 'workbench iframe logged browser errors')
    await host.screenshot({ path: `${evidence}/12-glass-iframe-isolation.png` })
    await host.close()
    await verifyStrictMode(context, record)
  } finally {
    await browser.close()
  }
}
