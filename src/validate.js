import { lookup as dnsLookup } from 'node:dns/promises'
import { readdir, readFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal']
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const TAG_RE = /^[a-z0-9](?:[a-z0-9.-]{0,30}[a-z0-9])?$/
const ID_RE = /^[a-z0-9][a-z0-9-_]{0,31}$/
const HEX_RE = /^(?:[0-9a-fA-F]{2})+$/
const DNS_RECORDS = new Set(['A', 'AAAA', 'CNAME', 'TXT'])

export function isValidHostname (host) {
  if (typeof host !== 'string' || host.length < 3 || host.length > 253) return false
  if (host !== host.toLowerCase() || net.isIP(host) !== 0) return false
  if (host === 'localhost' || BLOCKED_SUFFIXES.some(s => host.endsWith(s))) return false
  const labels = host.split('.')
  if (labels.length < 2 || /^\d+$/.test(labels.at(-1))) return false
  return labels.every(l => l.length >= 1 && l.length <= 63 && LABEL_RE.test(l))
}

function isBlockedIpv4 (ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

function parseIpv6Words (raw) {
  let addr = raw.toLowerCase()
  if (addr.includes('%')) return null
  if (addr.includes('.')) {
    const lastColon = addr.lastIndexOf(':')
    const v4 = addr.slice(lastColon + 1)
    if (net.isIPv4(v4) === false) return null
    const [a, b, c, d] = v4.split('.').map(Number)
    const hi = ((a << 8) | b).toString(16)
    const lo = ((c << 8) | d).toString(16)
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`
  }
  const halves = addr.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0
  if ((halves.length === 1 && left.length !== 8) || missing < 0) return null
  const groups = [...left, ...Array(missing).fill('0'), ...right]
  if (groups.length !== 8) return null
  const words = groups.map(g => (/^[0-9a-f]{1,4}$/.test(g) ? Number.parseInt(g, 16) : -1))
  return words.some(w => w < 0) ? null : words
}

export function isBlockedIp (ip) {
  if (typeof ip !== 'string') return true
  const trimmed = ip.trim()
  const family = net.isIP(trimmed)
  if (family === 4) return isBlockedIpv4(trimmed)
  if (family !== 6) return true
  const w = parseIpv6Words(trimmed)
  if (!w) return true
  const prefixZero5 = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0
  if (prefixZero5 && w[5] === 0 && w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true
  if (prefixZero5 && (w[5] === 0xffff || w[5] === 0)) {
    const v4 = `${w[6] >> 8}.${w[6] & 0xff}.${w[7] >> 8}.${w[7] & 0xff}`
    return isBlockedIpv4(v4)
  }
  if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
    const v4 = `${w[6] >> 8}.${w[6] & 0xff}.${w[7] >> 8}.${w[7] & 0xff}`
    return isBlockedIpv4(v4)
  }
  if ((w[0] & 0xfe00) === 0xfc00) return true
  if ((w[0] & 0xffc0) === 0xfe80) return true
  if ((w[0] & 0xff00) === 0xff00) return true
  return false
}

export async function assertSafeHost (host, lookupFn = dnsLookup) {
  if (!isValidHostname(host)) {
    throw new Error(`Invalid or blocked hostname: ${host}`)
  }
  const records = await lookupFn(host, { all: true })
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${host}`)
  }
  for (const rec of records) {
    if (!rec || isBlockedIp(rec.address)) {
      throw new Error(`Blocked SSRF IP address ${rec?.address} for ${host}`)
    }
  }
}

function parseSafeUrl (value, allowedProtocols, label) {
  if (typeof value !== 'string') throw new Error(`${label} must be a URL string`)
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`${label} is not a valid URL: ${value}`)
  }
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`${label} protocol must be one of ${allowedProtocols.join(', ')}`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain credentials`)
  }
  if (!isValidHostname(parsed.hostname)) {
    throw new Error(`${label} has invalid or blocked hostname: ${parsed.hostname}`)
  }
  return parsed
}

function clampTimeout (raw, fallback = 5000) {
  if (raw === undefined) return fallback
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    throw new Error('timeout must be a positive number')
  }
  return Math.min(Math.round(raw), 10000)
}

function normalizeCheck (raw, index, defaultHost) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`checks[${index}] must be an object`)
  }
  const id = typeof raw.id === 'string' ? raw.id : `${raw.type || 'check'}-${index + 1}`
  if (!ID_RE.test(id)) throw new Error(`Invalid check id: ${id}`)
  const type = raw.type
  const timeout = clampTimeout(raw.timeout, type === 'stun' ? 3000 : 5000)

  if (type === 'https' || type === 'http') {
    const u = parseSafeUrl(raw.url, [`${type}:`], `checks[${id}].url`)
    const method = raw.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') throw new Error(`checks[${id}].method must be GET or HEAD`)
    if (raw.expectStatus !== undefined && (!Number.isInteger(raw.expectStatus) || raw.expectStatus < 100 || raw.expectStatus > 599)) {
      throw new Error(`checks[${id}].expectStatus must be a valid HTTP status`)
    }
    if (raw.expectBody !== undefined && typeof raw.expectBody !== 'string') {
      throw new Error(`checks[${id}].expectBody must be a string`)
    }
    const minTlsDays = type === 'https' ? (raw.minTlsDays ?? 14) : null
    if (type === 'https' && (typeof minTlsDays !== 'number' || minTlsDays < 0)) {
      throw new Error(`checks[${id}].minTlsDays must be >= 0`)
    }
    return { id, type, url: raw.url, host: u.hostname, method, expectStatus: raw.expectStatus, expectBody: raw.expectBody, minTlsDays, timeout }
  }

  if (type === 'stun') {
    const host = raw.host ?? defaultHost
    if (!isValidHostname(host)) throw new Error(`checks[${id}].host is invalid: ${host}`)
    const port = raw.port ?? 3478
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`checks[${id}].port must be 1..65535`)
    return { id, type, host, port, timeout }
  }

  if (type === 'tcp') {
    const host = raw.host ?? defaultHost
    if (!isValidHostname(host)) throw new Error(`checks[${id}].host is invalid: ${host}`)
    const port = raw.port
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`checks[${id}].port must be 1..65535`)
    if (raw.sendHex !== undefined && (typeof raw.sendHex !== 'string' || !HEX_RE.test(raw.sendHex))) {
      throw new Error(`checks[${id}].sendHex must be even-length hex`)
    }
    if (raw.expectHex !== undefined && (typeof raw.expectHex !== 'string' || !HEX_RE.test(raw.expectHex))) {
      throw new Error(`checks[${id}].expectHex must be even-length hex`)
    }
    return { id, type, host, port, tls: Boolean(raw.tls), sendHex: raw.sendHex, expectHex: raw.expectHex, timeout }
  }

  if (type === 'wss' || type === 'ws') {
    const u = parseSafeUrl(raw.url, [`${type}:`], `checks[${id}].url`)
    return { id, type, url: raw.url, host: u.hostname, send: raw.send, expectMessage: raw.expectMessage, timeout }
  }

  if (type === 'dns') {
    const host = raw.host ?? defaultHost
    if (!isValidHostname(host)) throw new Error(`checks[${id}].host is invalid: ${host}`)
    const record = raw.record ?? 'A'
    if (!DNS_RECORDS.has(record)) throw new Error(`checks[${id}].record must be A, AAAA, CNAME, or TXT`)
    return { id, type, host, record, expectValue: raw.expectValue, timeout }
  }

  throw new Error(`Unsupported check type: ${type}`)
}

export function validateManifestSync (manifest, filename) {
  const base = path.basename(String(filename || ''))
  if (!base.endsWith('.json')) throw new Error(`Manifest filename must end with .json: ${base}`)
  const host = base.slice(0, -5)
  if (!isValidHostname(host)) throw new Error(`Invalid manifest hostname: ${host}`)
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Manifest must be a JSON object')
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 100) {
    throw new Error('Manifest name must be a non-empty string (<= 100 chars)')
  }
  if (typeof manifest.description !== 'string' || !manifest.description.trim() || manifest.description.length > 280) {
    throw new Error('Manifest description must be a non-empty string (<= 280 chars)')
  }
  parseSafeUrl(manifest.url, ['https:', 'http:'], 'url')
  if (manifest.issues !== undefined) {
    parseSafeUrl(manifest.issues, ['https:', 'http:'], 'issues')
  }
  let tags = []
  if (manifest.tags !== undefined) {
    if (!Array.isArray(manifest.tags) || manifest.tags.length > 6) {
      throw new Error('tags must be an array of at most 6 lowercase slugs')
    }
    tags = manifest.tags.map(t => {
      if (typeof t !== 'string' || !TAG_RE.test(t)) throw new Error(`Invalid tag slug: ${t}`)
      return t
    })
  }
  const rawChecks = manifest.checks === undefined
    ? [{ id: 'https', type: manifest.url.startsWith('http://') ? 'http' : 'https', url: manifest.url, method: 'GET', minTlsDays: 14, timeout: 5000 }]
    : manifest.checks
  if (!Array.isArray(rawChecks) || rawChecks.length < 1 || rawChecks.length > 8) {
    throw new Error('checks must be an array of 1 to 8 checks')
  }
  const seenIds = new Set()
  const checks = rawChecks.map((c, idx) => {
    const norm = normalizeCheck(c, idx, host)
    if (seenIds.has(norm.id)) throw new Error(`Duplicate check id: ${norm.id}`)
    seenIds.add(norm.id)
    return norm
  })
  return {
    host,
    name: manifest.name.trim(),
    description: manifest.description.trim(),
    url: manifest.url,
    issues: manifest.issues ?? null,
    tags,
    checks
  }
}

export async function validateManifest (manifest, filename, options = {}) {
  const normalized = validateManifestSync(manifest, filename)
  if (options.resolveDns === false) return normalized
  const lookupFn = options.lookup ?? dnsLookup
  const targets = new Set([normalized.host, new URL(normalized.url).hostname])
  for (const check of normalized.checks) {
    if (check.host) targets.add(check.host)
  }
  for (const target of targets) {
    await assertSafeHost(target, lookupFn)
  }
  return normalized
}

const defaultFs = { readdir, readFile }

export async function loadTargets (targetsDir, options = {}) {
  const fsImpl = options.fs ?? defaultFs
  const entries = await fsImpl.readdir(targetsDir)
  const files = entries.filter(f => f.endsWith('.json')).sort()
  const manifests = []
  for (const file of files) {
    const raw = JSON.parse(await fsImpl.readFile(path.join(targetsDir, file), 'utf8'))
    manifests.push(await validateManifest(raw, file, options))
  }
  return manifests
}

export const loadRegistry = loadTargets
