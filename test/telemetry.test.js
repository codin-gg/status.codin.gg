import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeUptimePct,
  createEmptyTelemetry,
  loadPreviousTelemetry,
  percentile,
  saveTelemetry,
  updateTelemetry
} from '../src/telemetry.js'

const manifestA = { host: 'codin.gg', name: 'codin.gg' }
const manifestB = { host: 'finance.codin.gg', name: 'finance.codin.gg' }

function createTelemetryFs (initial = new Map()) {
  const store = new Map(initial)
  return {
    mkdir: async () => {},
    readFile: async filePath => {
      if (!store.has(filePath)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return store.get(filePath)
    },
    writeFile: async (filePath, content) => {
      store.set(filePath, content)
    }
  }
}

test('loadPreviousTelemetry handles 404 bootstrap, network failure, and newer fallback merge', async () => {
  const fallbackPath = '/virtual/data/telemetry.json'
  const fs = createTelemetryFs()

  const empty = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fs,
    fetch: async () => new Response('Not Found', { status: 404 })
  })
  assert.deepEqual(empty, createEmptyTelemetry())

  const cached = {
    version: 1,
    updatedAt: '2026-12-12T12:15:00.000Z',
    hosts: { 'codin.gg': { status: 'up', ticks: [], days: [], incidents: [] } }
  }
  await saveTelemetry(fallbackPath, cached, fs)

  const fromFallback = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fs,
    fetch: async () => { throw new Error('ECONNREFUSED') }
  })
  assert.equal(fromFallback.updatedAt, '2026-12-12T12:15:00.000Z')

  const fromNewerFallback = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fs,
    fetch: async () => new Response(JSON.stringify({
      version: 1,
      updatedAt: '2026-12-12T12:00:00.000Z',
      hosts: {}
    }), { status: 200 })
  })
  assert.equal(fromNewerFallback.updatedAt, '2026-12-12T12:15:00.000Z')
})

test('loadPreviousTelemetry sends cache-busting query/headers and preserves newer local ticks over stale CDN response', async () => {
  const fallbackPath = '/virtual/data/telemetry.json'
  const fs = createTelemetryFs()

  const t1 = Math.floor(Date.parse('2026-12-13T11:45:00.000Z') / 1000)
  const t2 = Math.floor(Date.parse('2026-12-13T12:00:00.000Z') / 1000)
  const t3 = Math.floor(Date.parse('2026-12-13T12:15:00.000Z') / 1000)
  const fetchNowMs = Date.parse('2026-12-13T12:30:00.000Z')

  const staleCdnPayload = {
    version: 1,
    updatedAt: '2026-12-13T12:00:00.000Z',
    hosts: {
      'codin.gg': {
        status: 'down',
        latencyMs: 120,
        uptimePct: 50,
        ticks: [
          [t1, 1, 28],
          [t2, 0, 120]
        ],
        days: [
          ['2026-12-12', 96, 96, 25, 45],
          ['2026-12-13', 2, 1, 28, 120]
        ],
        incidents: [
          {
            id: `codin.gg-${t2}-down`,
            host: 'codin.gg',
            from: 'up',
            to: 'down',
            at: '2026-12-13T12:00:00.000Z',
            summary: 'codin.gg is DOWN'
          }
        ]
      }
    }
  }

  const fresherLocalCache = {
    version: 1,
    updatedAt: '2026-12-13T12:15:00.000Z',
    hosts: {
      'codin.gg': {
        status: 'up',
        latencyMs: 31,
        uptimePct: 66.67,
        ticks: [
          [t2, 0, 120],
          [t3, 1, 31]
        ],
        days: [
          ['2026-12-13', 3, 2, 31, 120]
        ],
        incidents: [
          {
            id: `codin.gg-${t3}-up`,
            host: 'codin.gg',
            from: 'down',
            to: 'up',
            at: '2026-12-13T12:15:00.000Z',
            summary: 'codin.gg recovered to operational (DOWN -> UP)'
          },
          {
            id: `codin.gg-${t2}-down`,
            host: 'codin.gg',
            from: 'up',
            to: 'down',
            at: '2026-12-13T12:00:00.000Z',
            summary: 'codin.gg is DOWN'
          }
        ]
      }
    }
  }
  await saveTelemetry(fallbackPath, fresherLocalCache, fs)

  let capturedUrl = null
  let capturedInit = null
  const merged = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fs,
    nowMs: fetchNowMs,
    fetch: async (url, init) => {
      capturedUrl = url
      capturedInit = init
      return new Response(JSON.stringify(staleCdnPayload), { status: 200 })
    }
  })

  assert.ok(capturedUrl)
  const parsedReqUrl = new URL(capturedUrl)
  assert.equal(parsedReqUrl.origin + parsedReqUrl.pathname, 'https://status.codin.gg/api/telemetry.json')
  assert.equal(parsedReqUrl.searchParams.get('t'), String(fetchNowMs))
  assert.equal(capturedInit.headers['Cache-Control'], 'no-cache, no-store, max-age=0')
  assert.equal(capturedInit.headers.Pragma, 'no-cache')
  assert.equal(capturedInit.headers.Accept, 'application/json')
  assert.ok(capturedInit.signal instanceof AbortSignal)

  assert.equal(merged.updatedAt, '2026-12-13T12:15:00.000Z')
  const hostState = merged.hosts['codin.gg']
  assert.equal(hostState.status, 'up')
  assert.equal(hostState.latencyMs, 31)
  assert.deepEqual(hostState.ticks, [
    [t1, 1, 28],
    [t2, 0, 120],
    [t3, 1, 31]
  ])
  assert.deepEqual(hostState.days, [
    ['2026-12-12', 96, 96, 25, 45],
    ['2026-12-13', 3, 2, 31, 120]
  ])
  assert.equal(hostState.incidents.length, 2)
  assert.equal(hostState.incidents[0].id, `codin.gg-${t3}-up`)
  assert.equal(hostState.incidents[1].id, `codin.gg-${t2}-down`)

  // Also preserves newer local tick even if local updatedAt matched stale CDN updatedAt
  const skewLocal = {
    version: 1,
    updatedAt: '2026-12-13T12:00:00.000Z',
    hosts: {
      'codin.gg': {
        status: 'up',
        latencyMs: 29,
        ticks: [[t3, 1, 29]],
        days: [],
        incidents: []
      }
    }
  }
  await saveTelemetry(fallbackPath, skewLocal, fs)
  const mergedOnTickSkew = await loadPreviousTelemetry({
    liveUrl: 'https://status.codin.gg/api/telemetry.json',
    localFallbackPath: fallbackPath,
    fs,
    fetch: async () => new Response(JSON.stringify(staleCdnPayload), { status: 200 })
  })
  assert.equal(mergedOnTickSkew.updatedAt, '2026-12-13T12:15:00.000Z')
  assert.equal(mergedOnTickSkew.hosts['codin.gg'].status, 'up')
  assert.deepEqual(mergedOnTickSkew.hosts['codin.gg'].ticks.at(-1), [t3, 1, 29])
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
