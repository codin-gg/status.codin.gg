const REPO_NEW_URL = 'https://github.com/codin-gg/status.codin.gg/new/main'
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const BLOCKED_HOSTS = ['.localhost', '.local', '.internal']

function el (tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue
    if (key === 'className') node.className = value
    else if (key === 'textContent') node.textContent = value
    else node.setAttribute(key, String(value))
  }
  for (const child of children) {
    if (!child) continue
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return node
}

function isValidHost (host) {
  if (!host || host.length > 253 || !HOST_RE.test(host)) return false
  if (host === 'localhost' || BLOCKED_HOSTS.some(s => host.endsWith(s))) return false
  return !/^\d+$/.test(host.split('.').at(-1))
}

function initFilters () {
  const searchInput = document.getElementById('registry-search')
  const tagButtons = [...document.querySelectorAll('[data-tag-filter]')]
  const cards = [...document.querySelectorAll('.service-card')]
  const emptyFilterMsg = document.getElementById('filter-empty')
  let activeTag = 'all'

  function applyFilter () {
    const query = (searchInput?.value || '').trim().toLowerCase()
    let shown = 0
    for (const card of cards) {
      const host = card.dataset.host || ''
      const tags = (card.dataset.tags || '').split(',').filter(Boolean)
      const text = (card.dataset.search || host).toLowerCase()
      const tagOk = activeTag === 'all' || tags.includes(activeTag)
      const queryOk = !query || text.includes(query)
      const visible = tagOk && queryOk
      card.hidden = !visible
      if (visible) shown++
    }
    if (emptyFilterMsg) emptyFilterMsg.hidden = shown > 0
  }

  searchInput?.addEventListener('input', applyFilter)
  for (const btn of tagButtons) {
    btn.addEventListener('click', () => {
      activeTag = btn.dataset.tagFilter || 'all'
      for (const b of tagButtons) {
        b.setAttribute('aria-pressed', String(b === btn))
      }
      applyFilter()
    })
  }

  document.addEventListener('keydown', ev => {
    const tag = document.activeElement?.tagName
    if (ev.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      ev.preventDefault()
      searchInput?.focus()
    }
  })
}

function initCopyButtons () {
  document.addEventListener('click', async ev => {
    const btn = ev.target.closest('[data-copy-target], [data-copy-text]')
    if (!btn) return
    const targetId = btn.getAttribute('data-copy-target')
    const text = targetId
      ? (document.getElementById(targetId)?.textContent || '')
      : (btn.getAttribute('data-copy-text') || '')
    if (!text || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(text)
      const prev = btn.textContent
      btn.textContent = 'Copied'
      setTimeout(() => { btn.textContent = prev }, 1400)
    } catch {}
  })
}

function createCheckRow (idx, onChange) {
  const removeBtn = el('button', {
    type: 'button',
    className: 'action-btn',
    'data-remove-check': 'true',
    textContent: 'Remove'
  })

  const protocolSelect = el('select', { className: 'field-select', 'data-check-field': 'type' }, [
    el('option', { value: 'https', textContent: 'HTTPS' }),
    el('option', { value: 'stun', textContent: 'STUN (UDP)' }),
    el('option', { value: 'tcp', textContent: 'TCP' }),
    el('option', { value: 'wss', textContent: 'WSS' }),
    el('option', { value: 'dns', textContent: 'DNS' })
  ])

  const idInput = el('input', {
    className: 'field-input',
    'data-check-field': 'id',
    value: `check-${idx + 1}`
  })

  const targetInput = el('input', {
    className: 'field-input',
    'data-check-field': 'target',
    placeholder: 'https://api.example.com/health'
  })

  const extraInput = el('input', {
    className: 'field-input',
    'data-check-field': 'extra',
    placeholder: '3478 or TXT or 5000'
  })

  const row = el('div', { className: 'check-item' }, [
    el('div', { className: 'check-item-head' }, [
      el('span', { textContent: `CHECK #${idx + 1}` }),
      removeBtn
    ]),
    el('div', { className: 'field-row' }, [
      el('div', { className: 'field' }, [el('label', { textContent: 'Protocol' }), protocolSelect]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Check ID' }), idInput])
    ]),
    el('div', { className: 'field-row' }, [
      el('div', { className: 'field' }, [el('label', { textContent: 'Target URL or Host' }), targetInput]),
      el('div', { className: 'field' }, [el('label', { textContent: 'Port / Record / Timeout (ms)' }), extraInput])
    ])
  ])

  removeBtn.addEventListener('click', () => {
    row.remove()
    onChange()
  })
  row.addEventListener('input', onChange)
  row.addEventListener('change', onChange)
  return row
}

function collectCustomChecks (container, fallbackHost, fallbackUrl) {
  const rows = [...container.querySelectorAll('.check-item')]
  return rows.slice(0, 8).map((row, idx) => {
    const type = row.querySelector('[data-check-field="type"]').value
    const id = row.querySelector('[data-check-field="id"]').value.trim() || `${type}-${idx + 1}`
    const target = row.querySelector('[data-check-field="target"]').value.trim()
    const extra = row.querySelector('[data-check-field="extra"]').value.trim()

    if (type === 'https') {
      return { id, type: 'https', url: target || fallbackUrl, method: 'GET', minTlsDays: 14, timeout: Math.min(Number(extra) || 5000, 10000) }
    }
    if (type === 'stun') {
      return { id, type: 'stun', host: target || fallbackHost, port: Number(extra) || 3478, timeout: 3000 }
    }
    if (type === 'tcp') {
      return { id, type: 'tcp', host: target || fallbackHost, port: Number(extra) || 443, timeout: 3000 }
    }
    if (type === 'wss') {
      return { id, type: 'wss', url: target || `wss://${fallbackHost}`, timeout: Math.min(Number(extra) || 5000, 10000) }
    }
    return { id, type: 'dns', host: target || fallbackHost, record: ['A', 'AAAA', 'CNAME', 'TXT'].includes(extra.toUpperCase()) ? extra.toUpperCase() : 'A', timeout: 5000 }
  })
}

function initPrBuilder () {
  const hostEl = document.getElementById('pr-host')
  if (!hostEl) return
  const urlEl = document.getElementById('pr-url')
  const descEl = document.getElementById('pr-desc')
  const issuesEl = document.getElementById('pr-issues')
  const tagsEl = document.getElementById('pr-tags')
  const addCheckBtn = document.getElementById('pr-add-check')
  const checksList = document.getElementById('pr-checks-list')
  const previewPath = document.getElementById('pr-preview-path')
  const previewCode = document.getElementById('pr-json-preview')
  const submitLink = document.getElementById('pr-submit-link')
  const validationEl = document.getElementById('pr-validation-msg')

  function render () {
    const rawHost = hostEl.value.trim().toLowerCase()
    const host = rawHost || 'api.example.com'
    const url = urlEl.value.trim() || `https://${host}`
    const description = descEl.value.trim() || 'Public API and real-time service endpoint'
    const issues = issuesEl.value.trim()
    const tags = tagsEl.value
      .split(',')
      .map(t => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 6)

    const manifest = {
      name: host,
      description,
      url
    }
    if (issues) manifest.issues = issues
    if (tags.length > 0) manifest.tags = tags

    const customChecks = collectCustomChecks(checksList, host, url)
    if (customChecks.length > 0) manifest.checks = customChecks

    const json = JSON.stringify(manifest, null, 2)
    previewPath.textContent = `MANIFEST // targets/${host}.json`
    previewCode.textContent = json

    const hostValid = isValidHost(host)
    let urlValid = false
    try {
      const parsed = new URL(url)
      urlValid = (parsed.protocol === 'https:' || parsed.protocol === 'http:') && isValidHost(parsed.hostname)
    } catch {}

    const filename = `targets/${host}.json`
    const message = `adds ${host}`
    submitLink.href = `${REPO_NEW_URL}?filename=${encodeURIComponent(filename)}&value=${encodeURIComponent(`${json}\n`)}&message=${encodeURIComponent(message)}`

    if (!hostValid) {
      validationEl.textContent = 'VALIDATION: Enter a valid public DNS hostname (no localhost or IP literals).'
    } else if (!urlValid) {
      validationEl.textContent = 'VALIDATION: Target URL must start with https:// or http:// on a public host.'
    } else {
      validationEl.textContent = `READY: Opens GitHub PR prefilled with targets/${host}.json`
    }
  }

  for (const elNode of [hostEl, urlEl, descEl, issuesEl, tagsEl]) {
    elNode?.addEventListener('input', render)
  }
  addCheckBtn?.addEventListener('click', () => {
    const count = checksList.querySelectorAll('.check-item').length
    if (count >= 8) return
    checksList.appendChild(createCheckRow(count, render))
    render()
  })

  render()
}

function computeSparkPoints (ticks) {
  const list = Array.isArray(ticks) ? ticks : []
  const valid = list.map(t => t?.[2]).filter(v => typeof v === 'number' && v >= 0)
  if (list.length < 2 || valid.length === 0) return '0.0,14.0 360.0,14.0'
  const min = Math.min(...valid)
  const max = Math.max(...valid)
  const span = Math.max(1, max - min)
  return list.map((t, idx) => {
    const x = (idx / (list.length - 1)) * 360
    const val = typeof t[2] === 'number' ? t[2] : max
    const norm = max === min ? 0.5 : (val - min) / span
    const y = 24 - norm * 20
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
}

async function initLiveTelemetry () {
  if (typeof fetch !== 'function') return
  const banner = document.querySelector('.banner')
  if (!banner) return

  try {
    const bucket = Math.floor(Date.now() / 60000)
    const res = await fetch(`./api/telemetry.json?t=${bucket}`, {
      cache: 'no-cache',
      headers: { Accept: 'application/json' }
    })
    if (!res.ok) return
    const telemetry = await res.json()
    if (!telemetry || typeof telemetry.hosts !== 'object' || !telemetry.updatedAt) return

    const currentTs = banner.dataset.updatedAt ? Date.parse(banner.dataset.updatedAt) : 0
    const nextTs = Date.parse(telemetry.updatedAt)
    if (!Number.isFinite(nextTs) || (Number.isFinite(currentTs) && nextTs <= currentTs)) return

    const cards = [...document.querySelectorAll('.service-card')]
    const statuses = []

    for (const card of cards) {
      const host = card.dataset.host
      const hostState = host ? telemetry.hosts[host] : null
      const status = hostState?.status || 'unknown'
      statuses.push(status)

      const pill = card.querySelector('.status-pill')
      if (pill) {
        pill.dataset.status = status
        pill.textContent = status === 'unknown' ? 'PENDING' : status.toUpperCase()
      }

      const latencyText = typeof hostState?.latencyMs === 'number' ? `${Math.round(hostState.latencyMs)} ms` : '— ms'
      const uptimeText = typeof hostState?.uptimePct === 'number' ? `${hostState.uptimePct}%` : '—%'

      const latChip = card.querySelector('[data-metric="latency"]')
      if (latChip) latChip.textContent = latencyText
      const upChip = card.querySelector('[data-metric="uptime"]')
      if (upChip) upChip.textContent = `90D ${uptimeText}`
      const tlsChip = card.querySelector('[data-metric="tls"]')
      if (tlsChip && typeof hostState?.tlsDaysRemaining === 'number') {
        tlsChip.textContent = `TLS ${hostState.tlsDaysRemaining}D`
      }

      const chartUp = card.querySelector('[data-chart-uptime]')
      if (chartUp) chartUp.textContent = uptimeText
      const chartLat = card.querySelector('[data-chart-latency]')
      if (chartLat) chartLat.textContent = latencyText

      const polyline = card.querySelector('.chart-svg polyline')
      if (polyline && Array.isArray(hostState?.ticks)) {
        polyline.setAttribute('points', computeSparkPoints(hostState.ticks))
      }
    }

    const upCount = statuses.filter(s => s === 'up').length
    const anyDown = statuses.includes('down')
    const anyDegraded = statuses.includes('degraded')
    const allUnknown = statuses.length > 0 && statuses.every(s => s === 'unknown')
    const bannerState = anyDown ? 'down' : (anyDegraded ? 'degraded' : (allUnknown ? 'unknown' : 'up'))
    const bannerText = anyDown
      ? 'SERVICE OUTAGE DETECTED'
      : (anyDegraded ? 'PARTIAL SYSTEM DEGRADATION' : (allUnknown ? 'AWAITING INITIAL TELEMETRY PROBE' : 'ALL SYSTEMS OPERATIONAL'))
    const formattedTime = telemetry.updatedAt.replace('T', ' ').replace('.000Z', ' UTC')

    banner.dataset.state = bannerState
    banner.dataset.updatedAt = telemetry.updatedAt
    const bannerTextEl = banner.querySelector('[data-banner-text]')
    if (bannerTextEl) bannerTextEl.textContent = bannerText
    const lastProbeEl = banner.querySelector('[data-last-probe]')
    if (lastProbeEl) lastProbeEl.textContent = `LAST PROBE: ${formattedTime}`

    const statOpEl = document.querySelector('[data-stat-operational]')
    if (statOpEl) statOpEl.textContent = `${upCount} / ${statuses.length}`
    const statUpdEl = document.querySelector('[data-stat-updated]')
    if (statUpdEl) statUpdEl.textContent = formattedTime
  } catch {}
}

initFilters()
initCopyButtons()
initPrBuilder()
initLiveTelemetry()
