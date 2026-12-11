/**
 * Exact 1:1 TypeScript port of html-ppt-studio/scripts/validate_deck.py
 * WCAG 2.1 contrast ratio & APCA-W3 0.0.98G-4g perceptual lightness contrast (Lc).
 */

export function normalizeHex(input: string): string | null {
  if (!input || typeof input !== 'string') return null
  const s = input.trim()
  const m3 = s.match(/^#([0-9a-fA-F]{3})$/)
  if (m3) {
    const [r, g, b] = m3[1].split('')
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  const m6 = s.match(/^#([0-9a-fA-F]{6})$/)
  if (m6) return `#${m6[1]}`.toLowerCase()
  return null
}

export function hexToRgb255(hex: string): [number, number, number] {
  const norm = normalizeHex(hex) ?? '#000000'
  const n = parseInt(norm.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  )
}

export function relLuminanceWcag(hexColor: string): number {
  const lin = (c255: number): number => {
    const c = c255 / 255.0
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = hexToRgb255(hexColor)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function wcagContrast(hex1: string, hex2: string): number {
  const l1 = relLuminanceWcag(hex1)
  const l2 = relLuminanceWcag(hex2)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * APCA-W3 0.0.98G-4g perceptual lightness contrast (Lc magnitude).
 * Matches scripts/validate_deck.py apca_lc(text_hex, bg_hex) verbatim.
 */
export function apcaLc(textHex: string, bgHex: string): number {
  const ySrgb = (h: string): number => {
    const [r, g, b] = hexToRgb255(h)
    const y =
      0.2126729 * (r / 255.0) ** 2.4 +
      0.7151522 * (g / 255.0) ** 2.4 +
      0.072175 * (b / 255.0) ** 2.4
    return y >= 0.022 ? y : y + (0.022 - y) ** (1414 / 1000)
  }

  const yt = ySrgb(textHex)
  const yb = ySrgb(bgHex)
  if (Math.abs(yb - yt) < 0.0005) return 0.0

  if (yb > yt) {
    const sapc = (yb ** 0.56 - yt ** 0.57) * 1.14
    return sapc < 0.1 ? 0.0 : (sapc - 0.027) * 100.0
  } else {
    const sapc = (yb ** 0.65 - yt ** 0.62) * 1.14
    return sapc > -0.1 ? 0.0 : Math.abs((sapc + 0.027) * 100.0)
  }
}

export interface ContrastEvaluation {
  wcag: number
  apca: number
  pass: boolean
  grade: 'AAA' | 'AA' | 'FAIL'
}

export function evaluateContrast(textHex: string, bgHex: string): ContrastEvaluation {
  const wcag = wcagContrast(textHex, bgHex)
  const apca = apcaLc(textHex, bgHex)
  const pass = wcag >= 4.5 && apca >= 60
  const grade: 'AAA' | 'AA' | 'FAIL' =
    wcag >= 7.0 && apca >= 75 ? 'AAA' : pass ? 'AA' : 'FAIL'
  return { wcag, apca, pass, grade }
}

export function isDarkBackground(bgHex: string): boolean {
  return relLuminanceWcag(bgHex) < 0.22
}

/**
 * Compute optimal foreground ink (#0b1220 or #ffffff) on an accent surface.
 */
export function pickBestInkOnSurface(surfaceHex: string): string {
  const darkInk = '#0b1220'
  const lightInk = '#ffffff'
  const darkScore = wcagContrast(darkInk, surfaceHex) + apcaLc(darkInk, surfaceHex) / 15
  const lightScore = wcagContrast(lightInk, surfaceHex) + apcaLc(lightInk, surfaceHex) / 15
  return darkScore >= lightScore ? darkInk : lightInk
}

/**
 * Adaptive "One-Click Safe Color" & Auto Contrast Guard:
 * Given a requested text color and its actual background hex (light paper, pitch-dark paper, or accent surface),
 * shifts brightness along the requested hue toward high contrast (lightening on dark bg, darkening on light bg),
 * falling back to guaranteed AAA light (#f8fafc) or dark ink (#0f172a).
 */
export function findSafeTextColor(requestedHex: string, bgHex: string): string {
  const norm = normalizeHex(requestedHex)
  const darkBg = isDarkBackground(bgHex)
  const fallback = darkBg ? '#f8fafc' : '#0f172a'

  if (!norm) return fallback
  if (evaluateContrast(norm, bgHex).pass) return norm

  const [r, g, b] = hexToRgb255(norm)
  const target: [number, number, number] = darkBg ? [248, 250, 252] : [15, 23, 42]

  // Preserve user hue by stepping toward target until WCAG >= 4.5 AND APCA Lc >= 60
  for (let step = 1; step <= 24; step++) {
    const t = step / 24
    const cand = rgbToHex(
      r + (target[0] - r) * t,
      g + (target[1] - g) * t,
      b + (target[2] - b) * t,
    )
    if (evaluateContrast(cand, bgHex).pass) {
      return cand
    }
  }
  return fallback
}

/**
 * Adaptive safe accent color that passes both accent-on-paper AND ink-on-accent.
 */
export function findSafeAccentColor(requestedHex: string, paperHex: string): string {
  const darkBg = isDarkBackground(paperHex)
  const norm = normalizeHex(requestedHex) ?? (darkBg ? '#38bdf8' : '#1d4ed8')

  const isDualSafe = (hex: string) => {
    const onPaper = evaluateContrast(hex, paperHex).pass
    const ink = pickBestInkOnSurface(hex)
    const onAccent = evaluateContrast(ink, hex).pass
    return onPaper && onAccent
  }

  if (isDualSafe(norm)) return norm

  const [r, g, b] = hexToRgb255(norm)
  const target: [number, number, number] = darkBg ? [125, 211, 252] : [20, 45, 110]
  for (let step = 1; step <= 24; step++) {
    const t = step / 24
    const cand = rgbToHex(
      r + (target[0] - r) * t,
      g + (target[1] - g) * t,
      b + (target[2] - b) * t,
    )
    if (isDualSafe(cand)) return cand
  }

  return darkBg ? '#38bdf8' : '#1d4ed8'
}

export function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = hexToRgb255(hex)
  return rgbToHex(r * factor, g * factor, b * factor)
}

export function tintHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb255(hex)
  return rgbToHex(255 - (255 - r) * amount, 255 - (255 - g) * amount, 255 - (255 - b) * amount)
}
