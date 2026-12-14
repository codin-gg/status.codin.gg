import assert from 'node:assert/strict'
import test from 'node:test'
import { renderDashboardHtml } from '../src/render.js'

const sampleManifests = [
  {
    host: 'codin.gg',
    name: 'codin.gg',
    description: 'Senior engineering collective',
    url: 'https://codin.gg',
    issues: 'https://github.com/codin-gg/codin.gg/issues',
    tags: ['codin.gg', 'core'],
    checks: [{ id: 'https', type: 'https', url: 'https://codin.gg' }]
  },
  {
    host: 'api.partner.org',
    name: 'api.partner.org',
    description: 'Community GraphQL endpoint',
    url: 'https://api.partner.org',
    issues: null,
    tags: ['community', 'api'],
    checks: [{ id: 'https', type: 'https', url: 'https://api.partner.org' }]
  }
]

test('renderDashboardHtml renders operational banner, 90-day SVG bars, sparklines, and PR builder', () => {
  const telemetry = {
    updatedAt: '2026-12-13T00:00:00.000Z',
    hosts: {
      'codin.gg': {
        status: 'up',
        latencyMs: 34,
        uptimePct: 99.98,
        tlsDaysRemaining: 71,
        days: [['2026-12-13', 96, 96, 32, 54]],
        ticks: [[1797119100, 1, 30], [1797120000, 1, 34]],
        incidents: []
      },
      'api.partner.org': {
        status: 'up',
        latencyMs: 58,
        uptimePct: 100,
        tlsDaysRemaining: 45,
        days: [['2026-12-13', 10, 10, 55, 62]],
        ticks: [[1797119100, 1, 55], [1797120000, 1, 58]],
        incidents: []
      }
    }
  }

  const html = renderDashboardHtml(sampleManifests, telemetry)
  assert.match(html, /ALL SYSTEMS OPERATIONAL/)
  assert.match(html, /id="codin\.gg"/)
  assert.match(html, /id="api\.partner\.org"/)
  assert.match(html, /TLS 71D/)
  assert.match(html, /2026-12-13 · 100% uptime \(96\/96\) · p50 32ms · p95 54ms/)
  assert.match(html, /YOUR MONITOR IS A PULL REQUEST/)
  assert.match(html, /01 \/\/ HOSTNAME/)
  assert.match(html, /02 \/\/ URL &amp; DESCRIPTION/)
  assert.match(html, /03 \/\/ ISSUE TRACKER &amp; TAGS/)
  assert.match(html, /Content-Security-Policy/)
  assert.match(html, /rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"/)
  assert.match(html, /rel="alternate icon" type="image\/png" sizes="32x32" href="\/favicon-32x32\.png"/)
  assert.match(html, /property="og:title"/)
  assert.equal(html.includes('style="'), false)
  assert.match(html, /github\.com\/codin-gg\/status\.codin\.gg\/new\/main\?filename=targets%2Fapi\.example\.com\.json/)
  assert.ok(html.includes('[![status](https://status.codin.gg/badge/codin.gg.svg)](https://status.codin.gg/#codin.gg)'))
  assert.ok(html.includes('[![uptime](https://status.codin.gg/badge/codin.gg-spark.svg)](https://status.codin.gg/#codin.gg)'))

  const rectCount = (html.match(/<rect /g) || []).length
  assert.equal(rectCount, 180)
})
