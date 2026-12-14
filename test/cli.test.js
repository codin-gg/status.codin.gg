import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { generatePrReport, runCli } from '../src/cli.js'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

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

test('generatePrReport renders Markdown diagnostic table, TLS info, and <link rel="status"> detection', async () => {
  const manifestFile = '/virtual/targets/demo.codin.gg.json'
  const badFile = '/virtual/targets/localhost.json'
  const fs = createMemoryFs({
    [manifestFile]: JSON.stringify({
      name: 'demo.codin.gg',
      description: 'Demo endpoint',
      url: 'https://demo.codin.gg',
      issues: 'https://github.com/codin-gg/demo/issues',
      tags: ['codin.gg', 'demo']
    }),
    [badFile]: JSON.stringify({ name: 'bad', description: 'bad', url: 'http://localhost' })
  })

  const okReport = await generatePrReport([manifestFile], {
    fs,
    lookup: publicLookup,
    fetch: async () => new Response('<html><head><link rel="status" href="https://status.codin.gg"></head><body>ok</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' }
    }),
    inspectTls: async () => ({ tlsDaysRemaining: 81, tlsIssuer: "Let's Encrypt", error: null })
  })

  assert.equal(okReport.ok, true)
  assert.match(okReport.markdown, /<!-- status-codin-gg-pr-report -->/)
  assert.match(okReport.markdown, /Yes \(`https:\/\/status\.codin\.gg`\)/)
  assert.match(okReport.markdown, /81d \(Let's Encrypt\)/)
  assert.match(okReport.markdown, /\*\*PASS\*\*/)

  const badReport = await generatePrReport([badFile], { fs, lookup: publicLookup })
  assert.equal(badReport.ok, false)
  assert.match(badReport.markdown, /Schema \/ SSRF Validation Failed/)
})

test('runCli executes validate, pr-report with PR_REPORT_PATH, sync, and build end-to-end in memory', async () => {
  const targetsDir = '/virtual/targets'
  const publicDir = '/virtual/public'
  const outDir = '/virtual/dist'
  const telemetryPath = '/virtual/data/telemetry.json'
  const reportPath = '/virtual/report.md'
  const manifestPath = path.join(targetsDir, 'app.codin.gg.json')

  const fs = createMemoryFs({
    [manifestPath]: JSON.stringify({
      name: 'app.codin.gg',
      description: 'App service',
      url: 'https://app.codin.gg',
      tags: ['codin.gg']
    }),
    '/virtual/public/CNAME': 'status.codin.gg\n',
    '/virtual/public/style.css': 'body {}',
    '/virtual/public/app.js': ''
  })

  const logs = []
  const mockOpts = {
    fs,
    targetsDir,
    publicDir,
    telemetryPath,
    outDir,
    reportPath,
    liveUrl: null,
    lookup: publicLookup,
    fetch: async () => new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } }),
    inspectTls: async () => ({ tlsDaysRemaining: 60, tlsIssuer: 'Test CA', error: null }),
    log: msg => logs.push(msg),
    error: msg => logs.push(msg)
  }

  assert.equal(await runCli(['validate'], mockOpts), 0)
  assert.equal(await runCli(['pr-report', manifestPath], mockOpts), 0)
  const writtenReport = await fs.readFile(reportPath, 'utf8')
  assert.match(writtenReport, /app\.codin\.gg/)

  assert.equal(await runCli(['sync'], mockOpts), 0)
  const savedTelemetry = JSON.parse(await fs.readFile(telemetryPath, 'utf8'))
  assert.equal(savedTelemetry.hosts['app.codin.gg'].status, 'up')

  assert.equal(await runCli(['build'], mockOpts), 0)
  const indexHtml = await fs.readFile(path.join(outDir, 'index.html'), 'utf8')
  assert.match(indexHtml, /app\.codin\.gg/)
})
