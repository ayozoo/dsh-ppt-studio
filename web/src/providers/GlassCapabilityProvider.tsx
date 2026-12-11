import { createContext, useEffect, useInsertionEffect, useState, type ReactNode } from 'react'
import { installGlassWebglGuard, isGlassGuardWrapped, markGlassProbeCanvas, teardownGlassWebglGuard } from '../lib/glass-webgl-guard'

type GlassMode = 'webgl2' | 'css-fallback' | 'reduced-motion'
export const GlassCapability = createContext<GlassMode>('css-fallback')
const preference = () => matchMedia('(prefers-reduced-motion: reduce)')

// §9.11: the wrapper is installed at module load so it is active before any glass
// component (or the capability probe) creates a WebGL2 context.
const lossState = { count: 0, degrade: null as (() => void) | null }
const lossObserver = {
  onLoss: () => {
    lossState.count += 1
    if (lossState.count >= 2) lossState.degrade?.()
  },
  onRestored: () => {
    lossState.count = 0
  },
}
installGlassWebglGuard(lossObserver)

// §9.11 verification surface: runs the exact unmount restore path (teardownGlassWebglGuard).
Object.assign(globalThis, {
  __pptGlassGuard: {
    teardown: () => teardownGlassWebglGuard(),
    isWrapped: () => isGlassGuardWrapped(),
    getLossCount: () => lossState.count,
  },
})

function probe() {
  if (new URLSearchParams(location.search).get('glass') === 'css') return false
  try {
    const canvas = document.createElement('canvas')
    markGlassProbeCanvas(canvas)
    const gl = canvas.getContext('webgl2')
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

export function GlassCapabilityProvider({ children }: { children: ReactNode }) {
  const [canUseWebgl, setCanUseWebgl] = useState(probe)
  const [reduced, setReduced] = useState(() => preference().matches)
  const [hostReduced, setHostReduced] = useState(false)
  const mode = reduced || hostReduced ? 'reduced-motion' : canUseWebgl ? 'webgl2' : 'css-fallback'
  document.documentElement.dataset.glassMode = mode
  useEffect(() => {
    const motion = preference()
    const onMotion = () => setReduced(motion.matches)
    const onHostMotion = (event: Event) => setHostReduced((event as CustomEvent<unknown>).detail === true)
    motion.addEventListener('change', onMotion)
    window.addEventListener('ppt-host-motion', onHostMotion)
    return () => {
      motion.removeEventListener('change', onMotion)
      window.removeEventListener('ppt-host-motion', onHostMotion)
    }
  }, [])
  useInsertionEffect(() => () => { lossState.count = 0 }, [])
  // The guard is ready before child layout effects and survives StrictMode's effect replay.
  // Reinstalling retains the subscriptions collected by the early module-level wrapper.
  useInsertionEffect(() => {
    if (!canUseWebgl) {
      teardownGlassWebglGuard()
      return
    }
    const teardown = installGlassWebglGuard(lossObserver)
    lossState.degrade = () => setCanUseWebgl(false)
    // Keep DOM-attached contexts recoverable. The guard is the sole loss counter.
    const onDocumentLoss = (event: Event) => event.preventDefault()
    document.addEventListener('webglcontextlost', onDocumentLoss, true)
    if (lossState.count >= 2) {
      queueMicrotask(() => {
        if (lossState.count >= 2) lossState.degrade?.()
      })
    }
    return () => {
      lossState.degrade = null
      document.removeEventListener('webglcontextlost', onDocumentLoss, true)
      teardown()
    }
  }, [canUseWebgl])
  return <GlassCapability.Provider value={mode}>{children}</GlassCapability.Provider>
}
