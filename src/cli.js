#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSite } from './build.js'
import { DEFAULT_BASE_URL } from './feeds.js'
import { hasStatusBacklink, probeManifest, runPool } from './probes.js'
import { DEFAULT_LIVE_TELEMETRY_URL, loadPreviousTelemetry, saveTelemetry, updateTelemetry } from './telemetry.js'
import { loadTargets, validateManifest } from './validate.js'

const ROOT_DIR = path.resolve(import.meta.dirname, '..')
const USER_AGENT = 'status.codin.gg/1.0 (+https://status.codin.gg)'
const defaultFs = { readFile, writeFile }

async function detectUrlBacklink (url, checks, fetchFn = globalThis.fetch) {
  if (checks.some(c => c.linkStatusFound)) return true
  if (typeof fetchFn !== 'function') return false
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
      headers: {
        'user-agent': USER_AGENT,
        'cache-control': 'no-cache, no-store, max-age=0',
        pragma: 'no-cache'
      }
    })
    if (!res.ok) return false
    const html = (await res.text()).slice(0, 262144)
    return hasStatusBacklink(html)
  } catch {
    return false
  }
}

export async function runValidate (files = [], options = {}) {
  const fsImpl = options.fs ?? defaultFs
  const targetsDir = options.targetsDir || options.registryDir || path.join(ROOT_DIR, 'targets')
  if (files.length === 0) {
    return loadTargets(targetsDir, options)
  }
  const manifests = []
  for (const file of files) {
    const abs = path.resolve(file)
    const raw = JSON.parse(await fsImpl.readFile(abs, 'utf8'))
    manifests.push(await validateManifest(raw, abs, options))
  }
  return manifests
}

export async function generatePrReport (files = [], options = {}) {
  const fsImpl = options.fs ?? defaultFs
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL
  const targetFiles = files.filter(f => f.endsWith('.json'))
  const lines = [
    '<!-- status-codin-gg-pr-report -->',
    '## status.codin.gg — Automated PR Diagnostic Report',
    ''
  ]

  if (targetFiles.length === 0) {
    lines.push('No `targets/*.json` manifests modified in this Pull Request.')
    return { ok: true, markdown: `${lines.join('\n')}\n` }
  }

  let overallOk = true
  for (const file of targetFiles) {
    const abs = path.resolve(file)
    const baseName = path.basename(abs)
    let manifest
    try {
      const raw = JSON.parse(await fsImpl.readFile(abs, 'utf8'))
      manifest = await validateManifest(raw, baseName, options)
    } catch (err) {
      overallOk = false
      lines.push(`### ❌ \`${baseName}\` — Schema / SSRF Validation Failed`, '', `> ${err.message}`, '')
      continue
    }

    const checks = await probeManifest(manifest, options)
    const anyProbeOk = checks.some(c => c.ok || c.degraded)
    if (!anyProbeOk) overallOk = false
    const backlink = await detectUrlBacklink(manifest.url, checks, options.fetch)

    lines.push(
      `### ${anyProbeOk ? '✅' : '❌'} \`${manifest.host}\` (${manifest.name})`,
      '',
      `- **Target URL:** ${manifest.url}`,
      `- **Issue Tracker:** ${manifest.issues || 'None declared'}`,
      `- **\`<link rel="status">\` Backlink Detected:** ${backlink ? 'Yes (`https://status.codin.gg`)' : 'No (optional)'}`,
      `- **Tags:** ${manifest.tags.length > 0 ? manifest.tags.map(t => `\`${t}\``).join(', ') : 'None'}`,
      '',
      '| Check ID | Protocol | Result | Status | Latency | TLS Expiry & Issuer | Notes |',
      '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |'
    )

    for (const c of checks) {
      const resLabel = c.ok ? 'PASS' : (c.degraded ? 'DEGRADED' : 'FAIL')
      const lat = typeof c.latencyMs === 'number' ? `${c.latencyMs} ms` : '—'
      const tlsCol = c.tlsDaysRemaining !== null
        ? `${c.tlsDaysRemaining}d (${c.tlsIssuer || 'Unknown CA'})`
        : '—'
      const note = (c.error || 'OK').replaceAll('|', '\\|')
      lines.push(`| \`${c.id}\` | \`${c.type.toUpperCase()}\` | **${resLabel}** | \`${c.status ?? '—'}\` | ${lat} | ${tlsCol} | ${note} |`)
    }

    lines.push(
      '',
      '**Generated Endpoints & Embed Snippets (active upon merge):**',
      '```markdown',
      `[![status](${baseUrl}/badge/${manifest.host}.svg)](${baseUrl}/#${manifest.host})`,
      `[![uptime](${baseUrl}/badge/${manifest.host}-spark.svg)](${baseUrl}/#${manifest.host})`,
      '```',
      '```html',
      `<link rel="status" href="${baseUrl}">`,
      `<link rel="alternate" type="application/atom+xml" title="Status Feed" href="${baseUrl}/feed/${manifest.host}.xml">`,
      '```',
      ''
    )
  }

  return { ok: overallOk, markdown: `${lines.join('\n')}\n` }
}

export async function runSync (options = {}) {
  const targetsDir = options.targetsDir || options.registryDir || path.join(ROOT_DIR, 'targets')
  const telemetryPath = options.telemetryPath || path.join(ROOT_DIR, 'data', 'telemetry.json')
  const liveUrl = options.liveUrl !== undefined ? options.liveUrl : DEFAULT_LIVE_TELEMETRY_URL

  const manifests = await loadTargets(targetsDir, options)
  const prev = await loadPreviousTelemetry({
    liveUrl,
    localFallbackPath: telemetryPath,
    fetch: options.fetch,
    nowMs: options.nowMs,
    ...(options.fs ? { fs: options.fs } : {})
  })
  const probeRuns = await runPool(
    manifests.map(manifest => async () => ({
      manifest,
      checks: await probeManifest(manifest, options)
    })),
    options.concurrency ?? 8
  )
  const next = updateTelemetry(prev, probeRuns, options.nowMs)
  await saveTelemetry(telemetryPath, next, options.fs)
  return next
}

export async function runCli (argv, options = {}) {
  const [cmd, ...rest] = argv
  const fsImpl = options.fs ?? defaultFs
  const log = options.log || console.log
  const logErr = options.error || console.error

  if (cmd === 'validate') {
    const manifests = await runValidate(rest, options)
    log(`Validated ${manifests.length} manifest(s).`)
    return 0
  }

  if (cmd === 'pr-report') {
    const targetsDir = options.targetsDir || options.registryDir || path.join(ROOT_DIR, 'targets')
    const files = rest.length > 0
      ? rest
      : (await loadTargets(targetsDir, { resolveDns: false, ...(options.fs ? { fs: options.fs } : {}) }))
          .map(m => path.join(targetsDir, `${m.host}.json`))
    const { ok, markdown } = await generatePrReport(files, options)
    log(markdown.trimEnd())
    const reportPath = options.reportPath || process.env.PR_REPORT_PATH
    if (reportPath) await fsImpl.writeFile(reportPath, markdown, 'utf8')
    return ok ? 0 : 1
  }

  if (cmd === 'sync') {
    const next = await runSync(options)
    log(`Synced ${Object.keys(next.hosts).length} host(s) at ${next.updatedAt}.`)
    return 0
  }

  if (cmd === 'build') {
    const summary = await buildSite(options)
    log(`Built ${summary.totalHosts} host(s) into ${summary.outDir}.`)
    return 0
  }

  logErr('Usage: node src/cli.js <validate|pr-report|sync|build> [...files]')
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2))
    .then(code => { process.exitCode = code })
    .catch(err => {
      console.error(err.message || err)
      process.exitCode = 1
    })
}
