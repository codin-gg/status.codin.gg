import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { generatePrReport, runCli } from '../src/cli.js'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

test('generatePrReport renders Markdown diagnostic table, TLS info, and <link rel="status"> detection', async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'status-cli-'))
  t.after(() => rm(tmpDir, { recursive: true, force: true }))

  const manifestFile = path.join(tmpDir, 'demo.codin.gg.json')
  await writeFile(manifestFile, JSON.stringify({
    name: 'demo.codin.gg',
    description: 'Demo endpoint',
    url: 'https://demo.codin.gg',
    issues: 'https://github.com/codin-gg/demo/issues',
    tags: ['codin.gg', 'demo']
  }), 'utf8')

  const okReport = await generatePrReport([manifestFile], {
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

  const badFile = path.join(tmpDir, 'localhost.json')
  await writeFile(badFile, JSON.stringify({ name: 'bad', description: 'bad', url: 'http://localhost' }), 'utf8')
  const badReport = await generatePrReport([badFile], { lookup: publicLookup })
  assert.equal(badReport.ok, false)
  assert.match(badReport.markdown, /Schema \/ SSRF Validation Failed/)
})

test('runCli executes validate, pr-report with PR_REPORT_PATH, sync, and build end-to-end', async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'status-cli-e2e-'))
  t.after(() => rm(tmpDir, { recursive: true, force: true }))

  const targetsDir = path.join(tmpDir, 'targets')
  const outDir = path.join(tmpDir, 'dist')
  const telemetryPath = path.join(tmpDir, 'data', 'telemetry.json')
  const reportPath = path.join(tmpDir, 'report.md')
  await writeFile(path.join(tmpDir, 'dummy'), '')

  const { mkdir } = await import('node:fs/promises')
  await mkdir(targetsDir, { recursive: true })
  const manifestPath = path.join(targetsDir, 'app.codin.gg.json')
  await writeFile(manifestPath, JSON.stringify({
    name: 'app.codin.gg',
    description: 'App service',
    url: 'https://app.codin.gg',
    tags: ['codin.gg']
  }), 'utf8')

  const logs = []
  const mockOpts = {
    targetsDir,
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
  const writtenReport = await readFile(reportPath, 'utf8')
  assert.match(writtenReport, /app\.codin\.gg/)

  assert.equal(await runCli(['sync'], mockOpts), 0)
  const savedTelemetry = JSON.parse(await readFile(telemetryPath, 'utf8'))
  assert.equal(savedTelemetry.hosts['app.codin.gg'].status, 'up')

  assert.equal(await runCli(['build'], mockOpts), 0)
  const indexHtml = await readFile(path.join(outDir, 'index.html'), 'utf8')
  assert.match(indexHtml, /app\.codin\.gg/)
})
