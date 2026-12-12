import assert from 'node:assert/strict'
import test from 'node:test'
import { renderGlobalFeed, renderHostFeed } from '../src/feeds.js'

const manifest = {
  host: 'finance.codin.gg',
  name: 'finance.codin.gg',
  description: 'Market & interval data <zero-cost>',
  url: 'https://finance.codin.gg',
  issues: 'https://github.com/codin-gg/finance.codin.gg/issues'
}

const hostState = {
  status: 'down',
  incidents: [
    {
      id: 'finance.codin.gg-1700000900-down',
      host: 'finance.codin.gg',
      from: 'up',
      to: 'down',
      at: '2026-12-13T01:15:00.000Z',
      summary: 'finance.codin.gg is DOWN (https: HTTP 503 & <timeout>)',
      checks: [{ id: 'https', type: 'https', ok: false, status: 503, latencyMs: 120, error: 'HTTP 503 & <timeout>' }]
    }
  ]
}

test('renderHostFeed generates valid RFC 4287 Atom 1.0 XML with escaped entities and issue links', () => {
  const xml = renderHostFeed(manifest, hostState, '2026-12-13T01:15:00.000Z')
  assert.match(xml, /^<\?xml version="1\.0" encoding="utf-8"\?>/)
  assert.match(xml, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/)
  assert.match(xml, /<title>finance\.codin\.gg Status — status\.codin\.gg<\/title>/)
  assert.match(xml, /<subtitle>Market &amp; interval data &lt;zero-cost&gt;<\/subtitle>/)
  assert.match(xml, /<id>https:\/\/status\.codin\.gg\/feed\/finance\.codin\.gg\.xml<\/id>/)
  assert.match(xml, /<updated>2026-12-13T01:15:00\.000Z<\/updated>/)
  assert.match(xml, /<link rel="alternate" type="text\/html" href="https:\/\/status\.codin\.gg\/#finance\.codin\.gg"\/>/)
  assert.match(xml, /<link rel="self" type="application\/atom\+xml" href="https:\/\/status\.codin\.gg\/feed\/finance\.codin\.gg\.xml"\/>/)
  assert.match(xml, /<entry>/)
  assert.match(xml, /HTTP 503 &amp; &lt;timeout&gt;/)
  assert.match(xml, /https:\/\/github\.com\/codin-gg\/finance\.codin\.gg\/issues/)
})

test('renderGlobalFeed aggregates and sorts transitions across hosts', () => {
  const secondManifest = {
    host: 'codin.gg',
    name: 'codin.gg',
    description: 'Core site',
    url: 'https://codin.gg',
    issues: 'https://github.com/codin-gg/codin.gg/issues'
  }
  const telemetry = {
    updatedAt: '2026-12-13T02:00:00.000Z',
    hosts: {
      'finance.codin.gg': hostState,
      'codin.gg': {
        status: 'up',
        incidents: [
          {
            id: 'codin.gg-1700001800-up',
            host: 'codin.gg',
            from: 'down',
            to: 'up',
            at: '2026-12-13T02:00:00.000Z',
            summary: 'codin.gg recovered to operational (DOWN -> UP)',
            checks: []
          }
        ]
      }
    }
  }
  const xml = renderGlobalFeed([manifest, secondManifest], telemetry)
  assert.match(xml, /<id>https:\/\/status\.codin\.gg\/feed\/all\.xml<\/id>/)
  const firstIdx = xml.indexOf('codin.gg recovered')
  const secondIdx = xml.indexOf('finance.codin.gg is DOWN')
  assert.ok(firstIdx > 0 && secondIdx > firstIdx, 'Expected newer transition first')
})
