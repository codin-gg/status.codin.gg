import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import dgram from 'node:dgram'
import http from 'node:http'
import net from 'node:net'
import test from 'node:test'
import tls from 'node:tls'
import { hasStatusBacklink, inspectTls, runPool, runProbe } from '../src/probes.js'

const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgjC7tZSpJHIApC/TC
8Xx5EEY+1ksupixzoQ0o8LXu72yhRANCAARTG28H3o6MLdhKBNd5zt6zqaE5GDGb
yX8fb5MnvRQ4J2F19RzQj1oWMQ3/qH+q0pKUCXvqyM3LaQBssZZ1bzMX
-----END PRIVATE KEY-----`

const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIBrTCCAVOgAwIBAgIUGkbdBEjg4iMxda2XCK7HbwtmAsMwCgYIKoZIzj0EAwIw
LDEWMBQGA1UECgwNQ29kaW4gVGVzdCBDQTESMBAGA1UEAwwJbG9jYWxob3N0MB4X
DTI2MTIxMjIzMTExNFoXDTM2MTIwOTIzMTExNFowLDEWMBQGA1UECgwNQ29kaW4g
VGVzdCBDQTESMBAGA1UEAwwJbG9jYWxob3N0MFkwEwYHKoZIzj0CAQYIKoZIzj0D
AQcDQgAEUxtvB96OjC3YSgTXec7es6mhORgxm8l/H2+TJ70UOCdhdfUc0I9aFjEN
/6h/qtKSlAl76sjNy2kAbLGWdW8zF6NTMFEwHQYDVR0OBBYEFHWoVOj2n2dtRmuX
ULN+jg92dgmXMB8GA1UdIwQYMBaAFHWoVOj2n2dtRmuXULN+jg92dgmXMA8GA1Ud
EwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIgc94FB7f4NImnyT5vFIzjpYEU
8g1l2krGhucU0UQWQlcCIQDEg5O8CTE9BeKgkcsPETaLcVcPXJb3ieLCLnRwcBh+
gA==
-----END CERTIFICATE-----`

test('hasStatusBacklink detects <link rel="status" href="https://status.codin.gg"> variations', () => {
  assert.equal(hasStatusBacklink('<head><link rel="status" href="https://status.codin.gg"></head>'), true)
  assert.equal(hasStatusBacklink("<link href='https://status.codin.gg/#codin.gg' rel='status'>"), true)
  assert.equal(hasStatusBacklink('<link rel=status href=https://status.codin.gg>'), true)
  assert.equal(hasStatusBacklink('<link rel="stylesheet" href="https://status.codin.gg/style.css">'), false)
  assert.equal(hasStatusBacklink('<link rel="status" href="https://status.codin.gg.evil.test">'), false)
})

test('HTTP & HTTPS probes check status, body, backlink, and TLS certificate expiry', async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<!doctype html><link rel="status" href="https://status.codin.gg"><p>PONG_OK</p>')
      return
    }
    res.writeHead(503, { 'content-type': 'text/plain' })
    res.end('maintenance')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()

  const okRes = await runProbe({
    id: 'http-ok',
    type: 'http',
    url: `http://127.0.0.1:${port}/ok`,
    expectStatus: 200,
    expectBody: 'PONG_OK',
    timeout: 2000
  })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.status, 200)
  assert.equal(okRes.linkStatusFound, true)
  assert.equal(typeof okRes.latencyMs, 'number')

  const failRes = await runProbe({
    id: 'http-503',
    type: 'http',
    url: `http://127.0.0.1:${port}/down`,
    timeout: 2000
  })
  assert.equal(failRes.ok, false)
  assert.equal(failRes.status, 503)

  const degradedTls = await runProbe({
    id: 'https-expiring',
    type: 'https',
    url: 'https://example.codin.gg',
    minTlsDays: 14,
    timeout: 2000
  }, {
    fetch: async () => new Response('<link rel="status" href="https://status.codin.gg">', {
      status: 200,
      headers: { 'content-type': 'text/html' }
    }),
    inspectTls: async () => ({ tlsDaysRemaining: 5, tlsIssuer: "Let's Encrypt", error: null })
  })
  assert.equal(degradedTls.ok, false)
  assert.equal(degradedTls.degraded, true)
  assert.equal(degradedTls.tlsDaysRemaining, 5)
  assert.equal(degradedTls.tlsIssuer, "Let's Encrypt")
  assert.equal(degradedTls.linkStatusFound, true)
})

test('inspectTls extracts peer certificate expiry and issuer over ephemeral node:tls socket', async t => {
  const server = tls.createServer({ key: TEST_KEY, cert: TEST_CERT }, socket => {
    socket.end('ok')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()

  const info = await inspectTls('127.0.0.1', port, 2000, {
    rejectUnauthorized: false,
    now: Date.parse('2027-01-01T00:00:00Z')
  })
  assert.equal(info.error, null)
  assert.equal(info.tlsIssuer, 'Codin Test CA')
  assert.ok(info.tlsDaysRemaining > 3000)
})

test('STUN UDP probe validates RFC 5389 20-byte Binding Success Response and transaction ID', async t => {
  const udp = dgram.createSocket('udp4')
  let corruptMode = false
  udp.on('message', (msg, rinfo) => {
    if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001) return
    const res = Buffer.alloc(20)
    res.writeUInt16BE(corruptMode ? 0x0111 : 0x0101, 0)
    res.writeUInt16BE(0x0000, 2)
    res.writeUInt32BE(0x2112a442, 4)
    msg.subarray(8, 20).copy(res, 8)
    udp.send(res, rinfo.port, rinfo.address)
  })
  await new Promise(resolve => udp.bind(0, '127.0.0.1', resolve))
  t.after(() => udp.close())
  const { port } = udp.address()

  const ok = await runProbe({ id: 'stun', type: 'stun', host: '127.0.0.1', port, timeout: 1500 })
  assert.equal(ok.ok, true)
  assert.equal(ok.status, '0x0101')

  corruptMode = true
  const bad = await runProbe({ id: 'stun-bad', type: 'stun', host: '127.0.0.1', port, timeout: 1500 })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /Invalid STUN/)
})

test('TCP probe verifies plain and TLS sockets plus optional hex payload exchange', async t => {
  const tcpServer = net.createServer(socket => {
    socket.once('data', data => {
      if (data.toString('utf8') === 'PING') socket.write('PONG!')
      else socket.write('ERR')
    })
  })
  await new Promise(resolve => tcpServer.listen(0, '127.0.0.1', resolve))
  t.after(() => tcpServer.close())
  const { port } = tcpServer.address()

  const plain = await runProbe({ id: 'tcp-conn', type: 'tcp', host: '127.0.0.1', port, timeout: 1500 })
  assert.equal(plain.ok, true)

  const hexOk = await runProbe({
    id: 'tcp-hex',
    type: 'tcp',
    host: '127.0.0.1',
    port,
    sendHex: Buffer.from('PING').toString('hex'),
    expectHex: Buffer.from('PONG').toString('hex'),
    timeout: 1500
  })
  assert.equal(hexOk.ok, true)

  const tlsServer = tls.createServer({ key: TEST_KEY, cert: TEST_CERT }, socket => socket.end())
  await new Promise(resolve => tlsServer.listen(0, '127.0.0.1', resolve))
  t.after(() => tlsServer.close())
  const tlsRes = await runProbe({
    id: 'tcp-tls',
    type: 'tcp',
    host: '127.0.0.1',
    port: tlsServer.address().port,
    tls: true,
    timeout: 1500
  }, { rejectUnauthorized: false })
  assert.equal(tlsRes.ok, true)
})

test('WebSocket probe connects over ephemeral RFC 6455 server and matches message', async t => {
  const server = http.createServer()
  server.on('upgrade', (req, socket) => {
    const accept = crypto
      .createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    )
    socket.on('data', frame => {
      if ((frame[0] & 0x0f) === 0x08) {
        socket.end()
        return
      }
      const masked = (frame[1] & 0x80) !== 0
      const len = frame[1] & 0x7f
      const offset = masked ? 6 : 2
      const payload = Buffer.alloc(len)
      for (let i = 0; i < len; i++) {
        payload[i] = masked ? frame[offset + i] ^ frame[2 + (i % 4)] : frame[offset + i]
      }
      const reply = Buffer.from(`ECHO:${payload.toString('utf8')}`)
      socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()

  const wsOpen = await runProbe({ id: 'ws-open', type: 'ws', url: `ws://127.0.0.1:${port}`, timeout: 2000 })
  assert.equal(wsOpen.ok, true)

  const wsEcho = await runProbe({
    id: 'ws-echo',
    type: 'ws',
    url: `ws://127.0.0.1:${port}`,
    send: 'hello',
    expectMessage: 'ECHO:hello',
    timeout: 2000
  })
  assert.equal(wsEcho.ok, true)
  assert.equal(wsEcho.status, 'matched')
})

test('DNS probe resolves records and asserts expectValue deterministically', async () => {
  const ok = await runProbe(
    { id: 'dns-txt', type: 'dns', host: 'codin.gg', record: 'TXT', expectValue: 'spf1' },
    { resolveDns: async () => [['v=spf1 include:_spf.google.com ~all']] }
  )
  assert.equal(ok.ok, true)

  const miss = await runProbe(
    { id: 'dns-miss', type: 'dns', host: 'codin.gg', record: 'A', expectValue: '1.2.3.4' },
    { resolveDns: async () => ['93.184.216.34'] }
  )
  assert.equal(miss.ok, false)
})

test('runPool bounds concurrency and preserves task order', async () => {
  let active = 0
  let maxActive = 0
  const tasks = Array.from({ length: 10 }, (_, i) => async () => {
    active++
    maxActive = Math.max(maxActive, active)
    await new Promise(resolve => setTimeout(resolve, 10))
    active--
    return i * 2
  })
  const out = await runPool(tasks, 3)
  assert.equal(maxActive <= 3, true)
  assert.deepEqual(out, [0, 2, 4, 6, 8, 10, 12, 14, 16, 18])
})
