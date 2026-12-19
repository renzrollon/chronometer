// Standalone scatter SVG for the quality-versus-cost plot (spec: eval-report "Quality-versus-cost
// plot"; design D20). No chart library: the zero-dependency rule rules one out.
//
//   scatterSvg({ title, note?, xLabel, yLabel, yDomain?, points, omitted?, arms?, width?, height? }) -> string
//     points:  [{ x, y, arm, label? }]   x is list-price cost in USD, y the plotted score
//     omitted: [{ reason, count }]       runs left off the plot, listed above it
//     note:    one line under the omitted runs, such as what a score is the mean of
//     arms:    the arm order for colour and shape; defaults to ARM_NAMES from lib/catalog.mjs
//
// Every arm keeps one colour and one marker shape in the fixed arm order, so an arm looks the same
// in every task's plot whichever arms that plot holds. A scatter puts every pair of series side by
// side, and past three hues no categorical palette stays distinguishable for every colour-vision
// type, so the shape is the second encoding and the legend names both. Each point carries a
// <title> tooltip. The output is deterministic: no clock, no randomness, fixed number formatting.
// Styles live in an internal <style> element with a light palette and a dark one, so the file needs
// nothing outside itself.

import { ARM_NAMES } from './catalog.mjs'

// The validated reference categorical palette (light and dark steps of the same eight hues).
const PALETTE = [
  ['#2a78d6', '#3987e5'],
  ['#eb6834', '#d95926'],
  ['#1baf7a', '#199e70'],
  ['#eda100', '#c98500'],
  ['#e87ba4', '#d55181'],
  ['#008300', '#008300'],
  ['#6250d6', '#9085e9'],
  ['#e34948', '#e66767']
]
const OVERFLOW = ['#8a8984', '#8a8984']
const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'triangle-down', 'pentagon', 'hexagon', 'star']

const SURFACE = { light: '#fcfcfb', dark: '#1a1a19' }
const INK = { light: ['#0b0b0b', '#52514e', '#e4e3df'], dark: ['#f0efec', '#c3c2b7', '#33332f'] }

const MARKER = 9

function escapeXml(text) {
  return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])
}

const fixed = value => {
  const text = value.toFixed(1)
  return text === '-0.0' ? '0.0' : text
}

function trimNumber(value) {
  const text = value.toFixed(2).replace(/\.?0+$/, '')
  return text === '-0' ? '0' : text
}

/** Round tick steps (1, 2, 2.5 or 5 times a power of ten) covering [lo, hi]. */
export function niceTicks(lo, hi, target = 5) {
  if (!(hi > lo)) hi = lo + 1
  const raw = (hi - lo) / target
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw)
  const start = Math.floor(lo / step + 1e-9) * step
  const end = Math.ceil(hi / step - 1e-9) * step
  const ticks = []
  for (let i = 0; start + i * step <= end + step * 1e-9; i += 1) ticks.push(Number((start + i * step).toPrecision(12)))
  return ticks
}

/** The colour slot and shape for each arm: known arms in the fixed order, any others after them by name. */
export function armStyles(arms = ARM_NAMES, present = []) {
  const extra = [...new Set(present)].filter(arm => !arms.includes(arm)).sort()
  const styles = new Map()
  ;[...arms, ...extra].forEach((arm, index) => {
    const [light, dark] = PALETTE[index] ?? OVERFLOW
    styles.set(arm, { slot: index + 1, light, dark, shape: SHAPES[index % SHAPES.length] })
  })
  return styles
}

function polygon(cx, cy, r, sides, rotate = -Math.PI / 2, inner = null) {
  const points = []
  const count = inner ? sides * 2 : sides
  for (let i = 0; i < count; i += 1) {
    const radius = inner && i % 2 ? inner : r
    const angle = rotate + (i * 2 * Math.PI) / count
    points.push(`${fixed(cx + radius * Math.cos(angle))},${fixed(cy + radius * Math.sin(angle))}`)
  }
  return ['polygon', `points="${points.join(' ')}"`]
}

/** One marker as [element name, attributes]. */
function marker(shape, cx, cy, size = MARKER) {
  const r = size / 2
  switch (shape) {
    case 'circle':
      return ['circle', `cx="${fixed(cx)}" cy="${fixed(cy)}" r="${fixed(r)}"`]
    case 'square':
      return ['rect', `x="${fixed(cx - r * 0.9)}" y="${fixed(cy - r * 0.9)}" width="${fixed(r * 1.8)}" height="${fixed(r * 1.8)}" rx="1"`]
    case 'triangle':
      return polygon(cx, cy, r * 1.15, 3)
    case 'triangle-down':
      return polygon(cx, cy, r * 1.15, 3, Math.PI / 2)
    case 'diamond':
      return polygon(cx, cy, r * 1.2, 4)
    case 'pentagon':
      return polygon(cx, cy, r * 1.1, 5)
    case 'hexagon':
      return polygon(cx, cy, r * 1.05, 6)
    default:
      return polygon(cx, cy, r * 1.3, 5, -Math.PI / 2, r * 0.6)
  }
}

function styleBlock(styles) {
  const series = mode =>
    [...styles.values()].map(s => `.s${s.slot}{fill:${s[mode]}}`).join('')
  const theme = mode => {
    const [primary, secondary, grid] = INK[mode]
    return (
      `.bg{fill:${SURFACE[mode]}}.ink{fill:${primary}}.muted{fill:${secondary}}` +
      `.grid{stroke:${grid}}.axis{stroke:${secondary}}.pt{stroke:${SURFACE[mode]}}${series(mode)}`
    )
  }
  return (
    `<style>text{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}` +
    `.grid{stroke-width:1}.axis{stroke-width:1}.pt{stroke-width:1.5;fill-opacity:0.9}` +
    `${theme('light')}@media (prefers-color-scheme: dark){${theme('dark')}}</style>`
  )
}

function omittedLine(omitted) {
  const rows = omitted.filter(row => row.count > 0)
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  if (total === 0) return 'Omitted: none'
  const runs = total === 1 ? 'run' : 'runs'
  return `Omitted: ${total} ${runs} (${rows.map(row => `${row.reason} ${row.count}`).join(', ')})`
}

/**
 * A standalone scatter plot. Points whose x or y is not a finite number cannot be placed; they are
 * added to the omitted list as `no plottable value` rather than drawn at zero.
 */
export function scatterSvg({ title, note = null, xLabel, yLabel, yDomain, points = [], omitted = [], arms = ARM_NAMES, width = 640, height = 420 }) {
  const plotted = points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
  const unplaced = points.length - plotted.length
  const omittedRows = unplaced ? [...omitted, { reason: 'no plottable value', count: unplaced }] : omitted
  const styles = armStyles(arms, plotted.map(p => p.arm))
  const shown = [...styles.keys()].filter(arm => plotted.some(p => p.arm === arm))

  const legendWidth = shown.length > 1 ? 150 : 0
  const left = 64
  const right = width - 24 - legendWidth
  const top = 78
  const bottom = height - 52

  const xTicks = niceTicks(0, Math.max(0, ...plotted.map(p => p.x)))
  const [yLo, yHi] = yDomain ?? [Math.min(0, ...plotted.map(p => p.y)), Math.max(1, ...plotted.map(p => p.y))]
  const yTicks = niceTicks(yLo, yHi)
  const xMax = xTicks[xTicks.length - 1]
  const [y0, y1] = [yTicks[0], yTicks[yTicks.length - 1]]
  const sx = x => left + ((x - xTicks[0]) / (xMax - xTicks[0])) * (right - left)
  const sy = y => bottom - ((y - y0) / (y1 - y0)) * (bottom - top)

  const out = []
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`
  )
  out.push(`<title>${escapeXml(title)}</title>`)
  out.push(styleBlock(styles))
  out.push(`<rect class="bg" x="0" y="0" width="${width}" height="${height}"/>`)
  out.push(`<text class="ink" x="${left}" y="26" font-size="15" font-weight="600">${escapeXml(title)}</text>`)
  const subtitle = shown.length === 1 ? ` · arm ${shown[0]}` : ''
  out.push(`<text class="muted" x="${left}" y="48" font-size="12">${escapeXml(omittedLine(omittedRows) + subtitle)}</text>`)
  if (note) out.push(`<text class="muted" x="${left}" y="64" font-size="11">${escapeXml(note)}</text>`)

  for (const tick of yTicks) {
    const y = fixed(sy(tick))
    out.push(`<line class="grid" x1="${left}" y1="${y}" x2="${right}" y2="${y}"/>`)
    out.push(`<text class="muted" x="${left - 8}" y="${y}" font-size="11" text-anchor="end" dominant-baseline="middle">${trimNumber(tick)}</text>`)
  }
  for (const tick of xTicks) {
    const x = fixed(sx(tick))
    out.push(`<line class="grid" x1="${x}" y1="${top}" x2="${x}" y2="${bottom}"/>`)
    out.push(`<text class="muted" x="${x}" y="${bottom + 18}" font-size="11" text-anchor="middle">$${trimNumber(tick)}</text>`)
  }
  out.push(`<line class="axis" x1="${left}" y1="${bottom}" x2="${right}" y2="${bottom}"/>`)
  out.push(`<text class="muted" x="${fixed((left + right) / 2)}" y="${height - 12}" font-size="12" text-anchor="middle">${escapeXml(xLabel)}</text>`)
  const yMid = fixed((top + bottom) / 2)
  out.push(`<text class="muted" x="16" y="${yMid}" font-size="12" text-anchor="middle" transform="rotate(-90 16 ${yMid})">${escapeXml(yLabel)}</text>`)

  if (plotted.length === 0) {
    out.push(`<text class="muted" x="${fixed((left + right) / 2)}" y="${yMid}" font-size="12" text-anchor="middle">No scored runs to plot</text>`)
  }
  for (const p of plotted) {
    const s = styles.get(p.arm)
    const tip = `${p.label ?? p.arm}: ${yLabel} ${trimNumber(p.y)}, ${xLabel} $${trimNumber(p.x)}`
    const [tag, attrs] = marker(s.shape, sx(p.x), sy(p.y))
    out.push(`<${tag} ${attrs} class="pt s${s.slot}"><title>${escapeXml(tip)}</title></${tag}>`)
  }

  if (legendWidth) {
    const x = right + 24
    shown.forEach((arm, index) => {
      const s = styles.get(arm)
      const y = top + 8 + index * 20
      const [tag, attrs] = marker(s.shape, x + 5, y)
      out.push(`<${tag} ${attrs} class="pt s${s.slot}"/>`)
      out.push(`<text class="ink" x="${x + 16}" y="${y}" font-size="12" dominant-baseline="middle">${escapeXml(arm)}</text>`)
    })
  }
  out.push('</svg>')
  return out.join('\n') + '\n'
}
