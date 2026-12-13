import crypto from 'node:crypto'
import dgram from 'node:dgram'
import { resolve as dnsResolve } from 'node:dns/promises'
import net from 'node:net'
import tls from 'node:tls'

const USER_AGENT = 'status.codin.gg/1.0 (+https://status.codin.gg)'
const STUN_COOKIE = 0x2112a442

export function hasStatusBacklink (html) {
  if (typeof html !== 'string' || !html.includes('status.codin.gg')) return false
  const tags = html.match(/<link\b[^>]*>/gi) || []
  return tags.some(tag =>
    /\brel\s*=\s*(?:["'][^"']*\bstatus\b[^"']*["']|status\b)/i.test(tag) &&
    /\bhref\s*=\s*(?:["']https:\/\/status\.codin\.gg(?:[/?#"']|$)|https:\/\/status\.codin\.gg(?:[/?#\s>]|$))/i.test(tag)
  )
}

function baseResult (check, overrides) {
  return {
    id: check.id,
    type: check.type,
    ok: false,
    degraded: false,
    status: null,
    latencyMs: null,
    tlsDaysRemaining: null,
    tlsIssuer: null,
    linkStatusFound: false,
    error: null,
    ...overrides
  }
}

export function inspectTls (host, port = 443, timeout = 5000, options = {}) {
  return new Promise(resolve => {
    let settled = false
    const done = value => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    const socket = tls.connect({
      host,
      port,
      servername: net.isIP(host) === 0 ? host : undefined,
      rejectUnauthorized: options.rejectUnauthorized ?? true
    })
    socket.setTimeout(timeout)
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate()
      const now = options.now ?? Date.now()
      const validToMs = cert?.valid_to ? Date.parse(cert.valid_to) : Number.NaN
      const tlsDaysRemaining = Number.isFinite(validToMs) ? Math.floor((validToMs - now) / 86400000) : null
      const tlsIssuer = cert?.issuer?.O || cert?.issuer?.CN || null
      done({ tlsDaysRemaining, tlsIssuer, error: null })
    })
    socket.once('timeout', () => done({ tlsDaysRemaining: null, tlsIssuer: null, error: 'TLS handshake timeout' }))
    socket.once('error', err => done({ tlsDaysRemaining: null, tlsIssuer: null, error: err.message }))
  })
}

async function probeHttp (check, options = {}) {
  const timeout = check.timeout ?? 5000
  const fetchFn = options.fetch ?? globalThis.fetch
  const tlsFn = options.inspectTls ?? inspectTls
  const parsed = new URL(check.url)
  const start = performance.now()
  try {
    const tlsPromise = check.type === 'https'
      ? tlsFn(parsed.hostname, Number(parsed.port) || 443, timeout, options)
      : Promise.resolve({ tlsDaysRemaining: null, tlsIssuer: null, error: null })
    const res = await fetchFn(check.url, {
      method: check.method ?? 'GET',
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeout),
      headers: {
        'user-agent': USER_AGENT,
        'cache-control': 'no-cache, no-store, max-age=0',
        pragma: 'no-cache'
      }
    })
    const latencyMs = Math.round(performance.now() - start)
    const contentType = res.headers?.get?.('content-type') || ''
    const needBody = (check.method ?? 'GET') !== 'HEAD' && (Boolean(check.expectBody) || contentType.includes('html') || contentType === '')
    const body = needBody ? (await res.text()).slice(0, 262144) : ''
    const linkStatusFound = hasStatusBacklink(body)
    const tlsInfo = await tlsPromise

    const statusOk = check.expectStatus !== undefined
      ? res.status === check.expectStatus
      : (res.status >= 200 && res.status <= 299)
    const bodyOk = check.expectBody === undefined || body.includes(check.expectBody)
    const minTlsDays = check.minTlsDays ?? 14

    let ok = statusOk && bodyOk
    let degraded = false
    let error = !statusOk ? `HTTP ${res.status}` : (!bodyOk ? 'Expected body substring missing' : null)

    if (check.type === 'https') {
      if (tlsInfo.error) {
        ok = false
        error = error || tlsInfo.error
      } else if (tlsInfo.tlsDaysRemaining !== null && tlsInfo.tlsDaysRemaining < minTlsDays) {
        degraded = ok && tlsInfo.tlsDaysRemaining >= 0
        ok = false
        error = error || `TLS expires in ${tlsInfo.tlsDaysRemaining}d (< ${minTlsDays}d)`
      }
    }

    return baseResult(check, {
      ok,
      degraded,
      status: res.status,
      latencyMs,
      tlsDaysRemaining: tlsInfo.tlsDaysRemaining,
      tlsIssuer: tlsInfo.tlsIssuer,
      linkStatusFound,
      error
    })
  } catch (err) {
    return baseResult(check, {
      latencyMs: Math.round(performance.now() - start),
      error: err?.cause?.message || err?.message || 'HTTP probe failed'
    })
  }
}

function probeStun (check) {
  const timeout = check.timeout ?? 3000
  const port = check.port ?? 3478
  const txId = crypto.randomBytes(12)
  const req = Buffer.alloc(20)
  req.writeUInt16BE(0x0001, 0)
  req.writeUInt16BE(0x0000, 2)
  req.writeUInt32BE(STUN_COOKIE, 4)
  txId.copy(req, 8)

  return new Promise(resolve => {
    const socket = dgram.createSocket(net.isIPv6(check.host) ? 'udp6' : 'udp4')
    const start = performance.now()
    let settled = false
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket.close() } catch {}
      resolve(baseResult(check, result))
    }
    const timer = setTimeout(() => {
      finish({ latencyMs: Math.round(performance.now() - start), error: 'STUN timeout' })
    }, timeout)

    socket.once('error', err => finish({ latencyMs: Math.round(performance.now() - start), error: err.message }))
    socket.on('message', msg => {
      const latencyMs = Math.round(performance.now() - start)
      if (msg.length < 20) return finish({ latencyMs, error: 'STUN packet < 20 bytes' })
      const msgType = msg.readUInt16BE(0)
      const cookie = msg.readUInt32BE(4)
      const sameTx = msg.subarray(8, 20).equals(txId)
      if (msgType === 0x0101 && cookie === STUN_COOKIE && sameTx) {
        return finish({ ok: true, status: '0x0101', latencyMs })
      }
      finish({ status: `0x${msgType.toString(16).padStart(4, '0')}`, latencyMs, error: 'Invalid STUN binding response' })
    })
    socket.send(req, port, check.host, err => {
      if (err) finish({ latencyMs: Math.round(performance.now() - start), error: err.message })
    })
  })
}

function probeTcp (check, options = {}) {
  const timeout = check.timeout ?? 5000
  const expectBuf = check.expectHex ? Buffer.from(check.expectHex, 'hex') : null
  return new Promise(resolve => {
    const start = performance.now()
    let latencyMs = null
    let settled = false
    const chunks = []
    const socket = check.tls
      ? tls.connect({
        host: check.host,
        port: check.port,
        servername: net.isIP(check.host) === 0 ? check.host : undefined,
        rejectUnauthorized: options.rejectUnauthorized ?? true
      })
      : net.createConnection({ host: check.host, port: check.port })

    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve(baseResult(check, result))
    }
    const timer = setTimeout(() => {
      finish({ latencyMs: latencyMs ?? Math.round(performance.now() - start), error: 'TCP timeout' })
    }, timeout)

    socket.once(check.tls ? 'secureConnect' : 'connect', () => {
      latencyMs = Math.round(performance.now() - start)
      if (check.sendHex) socket.write(Buffer.from(check.sendHex, 'hex'))
      if (!expectBuf) finish({ ok: true, status: 'connected', latencyMs })
    })
    if (expectBuf) {
      socket.on('data', chunk => {
        chunks.push(chunk)
        const buf = Buffer.concat(chunks)
        if (buf.length >= expectBuf.length) {
          const matched = buf.subarray(0, expectBuf.length).equals(expectBuf)
          finish(matched
            ? { ok: true, status: 'matched', latencyMs }
            : { status: 'mismatch', latencyMs, error: 'TCP response prefix mismatch' })
        }
      })
    }
    socket.once('error', err => finish({ latencyMs: latencyMs ?? Math.round(performance.now() - start), error: err.message }))
  })
}

function probeWs (check, options = {}) {
  const timeout = check.timeout ?? 5000
  const WS = options.WebSocket ?? globalThis.WebSocket
  return new Promise(resolve => {
    const start = performance.now()
    let latencyMs = null
    let settled = false
    let ws
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { ws?.close() } catch {}
      resolve(baseResult(check, result))
    }
    const timer = setTimeout(() => {
      finish({ latencyMs: latencyMs ?? Math.round(performance.now() - start), error: 'WebSocket timeout' })
    }, timeout)

    try {
      ws = new WS(check.url)
    } catch (err) {
      return finish({ latencyMs: 0, error: err.message })
    }
    ws.addEventListener('open', () => {
      latencyMs = Math.round(performance.now() - start)
      if (check.send !== undefined) ws.send(check.send)
      if (check.expectMessage === undefined) finish({ ok: true, status: 'open', latencyMs })
    })
    ws.addEventListener('message', ev => {
      if (check.expectMessage === undefined) return
      const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')
      finish(text.includes(check.expectMessage)
        ? { ok: true, status: 'matched', latencyMs }
        : { status: 'mismatch', latencyMs, error: 'WebSocket message mismatch' })
    })
    ws.addEventListener('error', () => {
      finish({ latencyMs: latencyMs ?? Math.round(performance.now() - start), error: 'WebSocket connection error' })
    })
    ws.addEventListener('close', () => {
      if (!settled) finish({ latencyMs: latencyMs ?? Math.round(performance.now() - start), error: 'WebSocket closed unexpectedly' })
    })
  })
}

async function probeDns (check, options = {}) {
  const resolveFn = options.resolveDns ?? dnsResolve
  const record = check.record ?? 'A'
  const start = performance.now()
  try {
    const raw = await resolveFn(check.host, record)
    const latencyMs = Math.round(performance.now() - start)
    const values = (Array.isArray(raw) ? raw.flat() : [raw]).filter(Boolean).map(String)
    if (values.length === 0) {
      return baseResult(check, { latencyMs, error: `No ${record} records returned` })
    }
    if (check.expectValue !== undefined && !values.some(v => v.includes(check.expectValue))) {
      return baseResult(check, { status: record, latencyMs, error: `Expected DNS ${record} containing ${check.expectValue}` })
    }
    return baseResult(check, { ok: true, status: `${record}:${values.length}`, latencyMs })
  } catch (err) {
    return baseResult(check, { latencyMs: Math.round(performance.now() - start), error: err.message })
  }
}

export async function runProbe (check, options = {}) {
  if (check.type === 'https' || check.type === 'http') return probeHttp(check, options)
  if (check.type === 'stun') return probeStun(check)
  if (check.type === 'tcp') return probeTcp(check, options)
  if (check.type === 'wss' || check.type === 'ws') return probeWs(check, options)
  if (check.type === 'dns') return probeDns(check, options)
  return baseResult(check, { error: `Unknown probe type: ${check.type}` })
}

export async function runPool (tasks, concurrency = 8) {
  const results = new Array(tasks.length)
  let cursor = 0
  async function worker () {
    while (cursor < tasks.length) {
      const idx = cursor++
      results[idx] = await tasks[idx]()
    }
  }
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), tasks.length) }, () => worker())
  await Promise.all(workers)
  return results
}

export async function probeManifest (manifest, options = {}) {
  const tasks = manifest.checks.map(check => () => runProbe(check, options))
  return runPool(tasks, options.concurrency ?? 8)
}
