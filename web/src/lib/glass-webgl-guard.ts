// Architecture v1.1.9 §9.11: official Liquid Glass keeps its WebGL2 canvases detached from
// the DOM, so `webglcontextlost` never bubbles to document listeners. This observability-only
// wrapper counts per-canvas listeners in this iframe realm; it must not touch the host realm.

type ContextId = '2d' | 'webgl' | 'webgl2' | 'bitmaprenderer' | 'webgl2-compute'

type CanvasLike = {
  getContext(id: '2d', attributes?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D | null
  getContext(id: 'webgl' | 'webgl2', attributes?: WebGLContextAttributes): WebGLRenderingContext | null
  getContext(id: ContextId, attributes?: object): RenderingContext | null
  getContext(id: string, attributes?: object): RenderingContext | null
}

type GetContext = (this: CanvasLike, id: string, attributes?: object) => RenderingContext | null
type Observer = { onLoss: () => void; onRestored: () => void }

const WRAPPED = Symbol.for('dsh-ppt-studio.glass-webgl-guard')

let originalGetContext: GetContext | null = null
let observer: Observer | null = null
let controller: AbortController | null = null
let subscribed = new WeakSet<HTMLCanvasElement>()
const excluded = new WeakSet<HTMLCanvasElement>()

function subscribe(canvas: HTMLCanvasElement) {
  if (!controller || subscribed.has(canvas)) return
  subscribed.add(canvas)
  canvas.addEventListener(
    'webglcontextlost',
    () => {
      observer?.onLoss()
    },
    { signal: controller.signal },
  )
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      observer?.onRestored()
    },
    { signal: controller.signal },
  )
}

function wrappedGetContext(this: CanvasLike, ...args: Parameters<GetContext>): RenderingContext | null {
  const context = originalGetContext?.apply(this, args) ?? null
  if (args[0] === 'webgl2' && context && this instanceof HTMLCanvasElement && !excluded.has(this)) {
    subscribe(this)
  }
  return context
}

function isWrapped(): boolean {
  return (HTMLCanvasElement.prototype.getContext as unknown as Record<symbol, unknown>)[WRAPPED] === true
}

export { isWrapped as isGlassGuardWrapped }

export function markGlassProbeCanvas(canvas: HTMLCanvasElement) {
  excluded.add(canvas)
}

export function installGlassWebglGuard(nextObserver: Observer) {
  observer = nextObserver
  controller ??= new AbortController()
  if (!isWrapped()) {
    const candidate: unknown = HTMLCanvasElement.prototype.getContext
    if (typeof candidate !== 'function') throw new Error('HTMLCanvasElement.prototype.getContext is unavailable')
    originalGetContext = candidate as GetContext
    const replacement = wrappedGetContext as unknown as HTMLCanvasElement['getContext']
    ;(replacement as unknown as Record<symbol, boolean>)[WRAPPED] = true
    HTMLCanvasElement.prototype.getContext = replacement
  }
  return teardownGlassWebglGuard
}

export function teardownGlassWebglGuard() {
  controller?.abort()
  controller = null
  observer = null
  subscribed = new WeakSet()
  if (originalGetContext) {
    HTMLCanvasElement.prototype.getContext = originalGetContext as HTMLCanvasElement['getContext']
  }
  originalGetContext = null
}
