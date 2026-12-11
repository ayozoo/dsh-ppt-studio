import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'

async function placeWindow(page, display) {
  const cdp = await page.context().newCDPSession(page)
  try {
    const {windowId} = await cdp.send('Browser.getWindowForTarget')
    await cdp.send('Browser.setWindowBounds',{windowId,bounds:{
      left:display.availLeft+24, top:display.availTop+40,
      width:Math.min(1260,display.availWidth-48),height:Math.min(780,display.availHeight-80),
    }})
  } finally { await cdp.detach() }
  await page.waitForFunction(display => screenX >= display.left && screenX < display.right &&
    screenY >= display.top && screenY < display.bottom, {
    left:display.availLeft,right:display.availLeft+display.availWidth,
    top:display.availTop,bottom:display.availTop+display.availHeight,
  }, { timeout: 4500 })
  return page.evaluate(() => ({screenX,screenY,outerWidth,outerHeight}))
}

export async function verifyHardware(origin, evidence) {
  const browser = await chromium.launch({headless:false,args:['--no-focus-on-launch']})
  try {
    const cdp = await browser.newBrowserCDPSession()
    const {gpu} = await cdp.send('SystemInfo.getInfo')
    console.log('HARDWARE GPU', JSON.stringify({
      devices: gpu.devices.map(({vendorString,deviceString})=>({vendorString,deviceString})),
      renderer: gpu.auxAttributes.glRenderer, feature: gpu.featureStatus.webgl2,
    }))
    const context = await browser.newContext({viewport:null})
    await context.addCookies([{name:'m4-fixture',value:'true',url:origin}])
    await context.addInitScript(() => {
      const native = HTMLCanvasElement.prototype.getContext
      const contexts = new Set()
      window.hardwareGl = contexts
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        const context = Reflect.apply(native, this, [type,...args])
        if (type === 'webgl2' && context) contexts.add(context)
        return context
      }
    })
    const page = await context.newPage()
    await page.goto(`${origin}/ppt-studio/`)
    await page.getByRole('button',{name:/导出交付/}).waitFor()
    const mode = page.locator('html')
    assert.equal(await mode.getAttribute('data-glass-mode'),'webgl2')
    const target = await context.newCDPSession(page)
    const {targetInfo} = await target.send('Target.getTargetInfo')
    await target.detach()
    await cdp.send('Browser.setPermission',{permission:{name:'window-management'},setting:'granted',origin,
      browserContextId:targetInfo.browserContextId})
    const displays = await page.evaluate(async () => {
      const {screens} = await window.getScreenDetails()
      return screens.map(({label,availLeft,availTop,availWidth,availHeight,isPrimary})=>
        ({label,availLeft,availTop,availWidth,availHeight,isPrimary}))
    })
    console.log('HARDWARE displays',JSON.stringify(displays))
    assert.ok(displays.length>=2,'Chromium did not expose two physical displays.')
    const primary = displays.find(item=>item.isPrimary) ?? displays[0]
    const secondary = displays.find(item=>item!==primary)
    const presenterBounds = await placeWindow(page,primary)
    await page.getByRole('radio',{name:'演讲者'}).click()
    const opening = page.waitForEvent('popup')
    await page.getByRole('button',{name:'打开独立观众屏'}).click()
    const audience = await opening
    const audienceBounds = await placeWindow(audience,secondary)
    await page.getByText('观众屏已同步',{exact:true}).waitFor()
    const black = page.getByRole('button',{name:'观众屏黑屏 (B)'})
    await black.click()
    await audience.waitForFunction(() => getComputedStyle(document.elementFromPoint(innerWidth/2,innerHeight/2)).backgroundColor===
      'rgb(0, 0, 0)')
    await page.getByText(/观众屏已黑屏/).waitFor()
    await black.click()
    await audience.waitForFunction(() => !document.elementFromPoint(innerWidth/2,innerHeight/2).classList.contains('z-50'))
    await page.getByRole('button',{name:'同步激光笔 (L)'}).click()
    await page.getByText(/激光笔已激活/).first().waitFor()
    console.log('HARDWARE physical presenter/audience windows',JSON.stringify({presenterBounds,audienceBounds}))
    await page.screenshot({path:join(evidence,'07-physical-presenter.png'),timeout:12000})
    await audience.screenshot({path:join(evidence,'08-physical-audience.png'),timeout:12000})
    await audience.close()
    await page.getByRole('radio',{name:'画布'}).click()
    const activeGl = () => page.evaluate(() =>
      [...window.hardwareGl].filter(context=>!context.isContextLost()).length)
    const before = await activeGl()
    await page.getByRole('button',{name:/导出交付/}).click()
    await page.getByRole('dialog').waitFor()
    const peak = await page.evaluate(() => ({
      total:window.hardwareGl.size,
      active:[...window.hardwareGl].filter(context=>!context.isContextLost()).length,
    }))
    assert.ok(peak.active>0 && peak.active<=32)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state:'hidden'})
    const after = await activeGl()
    console.log('HARDWARE context count around dialog',JSON.stringify({before,peak,after}))
    assert.equal(after,before)
    // Dispatch a real driver-extension loss only to this isolated page's contexts.
    // Keep the driver and other browser processes untouched.
    const extensionResult = await page.evaluate(async () => {
      const active = [...window.hardwareGl].filter(context=>!context.isContextLost())
      const lost = []
      const output = []
      for(const context of active.slice(0,2)) {
        const extension = context.getExtension('WEBGL_lose_context')
        if (!extension) continue
        const wait = new Promise(resolve => {
          context.canvas.addEventListener('webglcontextlost',() => resolve(true),{once:true})
          setTimeout(()=>resolve(false),500)
        })
        extension.loseContext()
        lost.push(context)
        output.push(await wait)
      }
      // React 19 batches the outside-event state update; let the commit flush first.
      await new Promise(resolve => setTimeout(resolve, 600))
      return {
        lostEvents:output, disconnected:lost.filter(context=>!context.canvas.isConnected).length,
        mode:document.documentElement.dataset.glassMode,
      }
    })
    console.log('HARDWARE isolated real-context loss',JSON.stringify(extensionResult))
    assert.ok(extensionResult.lostEvents.every(Boolean))
    assert.equal(extensionResult.lostEvents.length,2,'Fewer than two isolated contexts allowed forced loss.')
    await page.reload()
    await page.getByRole('button',{name:/导出交付/}).waitFor()
    const attachedLoss = await page.evaluate(async () => {
      const output = []
      for(let step=0;step<2;step++) {
        const canvas = document.createElement('canvas')
        canvas.hidden = true
        document.body.append(canvas)
        try {
          const context = canvas.getContext('webgl2')
          const extension = context?.getExtension('WEBGL_lose_context')
          if (!extension) throw Error('Cannot create an isolated test context')
          const observed = new Promise(resolve => {
            canvas.addEventListener('webglcontextlost',()=>resolve(true),{once:true})
            setTimeout(()=>resolve(false),500)
          })
          extension.loseContext()
          output.push(await observed)
        } finally { canvas.remove() }
      }
      return output
    })
    assert.deepEqual(attachedLoss,[true,true])
    await page.waitForFunction(()=>document.documentElement.dataset.glassMode==='css-fallback')
    console.log('HARDWARE attached test canvases: two real events switched provider to css-fallback.')
    await page.goto(`${origin}/ppt-studio/?glass=css`)
    await page.getByRole('button',{name:/导出交付/}).click()
    await page.getByRole('dialog',{name:/导出交付中心/}).waitFor()
    assert.equal(await mode.getAttribute('data-glass-mode'),'css-fallback')
    console.log('HARDWARE forced CSS fallback opens the real export dialog.')
    assert.equal(extensionResult.mode,'css-fallback','Real context losses did not reach the fallback provider.')
  } finally { await browser.close() }
}
