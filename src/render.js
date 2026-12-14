import { escapeXml } from './badges.js'

const BASE_URL = 'https://status.codin.gg'
const REPO_NEW_URL = 'https://github.com/codin-gg/status.codin.gg/new/main'
const CSP_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'"

function renderUptimeStripSvg (host, days, refMs) {
  const dayMap = new Map((Array.isArray(days) ? days : []).map(d => [d[0], d]))
  const baseSec = Math.floor(refMs / 1000)
  const rects = []
  for (let i = 0; i < 90; i++) {
    const dayKey = new Date((baseSec - (89 - i) * 86400) * 1000).toISOString().slice(0, 10)
    const entry = dayMap.get(dayKey)
    let stateClass = 'bar-empty'
    let tip = `${dayKey} · No probe data`
    if (entry && entry[1] > 0) {
      const [, total, up, p50, p95] = entry
      const pct = Math.round((up / total) * 10000) / 100
      stateClass = pct === 100 ? 'bar-up' : (pct >= 95 ? 'bar-degraded' : 'bar-down')
      tip = `${dayKey} · ${pct}% uptime (${up}/${total})${p50 !== null ? ` · p50 ${p50}ms` : ''}${p95 !== null ? ` · p95 ${p95}ms` : ''}`
    }
    rects.push(`<rect class="${stateClass}" x="${i * 4}" y="2" width="3" height="24"><title>${escapeXml(tip)}</title></rect>`)
  }
  return `<svg class="chart-svg" viewBox="0 0 360 28" preserveAspectRatio="none" role="img" aria-label="${escapeXml(host)} 90-day uptime">${rects.join('')}</svg>`
}

function renderLatencySparkSvg (host, ticks) {
  const list = Array.isArray(ticks) ? ticks : []
  const valid = list.map(t => t?.[2]).filter(v => typeof v === 'number' && v >= 0)
  let points = '0.0,14.0 360.0,14.0'
  if (list.length >= 2 && valid.length > 0) {
    const min = Math.min(...valid)
    const max = Math.max(...valid)
    const span = Math.max(1, max - min)
    points = list.map((t, idx) => {
      const x = (idx / (list.length - 1)) * 360
      const val = typeof t[2] === 'number' ? t[2] : max
      const norm = max === min ? 0.5 : (val - min) / span
      const y = 24 - norm * 20
      return `${x.toFixed(1)},${y.toFixed(1)}`
    }).join(' ')
  }
  return [
    `<svg class="chart-svg" viewBox="0 0 360 28" preserveAspectRatio="none" role="img" aria-label="${escapeXml(host)} 7-day latency sparkline">`,
    '<line class="spark-axis" x1="0" y1="25" x2="360" y2="25" stroke-width="1"/>',
    `<polyline class="spark-line" fill="none" stroke-width="1.6" points="${points}"/>`,
    '</svg>'
  ].join('')
}

function renderServiceCard (manifest, hostState, refMs, baseUrl) {
  const host = manifest.host
  const status = hostState?.status || 'unknown'
  const statusLabel = status === 'unknown' ? 'PENDING' : status.toUpperCase()
  const latencyText = typeof hostState?.latencyMs === 'number' ? `${Math.round(hostState.latencyMs)} ms` : '— ms'
  const uptimeText = typeof hostState?.uptimePct === 'number' ? `${hostState.uptimePct}%` : '—%'
  const tlsDays = hostState?.tlsDaysRemaining
  const protocols = [...new Set(manifest.checks.map(c => c.type.toUpperCase()))]
  const safeId = host.replace(/[^a-z0-9]/gi, '-')
  const badgeMd = `[![status](${baseUrl}/badge/${host}.svg)](${baseUrl}/#${host})`
  const sparkMd = `[![uptime](${baseUrl}/badge/${host}-spark.svg)](${baseUrl}/#${host})`
  const linkHtml = `<link rel="status" href="${baseUrl}">`
  const searchBlob = [host, manifest.name, manifest.description, ...manifest.tags, ...protocols].join(' ')

  return [
    `<article class="service-card" id="${escapeXml(host)}" data-host="${escapeXml(host)}" data-tags="${escapeXml(manifest.tags.join(','))}" data-search="${escapeXml(searchBlob)}">`,
    '  <div class="card-top">',
    '    <div class="card-title-group">',
    `      <a class="host-link" href="#${escapeXml(host)}">${escapeXml(host)}</a>`,
    `      <span class="status-pill" data-status="${escapeXml(status)}">${escapeXml(statusLabel)}</span>`,
    `      <a class="ext-link" href="${escapeXml(manifest.url)}" target="_blank" rel="noopener noreferrer">${escapeXml(manifest.url)} ↗</a>`,
    '    </div>',
    '    <div class="card-metrics">',
    `      <span class="metric-chip" data-metric="latency">${escapeXml(latencyText)}</span>`,
    `      <span class="metric-chip" data-metric="uptime">90D ${escapeXml(uptimeText)}</span>`,
    tlsDays !== null && tlsDays !== undefined ? `      <span class="metric-chip" data-metric="tls">TLS ${tlsDays}D</span>` : '',
    '    </div>',
    '  </div>',
    `  <p class="card-desc">${escapeXml(manifest.description)}</p>`,
    '  <div class="chip-row">',
    ...protocols.map(p => `    <span class="proto-chip">${escapeXml(p)}</span>`),
    ...manifest.tags.map(t => `    <span class="metric-chip">#${escapeXml(t)}</span>`),
    '  </div>',
    '  <div class="charts-row">',
    '    <div class="chart-box">',
    `      <div class="chart-label"><span>90-DAY UPTIME</span><span data-chart-uptime>${escapeXml(uptimeText)}</span></div>`,
    `      ${renderUptimeStripSvg(host, hostState?.days, refMs)}`,
    '    </div>',
    '    <div class="chart-box">',
    `      <div class="chart-label"><span>7-DAY LATENCY (15M)</span><span data-chart-latency>${escapeXml(latencyText)}</span></div>`,
    `      ${renderLatencySparkSvg(host, hostState?.ticks)}`,
    '    </div>',
    '  </div>',
    '  <details class="embed-drawer">',
    '    <summary>Quick Actions · Badges, Atom Feed &amp; API</summary>',
    '    <div class="drawer-body">',
    '      <div class="quick-links">',
    `        <a class="action-btn" href="./feed/${encodeURIComponent(host)}.xml">Atom Feed</a>`,
    manifest.issues ? `        <a class="action-btn" href="${escapeXml(manifest.issues)}" target="_blank" rel="noopener noreferrer">Issue Tracker ↗</a>` : '',
    `        <a class="action-btn" href="./api/${encodeURIComponent(host)}.json">JSON API</a>`,
    '      </div>',
    `      <div class="snippet-row"><span class="snippet-label">STATUS BADGE</span><code class="snippet-code" id="md-b-${safeId}">${escapeXml(badgeMd)}</code><button type="button" class="action-btn" data-copy-target="md-b-${safeId}">Copy</button></div>`,
    `      <div class="snippet-row"><span class="snippet-label">SPARK BADGE</span><code class="snippet-code" id="md-s-${safeId}">${escapeXml(sparkMd)}</code><button type="button" class="action-btn" data-copy-target="md-s-${safeId}">Copy</button></div>`,
    `      <div class="snippet-row"><span class="snippet-label">HTML HEAD</span><code class="snippet-code" id="md-l-${safeId}">${escapeXml(linkHtml)}</code><button type="button" class="action-btn" data-copy-target="md-l-${safeId}">Copy</button></div>`,
    '    </div>',
    '  </details>',
    '</article>'
  ].filter(Boolean).join('\n')
}

export function renderDashboardHtml (manifests, telemetry, options = {}) {
  const baseUrl = (options.baseUrl || BASE_URL).replace(/\/+$/, '')
  const refMs = telemetry?.updatedAt ? Date.parse(telemetry.updatedAt) : (options.nowMs ?? Date.now())
  const isCore = m => m.host === 'codin.gg' || m.host.endsWith('.codin.gg') || m.tags.includes('codin.gg')
  const core = manifests.filter(isCore)
  const community = manifests.filter(m => !isCore(m))
  const allTags = [...new Set(manifests.flatMap(m => m.tags))].sort()

  const statuses = manifests.map(m => telemetry?.hosts?.[m.host]?.status || 'unknown')
  const upCount = statuses.filter(s => s === 'up').length
  const anyDown = statuses.includes('down')
  const anyDegraded = statuses.includes('degraded')
  const allUnknown = statuses.every(s => s === 'unknown')
  const bannerState = anyDown ? 'down' : (anyDegraded ? 'degraded' : (allUnknown ? 'unknown' : 'up'))
  const bannerText = anyDown
    ? 'SERVICE OUTAGE DETECTED'
    : (anyDegraded ? 'PARTIAL SYSTEM DEGRADATION' : (allUnknown ? 'AWAITING INITIAL TELEMETRY PROBE' : 'ALL SYSTEMS OPERATIONAL'))
  const updatedText = telemetry?.updatedAt ? telemetry.updatedAt.replace('T', ' ').replace('.000Z', ' UTC') : 'BOOTSTRAP PENDING'
  const canonicalUrl = `${baseUrl}/`

  const sampleJson = JSON.stringify({
    name: 'api.example.com',
    description: 'Public API and real-time service endpoint',
    url: 'https://api.example.com'
  }, null, 2)
  const defaultPrHref = `${REPO_NEW_URL}?filename=${encodeURIComponent('targets/api.example.com.json')}&value=${encodeURIComponent(`${sampleJson}\n`)}&message=${encodeURIComponent('adds api.example.com')}`

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <meta http-equiv="Content-Security-Policy" content="${CSP_POLICY}">`,
    '  <title>status.codin.gg — Multi-Protocol Status &amp; Telemetry Registry</title>',
    '  <meta name="description" content="Zero-dependency Git-governed multi-protocol status registry, 90-day SVG uptime telemetry, 28px badges, and Atom 1.0 incident feeds.">',
    '  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">',
    '  <meta name="theme-color" content="#fafafa" media="(prefers-color-scheme: light)">',
    '  <meta name="theme-color" content="#09090b" media="(prefers-color-scheme: dark)">',
    `  <link rel="canonical" href="${escapeXml(canonicalUrl)}">`,
    '  <meta property="og:site_name" content="codin.gg">',
    '  <meta property="og:title" content="status.codin.gg — Multi-Protocol Status &amp; Telemetry Registry">',
    '  <meta property="og:description" content="Git-governed 15-minute HTTPS, TLS, STUN, TCP, WSS, and DNS probes with 90-day SVG telemetry and Atom 1.0 incident feeds.">',
    `  <meta property="og:url" content="${escapeXml(canonicalUrl)}">`,
    '  <meta property="og:type" content="website">',
    '  <meta property="og:locale" content="en_US">',
    '  <meta name="twitter:card" content="summary">',
    '  <meta name="twitter:title" content="status.codin.gg — Multi-Protocol Status &amp; Telemetry Registry">',
    '  <meta name="twitter:description" content="Git-governed 15-minute HTTPS, TLS, STUN, TCP, WSS, and DNS probes with 90-day SVG telemetry and Atom 1.0 incident feeds.">',
    '  <link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    '  <link rel="alternate icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    `  <link rel="status" href="${escapeXml(baseUrl)}">`,
    `  <link rel="alternate" type="application/atom+xml" title="status.codin.gg — Global Incident Feed" href="${escapeXml(baseUrl)}/feed/all.xml">`,
    '  <link rel="stylesheet" href="./style.css">',
    '  <script type="module" src="./app.js"></script>',
    '</head>',
    '<body>',
    '  <header class="site-header">',
    '    <div class="container header-grid">',
    '      <div class="brand-block">',
    '        <div class="eyebrow">',
    '          <img class="brand-logo" src="/favicon.svg" alt="codin.gg logo" width="20" height="20">',
    '          <a class="brand-mark" href="https://codin.gg">CODIN.GG</a>',
    '          <span class="sep">/</span>',
    '          <span class="mono">MULTI-PROTOCOL STATUS &amp; TELEMETRY</span>',
    '        </div>',
    '        <h1>status.codin.gg</h1>',
    '        <p class="subtitle">Git-governed 15-minute uptime probes across HTTPS, TLS expiry, RFC 5389 STUN, TCP, WebSocket, and DNS.</p>',
    '      </div>',
    '      <div class="meta-block">',
    '        <div class="stat-row">',
    '          <span class="stat-label">HOSTS</span>',
    `          <span id="stat-hosts" class="stat-value mono">${manifests.length}</span>`,
    '        </div>',
    '        <div class="stat-row">',
    '          <span class="stat-label">OPERATIONAL</span>',
    `          <span id="stat-operational" class="stat-value mono" data-stat-operational>${upCount} / ${manifests.length}</span>`,
    '        </div>',
    '        <div class="stat-row">',
    '          <span class="stat-label">LAST PROBE</span>',
    `          <span id="stat-updated" class="stat-value mono" data-stat-updated>${escapeXml(updatedText)}</span>`,
    '        </div>',
    '        <div class="header-links">',
    '          <a class="pill-link" href="./feed/all.xml">Atom /feed/all.xml</a>',
    '          <a class="pill-link" href="./api/index.json">API</a>',
    '          <a class="pill-link" href="#pr-builder">+ Monitor via PR</a>',
    '          <a class="pill-link" href="https://github.com/codin-gg/status.codin.gg" target="_blank" rel="noopener noreferrer">GitHub</a>',
    '        </div>',
    '      </div>',
    '    </div>',
    '  </header>',
    '  <main class="container">',
    `    <section class="banner" data-state="${bannerState}" data-updated-at="${escapeXml(telemetry?.updatedAt || '')}" aria-live="polite">`,
    `      <div class="banner-status"><span class="pulse-dot"></span><span data-banner-text>${bannerText}</span></div>`,
    `      <div class="banner-meta"><span data-last-probe>LAST PROBE: ${escapeXml(updatedText)}</span><span>HOSTS: ${manifests.length}</span></div>`,
    '    </section>',
    '    <section class="toolbar" aria-label="Search and Tag Filters">',
    '      <div class="filter-controls">',
    '        <label class="sr-only" for="registry-search">Search monitored services</label>',
    '        <input id="registry-search" class="search-input" type="search" placeholder="Press / to filter hostname, protocol (STUN, HTTPS, TCP), or tag...">',
    '      </div>',
    '      <div class="tag-pills" role="group" aria-label="Tag filters">',
    '        <button type="button" class="tag-pill" data-tag-filter="all" aria-pressed="true">All</button>',
    ...allTags.map(tag => `        <button type="button" class="tag-pill" data-tag-filter="${escapeXml(tag)}" aria-pressed="false">#${escapeXml(tag)}</button>`),
    '      </div>',
    '    </section>',
    '    <div class="section-head"><h2 class="section-title">01 // CORE INFRASTRUCTURE (*.CODIN.GG)</h2><span class="section-sub">HTTPS · TLS · RFC 5389 STUN · TURN TCP</span></div>',
    '    <div class="cards-grid">',
    ...core.map(m => renderServiceCard(m, telemetry?.hosts?.[m.host], refMs, baseUrl)),
    '    </div>',
    '    <div class="section-head"><h2 class="section-title">02 // COMMUNITY TARGETS</h2><span class="section-sub">EXTERNAL ENDPOINTS MONITORED VIA PULL REQUEST</span></div>',
    '    <div class="cards-grid">',
    ...(community.length > 0
      ? community.map(m => renderServiceCard(m, telemetry?.hosts?.[m.host], refMs, baseUrl))
      : ['      <div class="empty-card">No external community manifests registered yet. Submit a 1-file JSON manifest below to add your domain with 15-minute multi-protocol telemetry, 28px README badges, and an Atom incident feed.</div>']),
    '      <div id="filter-empty" class="empty-card" hidden>No monitored hosts match the active search or tag filter.</div>',
    '    </div>',
    '    <section id="pr-builder" class="builder-section">',
    '      <span class="builder-kicker">GIT-GOVERNED TARGETS</span>',
    '      <h2 class="builder-title">YOUR MONITOR IS A PULL REQUEST</h2>',
    '      <p class="builder-lead">Add targets/&lt;hostname&gt;.json via Pull Request. CI automatically probes your endpoints, verifies TLS &amp; SSRF rules, checks &lt;link rel=&quot;status&quot;&gt;, and posts a review table.</p>',
    '      <div class="builder-grid">',
    '        <div>',
    '          <div class="step-group">',
    '            <div class="step-heading">01 // HOSTNAME</div>',
    '            <div class="field"><label for="pr-host">Public DNS Hostname</label><input id="pr-host" class="field-input" placeholder="api.example.com" autocomplete="off"></div>',
    '          </div>',
    '          <div class="step-group">',
    '            <div class="step-heading">02 // URL &amp; DESCRIPTION</div>',
    '            <div class="field"><label for="pr-url">Primary URL</label><input id="pr-url" class="field-input" placeholder="https://api.example.com" autocomplete="off"></div>',
    '            <div class="field"><label for="pr-desc">Service Description</label><input id="pr-desc" class="field-input" placeholder="Public API and real-time service endpoint" autocomplete="off"></div>',
    '          </div>',
    '          <div class="step-group">',
    '            <div class="step-heading">03 // ISSUE TRACKER &amp; TAGS</div>',
    '            <div class="field-row">',
    '              <div class="field"><label for="pr-issues">Issue Tracker URL (Optional)</label><input id="pr-issues" class="field-input" placeholder="https://github.com/org/repo/issues"></div>',
    '              <div class="field"><label for="pr-tags">Tags (Comma-separated, max 6)</label><input id="pr-tags" class="field-input" placeholder="api, web, webrtc"></div>',
    '            </div>',
    '            <details class="checks-drawer">',
    '              <summary class="step-heading step-summary">+ Configure protocol checks (HTTPS, STUN, TCP, WSS, DNS)</summary>',
    '              <div id="pr-checks-list" class="checks-list"></div>',
    '              <button type="button" id="pr-add-check" class="action-btn">+ Add Protocol Check</button>',
    '            </details>',
    '          </div>',
    '        </div>',
    '        <div class="preview-panel">',
    '          <div class="preview-head"><span id="pr-preview-path">MANIFEST // targets/api.example.com.json</span><span>ES2025 SCHEMA</span></div>',
    `          <pre class="preview-pre"><code id="pr-json-preview">${escapeXml(sampleJson)}</code></pre>`,
    '          <div class="preview-actions">',
    '            <button type="button" id="pr-copy-json" class="action-btn" data-copy-target="pr-json-preview">Copy JSON</button>',
    `            <a id="pr-submit-link" class="action-btn action-btn-primary" href="${escapeXml(defaultPrHref)}" target="_blank" rel="noopener noreferrer">Submit via Pull Request -&gt;</a>`,
    '          </div>',
    '          <p id="pr-validation-msg" class="validation-msg">READY: Opens GitHub PR prefilled with targets/api.example.com.json</p>',
    '        </div>',
    '      </div>',
    '    </section>',
    '  </main>',
    '  <footer class="site-footer">',
    '    <div class="container footer-inner">',
    '      <span>Zero database · Zero tracking · Multi-protocol probes (HTTPS, STUN, TCP, WSS, DNS) · Shortcut: <kbd>/</kbd> search</span>',
    '      <span class="mono"><a class="brand-mark" href="https://github.com/codin-gg/status.codin.gg" target="_blank" rel="noopener noreferrer">Monitor a service via PR on GitHub</a></span>',
    '    </div>',
    '  </footer>',
    '</body>',
    '</html>\n'
  ].join('\n')
}
