import assert from 'node:assert/strict'
import test from 'node:test'
import { escapeXml, renderSparkBadge, renderStatusBadge } from '../src/badges.js'

test('escapeXml escapes all 5 XML special entities', () => {
  assert.equal(escapeXml('a & b < c > "d" \'e\''), 'a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;')
})

test('renderStatusBadge produces crisp 28px for-the-badge SVGs across states', () => {
  const upSvg = renderStatusBadge('codin.gg', { status: 'up', uptimePct: 99.98 })
  assert.match(upSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="28"/)
  assert.match(upSvg, /shape-rendering="crispEdges"/)
  assert.equal(upSvg.includes('rx='), false)
  assert.match(upSvg, /fill="#555555"/)
  assert.match(upSvg, /fill="#44CC11"/)
  assert.match(upSvg, />STATUS</)
  assert.match(upSvg, />UP · 99\.98%</)

  const degSvg = renderStatusBadge('codin.gg', { status: 'degraded', uptimePct: 98.5 })
  assert.match(degSvg, /fill="#DFB317"/)
  assert.match(degSvg, />DEGRADED · 98\.5%</)

  const downSvg = renderStatusBadge('codin.gg', { status: 'down', uptimePct: 91 })
  assert.match(downSvg, /fill="#E05D44"/)
  assert.match(downSvg, />DOWN</)

  const unknownSvg = renderStatusBadge('codin.gg', null, { label: 'A & B <HOST>' })
  assert.match(unknownSvg, /fill="#9F9F9F"/)
  assert.match(unknownSvg, /A &amp; B &lt;HOST&gt;/)
})

test('renderSparkBadge produces 28px SVG with y=5..23 bounded polyline and latency', () => {
  const ticks = [
    [1000, 1, 18],
    [1900, 1, 45],
    [2800, 1, 31],
    [3700, 1, 42]
  ]
  const svg = renderSparkBadge('finance.codin.gg', {
    status: 'up',
    latencyMs: 42,
    ticks
  })
  assert.match(svg, /height="28"/)
  assert.match(svg, /shape-rendering="crispEdges"/)
  assert.match(svg, />UPTIME</)
  assert.match(svg, />42MS</)

  const pointsMatch = svg.match(/<polyline[^>]*points="([^"]+)"/)
  assert.ok(pointsMatch)
  const pairs = pointsMatch[1].trim().split(/\s+/).map(p => p.split(',').map(Number))
  assert.equal(pairs.length, 4)
  for (const [, y] of pairs) {
    assert.ok(y >= 5 && y <= 23, `Expected sparkline y=${y} within 5..23`)
  }
})
