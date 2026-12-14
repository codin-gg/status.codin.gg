import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { renderSparkBadge, renderStatusBadge } from './badges.js'
import { DEFAULT_BASE_URL, renderGlobalFeed, renderHostFeed } from './feeds.js'
import { renderDashboardHtml } from './render.js'
import { createEmptyTelemetry } from './telemetry.js'
import { loadTargets } from './validate.js'

const ROOT_DIR = path.resolve(import.meta.dirname, '..')

async function loadTelemetrySnapshot (telemetryPath) {
  if (!telemetryPath) return createEmptyTelemetry()
  try {
    return JSON.parse(await readFile(telemetryPath, 'utf8'))
  } catch {
    return createEmptyTelemetry()
  }
}

async function copyOptionalAsset (src, dest) {
  try {
    await copyFile(src, dest)
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
}

export async function buildSite ({
  targetsDir,
  registryDir,
  publicDir,
  webDir,
  telemetryPath = path.join(ROOT_DIR, 'data', 'telemetry.json'),
  telemetry: inlineTelemetry = null,
  outDir = path.join(ROOT_DIR, 'dist'),
  cname = null,
  baseUrl = DEFAULT_BASE_URL,
  resolveDns = false
} = {}) {
  const resolvedTargetsDir = targetsDir || registryDir || path.join(ROOT_DIR, 'targets')
  const resolvedPublicDir = publicDir || webDir || path.join(ROOT_DIR, 'public')
  const manifests = await loadTargets(resolvedTargetsDir, { resolveDns })
  const telemetry = inlineTelemetry || await loadTelemetrySnapshot(telemetryPath)

  let cnameValue = cname ? `${cname.trim()}\n` : 'status.codin.gg\n'
  if (!cname) {
    try {
      const publicCname = (await readFile(path.join(resolvedPublicDir, 'CNAME'), 'utf8')).trim()
      if (publicCname) cnameValue = `${publicCname}\n`
    } catch {}
  }

  const badgeDir = path.join(outDir, 'badge')
  const feedDir = path.join(outDir, 'feed')
  const apiDir = path.join(outDir, 'api')
  await Promise.all([
    mkdir(badgeDir, { recursive: true }),
    mkdir(feedDir, { recursive: true }),
    mkdir(apiDir, { recursive: true })
  ])

  await Promise.all([
    writeFile(path.join(outDir, '.nojekyll'), '', 'utf8'),
    writeFile(path.join(outDir, 'CNAME'), cnameValue, 'utf8'),
    copyFile(path.join(resolvedPublicDir, 'style.css'), path.join(outDir, 'style.css')),
    copyFile(path.join(resolvedPublicDir, 'app.js'), path.join(outDir, 'app.js')),
    copyOptionalAsset(path.join(resolvedPublicDir, 'favicon.svg'), path.join(outDir, 'favicon.svg')),
    copyOptionalAsset(path.join(resolvedPublicDir, 'favicon-32x32.png'), path.join(outDir, 'favicon-32x32.png')),
    writeFile(path.join(outDir, 'index.html'), renderDashboardHtml(manifests, telemetry, { baseUrl }), 'utf8'),
    writeFile(path.join(feedDir, 'all.xml'), renderGlobalFeed(manifests, telemetry, baseUrl), 'utf8'),
    writeFile(path.join(apiDir, 'telemetry.json'), `${JSON.stringify(telemetry)}\n`, 'utf8')
  ])

  const counts = { up: 0, degraded: 0, down: 0, unknown: 0 }
  const indexHosts = []

  for (const manifest of manifests) {
    const hostState = telemetry?.hosts?.[manifest.host] || null
    const status = hostState?.status || 'unknown'
    counts[status] = (counts[status] || 0) + 1

    const badgeSvg = renderStatusBadge(manifest.host, hostState)
    const sparkSvg = renderSparkBadge(manifest.host, hostState)
    const feedXml = renderHostFeed(manifest, hostState, telemetry?.updatedAt, baseUrl)

    const hostApi = {
      host: manifest.host,
      name: manifest.name,
      description: manifest.description,
      url: manifest.url,
      issues: manifest.issues,
      tags: manifest.tags,
      status,
      uptimePct: hostState?.uptimePct ?? null,
      latencyMs: hostState?.latencyMs ?? null,
      tlsDaysRemaining: hostState?.tlsDaysRemaining ?? null,
      tlsIssuer: hostState?.tlsIssuer ?? null,
      linkStatusFound: hostState?.linkStatusFound ?? false,
      badgeUrl: `${baseUrl}/badge/${manifest.host}.svg`,
      sparkBadgeUrl: `${baseUrl}/badge/${manifest.host}-spark.svg`,
      feedUrl: `${baseUrl}/feed/${manifest.host}.xml`,
      checks: hostState?.checks || manifest.checks.map(c => ({ id: c.id, type: c.type, ok: null })),
      days: hostState?.days || [],
      ticks: hostState?.ticks || [],
      incidents: hostState?.incidents || []
    }

    indexHosts.push({
      host: manifest.host,
      name: manifest.name,
      description: manifest.description,
      url: manifest.url,
      tags: manifest.tags,
      protocols: [...new Set(manifest.checks.map(c => c.type))],
      status,
      uptimePct: hostApi.uptimePct,
      latencyMs: hostApi.latencyMs,
      tlsDaysRemaining: hostApi.tlsDaysRemaining,
      badgeUrl: hostApi.badgeUrl,
      sparkBadgeUrl: hostApi.sparkBadgeUrl,
      feedUrl: hostApi.feedUrl,
      apiUrl: `${baseUrl}/api/${manifest.host}.json`
    })

    await Promise.all([
      writeFile(path.join(badgeDir, `${manifest.host}.svg`), badgeSvg, 'utf8'),
      writeFile(path.join(badgeDir, `${manifest.host}-spark.svg`), sparkSvg, 'utf8'),
      writeFile(path.join(feedDir, `${manifest.host}.xml`), feedXml, 'utf8'),
      writeFile(path.join(apiDir, `${manifest.host}.json`), `${JSON.stringify(hostApi, null, 2)}\n`, 'utf8')
    ])
  }

  const indexJson = {
    updatedAt: telemetry?.updatedAt || null,
    totalHosts: manifests.length,
    counts,
    hosts: indexHosts
  }
  await writeFile(path.join(apiDir, 'index.json'), `${JSON.stringify(indexJson, null, 2)}\n`, 'utf8')

  return { outDir, totalHosts: manifests.length, counts }
}
