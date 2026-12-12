const STATUS_COLORS = {
  up: '#44CC11',
  degraded: '#DFB317',
  down: '#E05D44',
  unknown: '#9F9F9F'
}

const FONT_STACK = 'Verdana,Geneva,DejaVu Sans,sans-serif'

export function escapeXml (value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function measureBadgeText (text, bold = false) {
  const upper = String(text).toUpperCase()
  let width = 0
  for (const ch of upper) {
    let glyph = 6.8
    if ('I1.:!|/'.includes(ch)) glyph = 3.8
    else if (' ·-'.includes(ch)) glyph = 4.4
    else if ('MW%@#'.includes(ch)) glyph = 9.4
    width += glyph + (bold ? 0.45 : 0) + 1.2
  }
  return Math.max(0, Math.round(width - 1.2))
}

function formatUptime (pct) {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return null
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/\.?0+$/, '')}%`
}

function resolveStatusColor (status) {
  return STATUS_COLORS[status] || STATUS_COLORS.unknown
}

export function renderStatusBadge (host, hostState = null, options = {}) {
  const status = hostState?.status || 'unknown'
  const label = String(options.label || 'STATUS').toUpperCase()
  const pctText = formatUptime(hostState?.uptimePct)

  let value = status.toUpperCase()
  if (status === 'up' && pctText) value = `UP · ${pctText}`
  else if (status === 'degraded' && pctText) value = `DEGRADED · ${pctText}`

  const leftTextWidth = measureBadgeText(label, false)
  const rightTextWidth = measureBadgeText(value, true)
  const leftWidth = leftTextWidth + 18
  const rightWidth = rightTextWidth + 18
  const totalWidth = leftWidth + rightWidth
  const rightColor = resolveStatusColor(status)
  const title = `${host}: ${value}`

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="28" role="img" aria-label="${escapeXml(title)}" shape-rendering="crispEdges">`,
    `  <title>${escapeXml(title)}</title>`,
    '  <g>',
    `    <rect width="${leftWidth}" height="28" fill="#555555"/>`,
    `    <rect x="${leftWidth}" width="${rightWidth}" height="28" fill="${rightColor}"/>`,
    '  </g>',
    `  <g fill="#ffffff" text-anchor="middle" font-family="${FONT_STACK}" font-size="10">`,
    `    <text x="${(leftWidth / 2).toFixed(1)}" y="17.5" letter-spacing="1.2">${escapeXml(label)}</text>`,
    `    <text x="${(leftWidth + rightWidth / 2).toFixed(1)}" y="17.5" font-weight="bold" letter-spacing="1.2">${escapeXml(value)}</text>`,
    '  </g>',
    '</svg>\n'
  ].join('\n')
}

function buildSparkPoints (ticks, startX, width) {
  const recent = (Array.isArray(ticks) ? ticks : []).slice(-28)
  const numeric = recent.map(t => (typeof t?.[2] === 'number' && t[2] >= 0 ? t[2] : null))
  const valid = numeric.filter(v => v !== null)
  if (recent.length === 0 || valid.length === 0) {
    return `${startX.toFixed(1)},14.0 ${(startX + width).toFixed(1)},14.0`
  }
  if (recent.length === 1) {
    return `${startX.toFixed(1)},14.0 ${(startX + width).toFixed(1)},14.0`
  }
  const min = Math.min(...valid)
  const max = Math.max(...valid)
  const span = Math.max(1, max - min)
  return recent.map((t, idx) => {
    const x = startX + (idx / (recent.length - 1)) * width
    const val = typeof t[2] === 'number' ? t[2] : max
    const norm = max === min ? 0.5 : (val - min) / span
    const y = Math.min(23, Math.max(5, 22 - norm * 16))
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
}

export function renderSparkBadge (host, hostState = null, options = {}) {
  const status = hostState?.status || 'unknown'
  const label = String(options.label || 'UPTIME').toUpperCase()
  const latency = typeof hostState?.latencyMs === 'number'
    ? `${Math.max(0, Math.round(hostState.latencyMs))}MS`
    : (status === 'down' ? 'DOWN' : 'N/A')

  const leftWidth = measureBadgeText(label, false) + 18
  const sparkWidth = 52
  const latencyWidth = measureBadgeText(latency, true)
  const rightWidth = 9 + sparkWidth + 8 + latencyWidth + 9
  const totalWidth = leftWidth + rightWidth
  const rightColor = resolveStatusColor(status)

  const sparkX = leftWidth + 9
  const points = buildSparkPoints(hostState?.ticks, sparkX, sparkWidth)
  const textX = sparkX + sparkWidth + 8 + latencyWidth / 2
  const title = `${host} latency: ${latency}`

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="28" role="img" aria-label="${escapeXml(title)}" shape-rendering="crispEdges">`,
    `  <title>${escapeXml(title)}</title>`,
    '  <g>',
    `    <rect width="${leftWidth}" height="28" fill="#555555"/>`,
    `    <rect x="${leftWidth}" width="${rightWidth}" height="28" fill="${rightColor}"/>`,
    '  </g>',
    `  <line x1="${sparkX}" y1="23" x2="${sparkX + sparkWidth}" y2="23" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>`,
    `  <polyline fill="none" stroke="rgba(255,255,255,0.92)" stroke-width="1.5" points="${points}"/>`,
    `  <g fill="#ffffff" text-anchor="middle" font-family="${FONT_STACK}" font-size="10">`,
    `    <text x="${(leftWidth / 2).toFixed(1)}" y="17.5" letter-spacing="1.2">${escapeXml(label)}</text>`,
    `    <text x="${textX.toFixed(1)}" y="17.5" font-weight="bold" letter-spacing="1.2">${escapeXml(latency)}</text>`,
    '  </g>',
    '</svg>\n'
  ].join('\n')
}
