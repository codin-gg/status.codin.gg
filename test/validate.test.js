import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  assertSafeHost,
  isBlockedIp,
  isValidHostname,
  loadTargets,
  validateManifest,
  validateManifestSync
} from '../src/validate.js'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

test('isValidHostname accepts valid public DNS names and blocks internal or raw literals', () => {
  assert.equal(isValidHostname('codin.gg'), true)
  assert.equal(isValidHostname('finance.codin.gg'), true)
  assert.equal(isValidHostname('sub-1.api.example.org'), true)

  assert.equal(isValidHostname('localhost'), false)
  assert.equal(isValidHostname('api.localhost'), false)
  assert.equal(isValidHostname('printer.local'), false)
  assert.equal(isValidHostname('db.internal'), false)
  assert.equal(isValidHostname('127.0.0.1'), false)
  assert.equal(isValidHostname('1.1.1.1'), false)
  assert.equal(isValidHostname('::1'), false)
  assert.equal(isValidHostname('CODIN.GG'), false)
  assert.equal(isValidHostname('-bad.codin.gg'), false)
  assert.equal(isValidHostname('singlelabel'), false)
})

test('isBlockedIp blocks all private, loopback, link-local, CGNAT, multicast, and IPv4-mapped IPv6 ranges', () => {
  const blocked = [
    '0.0.0.0', '0.1.2.3',
    '10.0.0.1', '10.255.255.254',
    '100.64.0.1', '100.127.255.254',
    '127.0.0.1', '127.255.0.1',
    '169.254.169.254',
    '172.16.0.1', '172.31.255.254',
    '192.168.0.1', '192.168.255.1',
    '224.0.0.1', '239.255.255.250', '255.255.255.255',
    '::', '::1',
    'fc00::1', 'fd12:3456:789a::1',
    'fe80::1', 'febf::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.5', '::ffff:169.254.169.254',
    '0:0:0:0:0:ffff:7f00:1',
    'not-an-ip'
  ]
  for (const ip of blocked) {
    assert.equal(isBlockedIp(ip), true, `Expected ${ip} to be blocked`)
  }

  const allowed = [
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
    '100.63.255.255',
    '100.128.0.1',
    '172.15.255.255',
    '172.32.0.1',
    '2606:4700:4700::1111',
    '::ffff:93.184.216.34'
  ]
  for (const ip of allowed) {
    assert.equal(isBlockedIp(ip), false, `Expected ${ip} to be allowed`)
  }
})

test('assertSafeHost enforces DNS SSRF protection against private resolved records', async () => {
  await assertSafeHost('codin.gg', publicLookup)

  await assert.rejects(
    () => assertSafeHost('rebind.example.com', async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 }
    ]),
    /Blocked SSRF IP/
  )

  await assert.rejects(
    () => assertSafeHost('v6rebind.example.com', async () => [
      { address: '::ffff:127.0.0.1', family: 6 }
    ]),
    /Blocked SSRF IP/
  )
})

test('validateManifest normalizes omitted checks and clamps timeouts <= 10000ms', async () => {
  const minimal = await validateManifest({
    name: 'finance.codin.gg',
    description: 'Market data service',
    url: 'https://finance.codin.gg',
    issues: 'https://github.com/codin-gg/finance.codin.gg/issues',
    tags: ['codin.gg', 'finance']
  }, 'targets/finance.codin.gg.json', { lookup: publicLookup })

  assert.equal(minimal.host, 'finance.codin.gg')
  assert.equal(minimal.checks.length, 1)
  assert.deepEqual(minimal.checks[0], {
    id: 'https',
    type: 'https',
    url: 'https://finance.codin.gg',
    host: 'finance.codin.gg',
    method: 'GET',
    expectStatus: undefined,
    expectBody: undefined,
    minTlsDays: 14,
    timeout: 5000
  })

  const clamped = validateManifestSync({
    name: 'api.example.com',
    description: 'Multi check host',
    url: 'https://api.example.com',
    checks: [
      { id: 'slow', type: 'https', url: 'https://api.example.com/health', timeout: 45000 },
      { id: 'stun', type: 'stun', host: 'api.example.com', port: 3478, timeout: 25000 }
    ]
  }, 'api.example.com.json')

  assert.equal(clamped.checks[0].timeout, 10000)
  assert.equal(clamped.checks[1].timeout, 10000)
})

test('validateManifestSync rejects invalid tags, >8 checks, SSRF URLs, and filename mismatch', () => {
  assert.throws(
    () => validateManifestSync({ name: 'x', description: 'y', url: 'https://codin.gg' }, 'localhost.json'),
    /Invalid manifest hostname/
  )
  assert.throws(
    () => validateManifestSync({ name: 'x', description: 'y', url: 'http://127.0.0.1:8080' }, 'codin.gg.json'),
    /invalid or blocked hostname/
  )
  assert.throws(
    () => validateManifestSync({
      name: 'x',
      description: 'y',
      url: 'https://codin.gg',
      tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    }, 'codin.gg.json'),
    /at most 6/
  )
  assert.throws(
    () => validateManifestSync({
      name: 'x',
      description: 'y',
      url: 'https://codin.gg',
      checks: Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, type: 'dns' }))
    }, 'codin.gg.json'),
    /1 to 8 checks/
  )
})

test('loadTargets filters .json files, sorts deterministically, and validates manifests in memory', async () => {
  const virtualFiles = new Map([
    ['turn.example.com.json', JSON.stringify({
      name: 'turn.example.com',
      description: 'TURN relay',
      url: 'https://turn.example.com',
      checks: [{ id: 'stun-udp', type: 'stun', host: 'turn.example.com', port: 3478 }]
    })],
    ['README.md', '# ignored non-json file'],
    ['.DS_Store', 'ignored'],
    ['api.example.com.json', JSON.stringify({
      name: 'api.example.com',
      description: 'Core API',
      url: 'https://api.example.com'
    })]
  ])

  const memFs = {
    readdir: async () => [...virtualFiles.keys()],
    readFile: async filePath => {
      const name = path.basename(filePath)
      if (!virtualFiles.has(name)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return virtualFiles.get(name)
    }
  }

  const manifests = await loadTargets('/virtual/targets', { fs: memFs, lookup: publicLookup })
  assert.deepEqual(
    manifests.map(m => m.host),
    ['api.example.com', 'turn.example.com']
  )
  assert.equal(manifests[0].checks[0].type, 'https')
  assert.equal(manifests[1].checks[0].type, 'stun')
})
