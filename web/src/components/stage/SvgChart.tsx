import { withItemKeys } from '@/lib/item-keys'
import type { ChartSeries, ChartType } from '@/types/deck'

interface SvgChartProps {
  chartType: ChartType
  title?: string
  labels: string[]
  series: ChartSeries[]
  unit?: string
  showValues?: boolean
}

const PALETTE = ['var(--accent)', 'var(--accent-bright)', 'var(--accent-deep)', '#64748b', '#94a3b8']

export function SvgChart({
  chartType,
  title,
  labels,
  series,
  unit = '',
  showValues = true,
}: SvgChartProps) {
  const safeLabels = labels.length ? labels : ['A', 'B', 'C']
  const safeSeries = series.length
    ? series.map((s, idx) => ({
        name: s.name || `系列 ${idx + 1}`,
        data: safeLabels.map((_, i) => Number(s.data[i] ?? 0)),
        color: PALETTE[idx % PALETTE.length],
      }))
    : [{ name: '数值', data: safeLabels.map(() => 0), color: PALETTE[0] }]

  const allVals = safeSeries.flatMap((s) => s.data)
  const maxVal = Math.max(1e-6, ...allVals.map((v) => Math.max(0, v)))
  const W = 540
  const H = 250

  const renderBar = () => {
    const padL = 44
    const padR = 18
    const padT = 26
    const padB = 38
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    const n = safeLabels.length
    const m = safeSeries.length
    const groupW = plotW / Math.max(1, n)
    const barW = Math.max(10, Math.min(44, (groupW * 0.66) / Math.max(1, m)))

    return (
      <>
        {[0, 1, 2, 3, 4].map((g) => {
          const gy = padT + plotH * (1 - g / 4)
          const gv = (maxVal * g) / 4
          return (
            <g key={g}>
              <line x1={padL} y1={gy} x2={W - padR} y2={gy} stroke="var(--line-subtle)" strokeWidth={1} />
              <text x={padL - 8} y={gy + 4} textAnchor="end" fill="var(--text-helper)" fontSize={11}>
                {Number(gv.toFixed(1))}
              </text>
            </g>
          )
        })}
        {withItemKeys(safeLabels, label => label).map(({value: lbl, key}, iL) => {
          const gx = padL + iL * groupW + (groupW - barW * m) / 2
          return (
            <g key={key}>
              {safeSeries.map((sItem, jS) => {
                const val = Math.max(0, sItem.data[iL] ?? 0)
                const bh = (val / maxVal) * plotH
                const bx = gx + jS * barW
                const by = padT + plotH - bh
                return (
                  <g key={sItem.name}>
                    <rect
                      x={bx}
                      y={by}
                      width={Math.max(4, barW - 4)}
                      height={Math.max(1, bh)}
                      rx={4}
                      fill={sItem.color}
                    />
                    {showValues && (
                      <text
                        x={bx + (barW - 4) / 2}
                        y={by - 6}
                        textAnchor="middle"
                        fill="var(--text-primary)"
                        fontSize={11}
                        fontWeight={600}
                      >
                        {val}
                        {unit}
                      </text>
                    )}
                  </g>
                )
              })}
              <text
                x={padL + (iL + 0.5) * groupW}
                y={H - 12}
                textAnchor="middle"
                fill="var(--text-secondary)"
                fontSize={12}
              >
                {lbl}
              </text>
            </g>
          )
        })}
      </>
    )
  }

  const renderHorizontalBar = () => {
    const padL = 104
    const padR = 64
    const padT = 16
    const padB = 16
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    const n = safeLabels.length
    const rowH = plotH / Math.max(1, n)
    const barH = Math.max(14, Math.min(28, rowH * 0.56))
    const vals = safeSeries[0].data

    return (
      <>
        {withItemKeys(safeLabels, label => label).map(({value: lbl, key}, iL) => {
          const val = Math.max(0, vals[iL] ?? 0)
          const bw = (val / maxVal) * plotW
          const by = padT + iL * rowH + (rowH - barH) / 2
          return (
            <g key={key}>
              <text
                x={padL - 10}
                y={by + barH / 2 + 4}
                textAnchor="end"
                fill="var(--text-secondary)"
                fontSize={12}
                fontWeight={600}
              >
                {lbl}
              </text>
              <rect
                x={padL}
                y={by}
                width={plotW}
                height={barH}
                rx={4}
                fill="var(--line-subtle)"
                opacity={0.5}
              />
              <rect x={padL} y={by} width={Math.max(2, bw)} height={barH} rx={4} fill={safeSeries[0].color} />
              {showValues && (
                <text
                  x={padL + bw + 8}
                  y={by + barH / 2 + 4}
                  fill="var(--text-primary)"
                  fontSize={12}
                  fontWeight={700}
                >
                  {val}
                  {unit}
                </text>
              )}
            </g>
          )
        })}
      </>
    )
  }

  const renderLine = () => {
    const padL = 44
    const padR = 24
    const padT = 26
    const padB = 38
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    const n = safeLabels.length
    const stepX = plotW / Math.max(1, n - 1)

    return (
      <>
        {[0, 1, 2, 3, 4].map((g) => {
          const gy = padT + plotH * (1 - g / 4)
          const gv = (maxVal * g) / 4
          return (
            <g key={g}>
              <line x1={padL} y1={gy} x2={W - padR} y2={gy} stroke="var(--line-subtle)" strokeWidth={1} />
              <text x={padL - 8} y={gy + 4} textAnchor="end" fill="var(--text-helper)" fontSize={11}>
                {Number(gv.toFixed(1))}
              </text>
            </g>
          )
        })}
        {safeSeries.map((sItem) => {
          const pts = safeLabels.map((_, iL) => {
            const val = Math.max(0, sItem.data[iL] ?? 0)
            const px = padL + (n > 1 ? iL * stepX : plotW / 2)
            const py = padT + plotH - (val / maxVal) * plotH
            return { px, py, val }
          })
          const poly = pts.map((p) => `${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(' ')
          return (
            <g key={sItem.name}>
              <polyline
                fill="none"
                stroke={sItem.color}
                strokeWidth={3}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={poly}
              />
              {pts.map(p => (
                <g key={p.px}>
                  <circle cx={p.px} cy={p.py} r={4.5} fill="var(--paper)" stroke={sItem.color} strokeWidth={2.5} />
                  {showValues && (
                    <text
                      x={p.px}
                      y={p.py - 10}
                      textAnchor="middle"
                      fill="var(--text-primary)"
                      fontSize={11}
                      fontWeight={600}
                    >
                      {p.val}
                      {unit}
                    </text>
                  )}
                </g>
              ))}
            </g>
          )
        })}
        {withItemKeys(safeLabels, label => label).map(({value: lbl, key}, iL) => {
          const px = padL + (n > 1 ? iL * stepX : plotW / 2)
          return (
            <text
              key={key}
              x={px}
              y={H - 12}
              textAnchor="middle"
              fill="var(--text-secondary)"
              fontSize={12}
            >
              {lbl}
            </text>
          )
        })}
      </>
    )
  }

  const renderDonut = () => {
    const vals = safeSeries[0].data.map((v) => Math.max(0, v))
    const totalV = vals.reduce((a, b) => a + b, 0) || 1
    const cx = 136
    const cy = 124
    const r = 78
    const circ = 2 * Math.PI * r
    let acc = 0

    return (
      <>
        {withItemKeys(safeLabels, label => label).map(({value: lbl, key}, iL) => {
          const val = vals[iL] ?? 0
          const frac = val / totalV
          const dash = frac * circ
          const offset = -acc
          acc += dash
          const col = PALETTE[iL % PALETTE.length]
          const ly = 54 + iL * 36
          const pct = Math.round(frac * 100)
          return (
            <g key={key}>
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={col}
                strokeWidth={26}
                strokeDasharray={`${dash.toFixed(2)} ${circ.toFixed(2)}`}
                strokeDashoffset={offset.toFixed(2)}
                transform={`rotate(-90 ${cx} ${cy})`}
              />
              <rect x={262} y={ly - 10} width={12} height={12} rx={3} fill={col} />
              <text x={282} y={ly} fill="var(--text-primary)" fontSize={13} fontWeight={600}>
                {lbl}
              </text>
              {showValues && (
                <text
                  x={520}
                  y={ly}
                  textAnchor="end"
                  fill="var(--text-secondary)"
                  fontSize={12.5}
                  fontFamily="ui-monospace, monospace"
                >
                  {val}
                  {unit} ({pct}%)
                </text>
              )}
            </g>
          )
        })}
        <text x={cx} y={cy - 2} textAnchor="middle" fill="var(--text-primary)" fontSize={22} fontWeight={700}>
          {Number(totalV.toFixed(1))}
          {unit}
        </text>
        <text x={cx} y={cy + 18} textAnchor="middle" fill="var(--text-helper)" fontSize={11}>
          总计
        </text>
      </>
    )
  }

  return (
    <div className="flex flex-col gap-2 w-full h-full min-h-0">
      {safeSeries.length > 1 && (chartType === 'bar' || chartType === 'line') && (
        <div className="flex flex-wrap gap-3 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
          {safeSeries.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-xs" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto max-h-[290px] block overflow-visible"
        role="img"
        aria-label={title || '数据矢量图表'}
      >
        {chartType === 'bar' && renderBar()}
        {chartType === 'horizontal-bar' && renderHorizontalBar()}
        {chartType === 'line' && renderLine()}
        {chartType === 'donut' && renderDonut()}
      </svg>
    </div>
  )
}
