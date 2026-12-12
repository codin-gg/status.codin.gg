const REPO_NEW_URL = 'https://github.com/codin-gg/status.codin.gg/new/main'
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const BLOCKED_HOSTS = ['.localhost', '.local', '.internal']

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
      btn.textContent = 'COPIED'
      setTimeout(() => { btn.textContent = prev }, 1400)
    } catch {}
  })
}

function createCheckRow (idx, onChange) {
  const row = document.createElement('div')
  row.className = 'check-item'
  row.innerHTML = [
    '<div class="check-item-head">',
    `  <span>CHECK #${idx + 1}</span>`,
    '  <button type="button" class="btn" data-remove-check>REMOVE</button>',
    '</div>',
    '<div class="field-row">',
    '  <div class="field"><label>Protocol</label>',
    '    <select class="field-select" data-check-field="type">',
    '      <option value="https">HTTPS</option>',
    '      <option value="stun">STUN (UDP)</option>',
    '      <option value="tcp">TCP</option>',
    '      <option value="wss">WSS</option>',
    '      <option value="dns">DNS</option>',
    '    </select>',
    '  </div>',
    '  <div class="field"><label>Check ID</label>',
    `    <input class="field-input" data-check-field="id" value="check-${idx + 1}">`,
    '  </div>',
    '</div>',
    '<div class="field-row">',
    '  <div class="field"><label>Target URL or Host</label>',
    '    <input class="field-input" data-check-field="target" placeholder="https://api.example.com/health">',
    '  </div>',
    '  <div class="field"><label>Port / Record / Timeout (ms)</label>',
    '    <input class="field-input" data-check-field="extra" placeholder="3478 or TXT or 5000">',
    '  </div>',
    '</div>'
  ].join('\n')

  row.querySelector('[data-remove-check]').addEventListener('click', () => {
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
    previewPath.textContent = `MANIFEST // registry/${host}.json`
    previewCode.textContent = json

    const hostValid = isValidHost(host)
    let urlValid = false
    try {
      const parsed = new URL(url)
      urlValid = (parsed.protocol === 'https:' || parsed.protocol === 'http:') && isValidHost(parsed.hostname)
    } catch {}

    const filename = `registry/${host}.json`
    const message = `adds ${host}`
    submitLink.href = `${REPO_NEW_URL}?filename=${encodeURIComponent(filename)}&value=${encodeURIComponent(`${json}\n`)}&message=${encodeURIComponent(message)}`

    if (!hostValid) {
      validationEl.textContent = 'VALIDATION: Enter a valid public DNS hostname (no localhost or IP literals).'
    } else if (!urlValid) {
      validationEl.textContent = 'VALIDATION: Target URL must start with https:// or http:// on a public host.'
    } else {
      validationEl.textContent = `READY: Opens GitHub PR prefilled with registry/${host}.json`
    }
  }

  for (const el of [hostEl, urlEl, descEl, issuesEl, tagsEl]) {
    el?.addEventListener('input', render)
  }
  addCheckBtn?.addEventListener('click', () => {
    const count = checksList.querySelectorAll('.check-item').length
    if (count >= 8) return
    checksList.appendChild(createCheckRow(count, render))
    render()
  })

  render()
}

initFilters()
initCopyButtons()
initPrBuilder()
