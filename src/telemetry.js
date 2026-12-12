import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const DEFAULT_LIVE_TELEMETRY_URL = 'https://status.codin.gg/api/telemetry.json'
const SEVEN_DAYS_SEC = 7 * 86400
const NINETY_DAYS_OFFSET_SEC = 89 * 86400
const MAX_INCIDENTS = 50
const STATE_CODE = { down: 0, up: 1, degraded: 2 }

export function createEmptyTelemetry () {
  return { version: 1, updatedAt: null, hosts: {} }
}

function isValidTelemetry (obj) {
  return Boolean(obj && typeof obj === 'object' && obj.hosts && typeof obj.hosts === 'object' && !Array.isArray(obj.hosts))
}

async function readLocalTelemetry (filePath) {
  if (!filePath) return null
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'))
    return isValidTelemetry(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function loadPreviousTelemetry ({
  liveUrl = DEFAULT_LIVE_TELEMETRY_URL,
  localFallbackPath = null,
  fetch: fetchFn = globalThis.fetch
} = {}) {
  let liveState = null
  if (liveUrl && typeof fetchFn === 'function') {
    try {
      const res = await fetchFn(liveUrl, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5000)
      })
      if (res.ok) {
        const parsed = await res.json()
        if (isValidTelemetry(parsed)) liveState = parsed
      }
    } catch {}
  }

  const localState = await readLocalTelemetry(localFallbackPath)
  if (liveState && localState) {
    const liveTs = liveState.updatedAt ? Date.parse(liveState.updatedAt) : 0
    const localTs = localState.updatedAt ? Date.parse(localState.updatedAt) : 0
    return localTs > liveTs ? localState : liveState
  }
  return liveState || localState || createEmptyTelemetry()
}

export function percentile (values, p) {
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (nums.length === 0) return null
  const idx = Math.min(nums.length - 1, Math.max(0, Math.ceil((p / 100) * nums.length) - 1))
  return Math.round(nums[idx])
}

export function evaluateChecks (checks) {
  if (!Array.isArray(checks) || checks.length === 0) {
    return { status: 'down', latencyMs: null, tlsDaysRemaining: null, tlsIssuer: null, linkStatusFound: false }
  }
  const allOk = checks.every(c => c.ok)
  const anyOkOrDegraded = checks.some(c => c.ok || c.degraded)
  const status = allOk ? 'up' : (anyOkOrDegraded ? 'degraded' : 'down')

  const healthyLatencies = checks.filter(c => (c.ok || c.degraded) && typeof c.latencyMs === 'number').map(c => c.latencyMs)
  const allLatencies = checks.filter(c => typeof c.latencyMs === 'number').map(c => c.latencyMs)
  const latencyMs = percentile(healthyLatencies.length > 0 ? healthyLatencies : allLatencies, 50)

  const tlsValues = checks.map(c => c.tlsDaysRemaining).filter(v => typeof v === 'number' && Number.isFinite(v))
  const tlsDaysRemaining = tlsValues.length > 0 ? Math.min(...tlsValues) : null
  const tlsIssuer = checks.find(c => c.tlsIssuer)?.tlsIssuer ?? null
  const linkStatusFound = checks.some(c => Boolean(c.linkStatusFound))

  return { status, latencyMs, tlsDaysRemaining, tlsIssuer, linkStatusFound }
}

function summarizeTransition (host, from, to, checks) {
  if (to === 'up') {
    return `${host} recovered to operational (${String(from).toUpperCase()} -> UP)`
  }
  const issues = checks
    .filter(c => !c.ok)
    .map(c => `${c.id}: ${c.error || 'failed'}`)
    .join('; ')
  return `${host} is ${to.toUpperCase()}${issues ? ` (${issues})` : ''}`
}

function updateDailyBuckets (prevDays, ticks, nowSec, stateCode, latencyMs) {
  const cutoffDay = new Date((nowSec - NINETY_DAYS_OFFSET_SEC) * 1000).toISOString().slice(0, 10)
  const todayKey = new Date(nowSec * 1000).toISOString().slice(0, 10)
  const dayMap = new Map()

  for (const entry of Array.isArray(prevDays) ? prevDays : []) {
    if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[0] >= cutoffDay) {
      dayMap.set(entry[0], entry)
    }
  }

  const ticksByDay = new Map()
  for (const tick of ticks) {
    const key = new Date(tick[0] * 1000).toISOString().slice(0, 10)
    if (key < cutoffDay) continue
    if (!ticksByDay.has(key)) ticksByDay.set(key, [])
    ticksByDay.get(key).push(tick)
  }

  for (const [dayKey, dayTicks] of ticksByDay.entries()) {
    const prev = dayMap.get(dayKey)
    const tickTotal = dayTicks.length
    const tickUp = dayTicks.filter(t => t[1] === 1).length
    const latencies = dayTicks.map(t => t[2]).filter(v => typeof v === 'number')
    if (prev && prev[1] > tickTotal && dayKey === todayKey) {
      const total = prev[1] + 1
      const up = prev[2] + (stateCode === 1 ? 1 : 0)
      dayMap.set(dayKey, [
        dayKey,
        total,
        up,
        percentile([...latencies, prev[3]].filter(v => v !== null), 50),
        percentile([...latencies, prev[4]].filter(v => v !== null), 95)
      ])
    } else if (!prev || tickTotal >= prev[1] || dayKey === todayKey) {
      dayMap.set(dayKey, [
        dayKey,
        tickTotal,
        tickUp,
        percentile(latencies, 50),
        percentile(latencies, 95)
      ])
    }
  }

  return [...dayMap.values()].sort((a, b) => a[0].localeCompare(b[0]))
}

export function computeUptimePct (days) {
  if (!Array.isArray(days) || days.length === 0) return null
  let total = 0
  let up = 0
  for (const d of days) {
    total += d[1] || 0
    up += d[2] || 0
  }
  if (total === 0) return null
  return Math.round((up / total) * 10000) / 100
}

export function updateTelemetry (prevState, probeRuns, nowMs = Date.now()) {
  const prevHosts = isValidTelemetry(prevState) ? prevState.hosts : {}
  const nowSec = Math.floor(nowMs / 1000)
  const nowIso = new Date(nowSec * 1000).toISOString()
  const tickCutoff = nowSec - SEVEN_DAYS_SEC
  const nextHosts = {}

  for (const { manifest, checks } of probeRuns) {
    const host = manifest.host
    const prev = prevHosts[host] || null
    const evalResult = evaluateChecks(checks)
    const stateCode = STATE_CODE[evalResult.status]

    const prevTicks = Array.isArray(prev?.ticks) ? prev.ticks : []
    const ticks = prevTicks.filter(t => Array.isArray(t) && t[0] >= tickCutoff && t[0] <= nowSec)
    ticks.push([nowSec, stateCode, evalResult.latencyMs])

    const days = updateDailyBuckets(prev?.days, ticks, nowSec, stateCode, evalResult.latencyMs)

    const prevStatus = prev?.status ?? null
    const prevIncidents = Array.isArray(prev?.incidents) ? prev.incidents : []
    let incidents = prevIncidents
    const shouldEmit = prevStatus !== evalResult.status && !(prevStatus === null && evalResult.status === 'up')
    if (shouldEmit) {
      const incident = {
        id: `${host}-${nowSec}-${evalResult.status}`,
        host,
        from: prevStatus,
        to: evalResult.status,
        at: nowIso,
        summary: summarizeTransition(host, prevStatus, evalResult.status, checks),
        checks: checks.map(c => ({
          id: c.id,
          type: c.type,
          ok: c.ok,
          status: c.status,
          latencyMs: c.latencyMs,
          error: c.error
        }))
      }
      incidents = [incident, ...prevIncidents].slice(0, MAX_INCIDENTS)
    }

    nextHosts[host] = {
      status: evalResult.status,
      latencyMs: evalResult.latencyMs,
      tlsDaysRemaining: evalResult.tlsDaysRemaining,
      tlsIssuer: evalResult.tlsIssuer,
      linkStatusFound: evalResult.linkStatusFound,
      uptimePct: computeUptimePct(days),
      checks: checks.map(c => ({
        id: c.id,
        type: c.type,
        ok: c.ok,
        degraded: Boolean(c.degraded),
        status: c.status,
        latencyMs: c.latencyMs,
        tlsDaysRemaining: c.tlsDaysRemaining,
        tlsIssuer: c.tlsIssuer,
        error: c.error
      })),
      ticks,
      days,
      incidents
    }
  }

  return {
    version: 1,
    updatedAt: nowIso,
    hosts: nextHosts
  }
}

export async function saveTelemetry (filePath, telemetry) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(telemetry)}\n`, 'utf8')
}
