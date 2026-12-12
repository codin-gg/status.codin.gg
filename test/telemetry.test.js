import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  computeUptimePct,
  createEmptyTelemetry,
  loadPreviousTelemetry,
  percentile,
  updateTelemetry
} from '../src/telemetry.js'

const manifestA = { host: 'codin.gg', name: 'codin.gg' }
const manifestB = { host: 'finance.codin.gg', name: 'finance.codin.gg' }

test('loadPreviousTelemetry handles 404 bootstrap, network failure, and newer fallback merge', async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'status-telemetry-'))
  t.after(() => rm(tmpDir, { recursive: true, force: true }))
  const fallbackPath = path.join(tmpDir, 'telemetry.json')

  const empty = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fetch: async () => new Response('Not Found', { status: 404 })
  })
  assert.deepEqual(empty, createEmptyTelemetry())

  const cached = {
    version: 1,
    updatedAt: '2026-12-12T12:15:00.000Z',
    hosts: { 'codin.gg': { status: 'up', ticks: [], days: [], incidents: [] } }
  }
  await writeFile(fallbackPath, JSON.stringify(cached), 'utf8')

  const fromFallback = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fetch: async () => { throw new Error('ECONNREFUSED') }
  })
  assert.equal(fromFallback.updatedAt, '2026-12-12T12:15:00.000Z')

  const fromNewerFallback = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fetch: async () => new Response(JSON.stringify({
      version: 1,
      updatedAt: '2026-12-12T12:00:00.000Z',
      hosts: {}
    }), { status: 200 })
  })
  assert.equal(fromNewerFallback.updatedAt, '2026-12-12T12:15:00.000Z')
})

test('percentile computes accurate p50 and p95 latency values', () => {
  const samples = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.equal(percentile(samples, 50), 50)
  assert.equal(percentile(samples, 95), 95)
  assert.equal(percentile([42], 95), 42)
  assert.equal(percentile([], 50), null)
})

test('updateTelemetry handles cron jitter, 7-day tick pruning, 90-day buckets, and host pruning', () => {
  const baseSec = Math.floor(Date.parse('2026-12-13T12:00:00Z') / 1000)
  const expiredTickSec = baseSec - 7 * 86400 - 15
  const recentTickSec = baseSec - 900 + 23 // cron jitter +23s

  const oldDays = Array.from({ length: 95 }, (_, idx) => {
    const dayIso = new Date((baseSec - (95 - idx) * 86400) * 1000).toISOString().slice(0, 10)
    return [dayIso, 96, 95, 30, 80]
  })

  const prev = {
    version: 1,
    updatedAt: new Date(recentTickSec * 1000).toISOString(),
    hosts: {
      'codin.gg': {
        status: 'up',
        ticks: [
          [expiredTickSec, 1, 25],
          [recentTickSec, 1, 40]
        ],
        days: oldDays,
        incidents: []
      },
      'removed.example.com': {
        status: 'up',
        ticks: [[recentTickSec, 1, 10]],
        days: [],
        incidents: []
      }
    }
  }

  const next = updateTelemetry(prev, [
    {
      manifest: manifestA,
      checks: [{ id: 'https', type: 'https', ok: true, status: 200, latencyMs: 60, tlsDaysRemaining: 72, tlsIssuer: 'LE' }]
    }
  ], baseSec * 1000)

  assert.equal('removed.example.com' in next.hosts, false)
  const hostState = next.hosts['codin.gg']
  assert.equal(hostState.ticks.length, 2)
  assert.deepEqual(hostState.ticks[0], [recentTickSec, 1, 40])
  assert.deepEqual(hostState.ticks[1], [baseSec, 1, 60])

  assert.equal(hostState.days.length, 90)
  const todayBucket = hostState.days.at(-1)
  assert.equal(todayBucket[0], '2026-12-13')
  assert.equal(todayBucket[1], 2)
  assert.equal(todayBucket[2], 2)
  assert.equal(todayBucket[3], 40)
  assert.equal(todayBucket[4], 60)
  assert.ok(computeUptimePct(hostState.days) > 98)
})

test('updateTelemetry emits incidents only on real transitions and ignores initial null -> up', () => {
  const t0 = Date.parse('2026-12-13T00:00:00Z')
  let state = createEmptyTelemetry()

  // 1. Bootstrap null -> up (silent) + null -> down (emits!)
  state = updateTelemetry(state, [
    { manifest: manifestA, checks: [{ id: 'https', type: 'https', ok: true, status: 200, latencyMs: 20 }] },
    { manifest: manifestB, checks: [{ id: 'https', type: 'https', ok: false, status: 503, latencyMs: 50, error: 'HTTP 503' }] }
  ], t0)
  assert.equal(state.hosts['codin.gg'].incidents.length, 0)
  assert.equal(state.hosts['finance.codin.gg'].incidents.length, 1)
  assert.equal(state.hosts['finance.codin.gg'].incidents[0].from, null)
  assert.equal(state.hosts['finance.codin.gg'].incidents[0].to, 'down')

  // 2. Unchanged states (up -> up, down -> down) emit nothing
  state = updateTelemetry(state, [
    { manifest: manifestA, checks: [{ id: 'https', type: 'https', ok: true, status: 200, latencyMs: 22 }] },
    { manifest: manifestB, checks: [{ id: 'https', type: 'https', ok: false, status: 503, latencyMs: 55, error: 'HTTP 503' }] }
  ], t0 + 900_000)
  assert.equal(state.hosts['codin.gg'].incidents.length, 0)
  assert.equal(state.hosts['finance.codin.gg'].incidents.length, 1)

  // 3. up -> degraded (TLS expiring soon) and down -> up (recovery)
  state = updateTelemetry(state, [
    { manifest: manifestA, checks: [{ id: 'https', type: 'https', ok: false, degraded: true, status: 200, latencyMs: 25, tlsDaysRemaining: 4, error: 'TLS expires in 4d' }] },
    { manifest: manifestB, checks: [{ id: 'https', type: 'https', ok: true, status: 200, latencyMs: 18 }] }
  ], t0 + 1_800_000)

  assert.equal(state.hosts['codin.gg'].status, 'degraded')
  assert.equal(state.hosts['codin.gg'].incidents.length, 1)
  assert.equal(state.hosts['codin.gg'].incidents[0].to, 'degraded')

  assert.equal(state.hosts['finance.codin.gg'].status, 'up')
  assert.equal(state.hosts['finance.codin.gg'].incidents.length, 2)
  assert.equal(state.hosts['finance.codin.gg'].incidents[0].from, 'down')
  assert.equal(state.hosts['finance.codin.gg'].incidents[0].to, 'up')
})
