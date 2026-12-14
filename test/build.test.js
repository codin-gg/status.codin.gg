import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildSite } from '../src/build.js'

test('buildSite compiles CNAME, dashboard HTML/CSS/JS, 28px SVG badges, Atom feeds, and JSON APIs', async t => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), 'status-build-'))
  t.after(() => rm(outDir, { recursive: true, force: true }))

  const telemetry = {
    version: 1,
    updatedAt: '2026-12-13T03:00:00.000Z',
    hosts: {
      'codin.gg': {
        status: 'up',
        latencyMs: 28,
        uptimePct: 100,
        tlsDaysRemaining: 68,
        tlsIssuer: "Let's Encrypt",
        linkStatusFound: false,
        checks: [{ id: 'https', type: 'https', ok: true, status: 200, latencyMs: 28 }],
        days: [['2026-12-13', 12, 12, 27, 34]],
        ticks: [[1797130000, 1, 27], [1797130800, 1, 28]],
        incidents: []
      },
      'finance.codin.gg': { status: 'up', latencyMs: 35, uptimePct: 99.9, days: [], ticks: [], incidents: [] },
      'stun.codin.gg': { status: 'up', latencyMs: 19, uptimePct: 100, days: [], ticks: [], incidents: [] },
      'turn.codin.gg': { status: 'up', latencyMs: 22, uptimePct: 100, days: [], ticks: [], incidents: [] }
    }
  }

  const summary = await buildSite({ outDir, telemetry })
  assert.equal(summary.totalHosts, 4)
  assert.equal(summary.counts.up, 4)

  const cname = await readFile(path.join(outDir, 'CNAME'), 'utf8')
  assert.equal(cname, 'status.codin.gg\n')

  const nojekyll = await readFile(path.join(outDir, '.nojekyll'), 'utf8')
  assert.equal(nojekyll, '')

  const faviconSvg = await readFile(path.join(outDir, 'favicon.svg'), 'utf8')
  assert.match(faviconSvg, /<svg/)

  const faviconPng = await readFile(path.join(outDir, 'favicon-32x32.png'))
  assert.ok(faviconPng.byteLength > 0)

  const html = await readFile(path.join(outDir, 'index.html'), 'utf8')
  assert.match(html, /ALL SYSTEMS OPERATIONAL/)
  assert.match(html, /Content-Security-Policy/)
  assert.match(html, /\/favicon\.svg/)
  assert.match(html, /stun\.codin\.gg/)
  assert.match(html, /turn\.codin\.gg/)

  const css = await readFile(path.join(outDir, 'style.css'), 'utf8')
  assert.match(css, /--bg: #fafafa/)
  assert.match(css, /prefers-color-scheme: dark/)
  assert.match(css, /--bg: #09090b/)

  const appJs = await readFile(path.join(outDir, 'app.js'), 'utf8')
  assert.match(appJs, /initPrBuilder/)

  for (const host of ['codin.gg', 'finance.codin.gg', 'stun.codin.gg', 'turn.codin.gg']) {
    const badge = await readFile(path.join(outDir, 'badge', `${host}.svg`), 'utf8')
    const spark = await readFile(path.join(outDir, 'badge', `${host}-spark.svg`), 'utf8')
    const feed = await readFile(path.join(outDir, 'feed', `${host}.xml`), 'utf8')
    const hostJson = JSON.parse(await readFile(path.join(outDir, 'api', `${host}.json`), 'utf8'))

    assert.match(badge, /height="28"/)
    assert.match(spark, /height="28"/)
    assert.match(feed, /http:\/\/www\.w3\.org\/2005\/Atom/)
    assert.equal(hostJson.host, host)
  }

  const globalFeed = await readFile(path.join(outDir, 'feed', 'all.xml'), 'utf8')
  assert.match(globalFeed, /Global Incident Feed/)

  const apiIndex = JSON.parse(await readFile(path.join(outDir, 'api', 'index.json'), 'utf8'))
  assert.equal(apiIndex.totalHosts, 4)

  const apiTelemetry = JSON.parse(await readFile(path.join(outDir, 'api', 'telemetry.json'), 'utf8'))
  assert.equal(apiTelemetry.updatedAt, '2026-12-13T03:00:00.000Z')
})
