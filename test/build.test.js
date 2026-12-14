import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { buildSite } from '../src/build.js'

function createMemoryFs (initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [path.resolve(k), v]))
  return {
    async mkdir () {},
    async readdir (dir) {
      const prefix = `${path.resolve(dir)}${path.sep}`
      const names = new Set()
      for (const key of store.keys()) {
        if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split(path.sep)[0])
      }
      return [...names]
    },
    async readFile (filePath, encoding) {
      const key = path.resolve(filePath)
      if (!store.has(key)) throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' })
      const val = store.get(key)
      if (encoding === 'utf8') return typeof val === 'string' ? val : Buffer.from(val).toString('utf8')
      return typeof val === 'string' ? Buffer.from(val, 'utf8') : Buffer.from(val)
    },
    async writeFile (filePath, content) {
      store.set(path.resolve(filePath), content)
    },
    async copyFile (src, dest) {
      const key = path.resolve(src)
      if (!store.has(key)) throw Object.assign(new Error(`ENOENT: ${src}`), { code: 'ENOENT' })
      store.set(path.resolve(dest), store.get(key))
    }
  }
}

test('buildSite compiles CNAME, dashboard HTML/CSS/JS, 28px SVG badges, Atom feeds, and JSON APIs in memory', async () => {
  const targetsDir = '/virtual/targets'
  const publicDir = '/virtual/public'
  const outDir = '/virtual/dist'
  const hosts = ['alpha.example.com', 'beta.example.com']

  const fs = createMemoryFs({
    '/virtual/targets/alpha.example.com.json': JSON.stringify({
      name: 'alpha.example.com',
      description: 'Primary HTTPS endpoint',
      url: 'https://alpha.example.com',
      issues: 'https://github.com/example/alpha/issues',
      tags: ['core', 'web']
    }),
    '/virtual/targets/beta.example.com.json': JSON.stringify({
      name: 'beta.example.com',
      description: 'Public STUN endpoint',
      url: 'https://beta.example.com',
      tags: ['webrtc', 'stun'],
      checks: [{ id: 'stun-udp', type: 'stun', host: 'beta.example.com', port: 3478 }]
    }),
    '/virtual/public/CNAME': 'status.codin.gg\n',
    '/virtual/public/style.css': ':root { --bg: #fafafa; } @media (prefers-color-scheme: dark) { :root { --bg: #09090b; } }',
    '/virtual/public/app.js': 'function initPrBuilder () {} initPrBuilder()',
    '/virtual/public/favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"></svg>',
    '/virtual/public/favicon-32x32.png': Buffer.from([0x89, 0x50, 0x4e, 0x47])
  })

  const telemetry = {
    version: 1,
    updatedAt: '2026-12-13T03:00:00.000Z',
    hosts: {
      'alpha.example.com': {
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
      'beta.example.com': {
        status: 'up',
        latencyMs: 19,
        uptimePct: 100,
        days: [],
        ticks: [],
        incidents: []
      }
    }
  }

  const summary = await buildSite({ targetsDir, publicDir, outDir, telemetry, fs })
  assert.equal(summary.totalHosts, 2)
  assert.equal(summary.counts.up, 2)

  const cname = await fs.readFile(path.join(outDir, 'CNAME'), 'utf8')
  assert.equal(cname, 'status.codin.gg\n')

  const nojekyll = await fs.readFile(path.join(outDir, '.nojekyll'), 'utf8')
  assert.equal(nojekyll, '')

  const faviconSvg = await fs.readFile(path.join(outDir, 'favicon.svg'), 'utf8')
  assert.match(faviconSvg, /<svg/)

  const faviconPng = await fs.readFile(path.join(outDir, 'favicon-32x32.png'))
  assert.ok(faviconPng.byteLength > 0)

  const html = await fs.readFile(path.join(outDir, 'index.html'), 'utf8')
  assert.match(html, /ALL SYSTEMS OPERATIONAL/)
  assert.match(html, /Content-Security-Policy/)
  assert.match(html, /\/favicon\.svg/)
  assert.match(html, /alpha\.example\.com/)
  assert.match(html, /beta\.example\.com/)

  const css = await fs.readFile(path.join(outDir, 'style.css'), 'utf8')
  assert.match(css, /--bg: #fafafa/)
  assert.match(css, /prefers-color-scheme: dark/)
  assert.match(css, /--bg: #09090b/)

  const appJs = await fs.readFile(path.join(outDir, 'app.js'), 'utf8')
  assert.match(appJs, /initPrBuilder/)

  for (const host of hosts) {
    const badge = await fs.readFile(path.join(outDir, 'badge', `${host}.svg`), 'utf8')
    const spark = await fs.readFile(path.join(outDir, 'badge', `${host}-spark.svg`), 'utf8')
    const feed = await fs.readFile(path.join(outDir, 'feed', `${host}.xml`), 'utf8')
    const hostJson = JSON.parse(await fs.readFile(path.join(outDir, 'api', `${host}.json`), 'utf8'))

    assert.match(badge, /height="28"/)
    assert.match(spark, /height="28"/)
    assert.match(feed, /http:\/\/www\.w3\.org\/2005\/Atom/)
    assert.equal(hostJson.host, host)
  }

  const globalFeed = await fs.readFile(path.join(outDir, 'feed', 'all.xml'), 'utf8')
  assert.match(globalFeed, /Global Incident Feed/)

  const apiIndex = JSON.parse(await fs.readFile(path.join(outDir, 'api', 'index.json'), 'utf8'))
  assert.equal(apiIndex.totalHosts, 2)

  const apiTelemetry = JSON.parse(await fs.readFile(path.join(outDir, 'api', 'telemetry.json'), 'utf8'))
  assert.equal(apiTelemetry.updatedAt, '2026-12-13T03:00:00.000Z')
})
