import { escapeXml } from './badges.js'

const BASE_URL = 'https://status.codin.gg'
const REPO_NEW_URL = 'https://github.com/codin-gg/status.codin.gg/new/main'

function renderUptimeStripSvg (host, days, refMs) {
  const dayMap = new Map((Array.isArray(days) ? days : []).map(d => [d[0], d]))
  const baseSec = Math.floor(refMs / 1000)
  const rects = []
  for (let i = 0; i < 90; i++) {
    const dayKey = new Date((baseSec - (89 - i) * 86400) * 1000).toISOString().slice(0, 10)
    const entry = dayMap.get(dayKey)
    let fill = '#CBD4CF'
    let tip = `${dayKey} · No probe data`
    if (entry && entry[1] > 0) {
      const [, total, up, p50, p95] = entry
      const pct = Math.round((up / total) * 10000) / 100
      fill = pct === 100 ? '#44CC11' : (pct >= 95 ? '#DFB317' : '#E05D44')
      tip = `${dayKey} · ${pct}% uptime (${up}/${total})${p50 !== null ? ` · p50 ${p50}ms` : ''}${p95 !== null ? ` · p95 ${p95}ms` : ''}`
    }
    rects.push(`<rect x="${i * 4}" y="2" width="3" height="24" fill="${fill}"><title>${escapeXml(tip)}</title></rect>`)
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
    '<line x1="0" y1="25" x2="360" y2="25" stroke="#CBD4CF" stroke-width="1"/>',
    `<polyline fill="none" stroke="#2B3331" stroke-width="1.8" points="${points}"/>`,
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
    `      <a class="ext-link" href="${escapeXml(manifest.url)}" target="_blank" rel="noopener">${escapeXml(manifest.url)} ↗</a>`,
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
    `        <a class="btn" href="/feed/${encodeURIComponent(host)}.xml">Atom Feed</a>`,
    manifest.issues ? `        <a class="btn" href="${escapeXml(manifest.issues)}" target="_blank" rel="noopener">Issue Tracker ↗</a>` : '',
    `        <a class="btn" href="/api/${encodeURIComponent(host)}.json">JSON API</a>`,
    '      </div>',
    `      <div class="snippet-row"><span>STATUS BADGE</span><code class="snippet-code" id="md-b-${safeId}">${escapeXml(badgeMd)}</code><button type="button" class="btn" data-copy-target="md-b-${safeId}">COPY</button></div>`,
    `      <div class="snippet-row"><span>SPARK BADGE</span><code class="snippet-code" id="md-s-${safeId}">${escapeXml(sparkMd)}</code><button type="button" class="btn" data-copy-target="md-s-${safeId}">COPY</button></div>`,
    `      <div class="snippet-row"><span>HTML HEAD</span><code class="snippet-code" id="md-l-${safeId}">${escapeXml(linkHtml)}</code><button type="button" class="btn" data-copy-target="md-l-${safeId}">COPY</button></div>`,
    '    </div>',
    '  </details>',
    '</article>'
  ].filter(Boolean).join('\n')
}

export function renderDashboardHtml (manifests, telemetry, options = {}) {
  const baseUrl = options.baseUrl || BASE_URL
  const refMs = telemetry?.updatedAt ? Date.parse(telemetry.updatedAt) : (options.nowMs ?? Date.now())
  const isCore = m => m.host === 'codin.gg' || m.host.endsWith('.codin.gg') || m.tags.includes('codin.gg')
  const core = manifests.filter(isCore)
  const community = manifests.filter(m => !isCore(m))
  const allTags = [...new Set(manifests.flatMap(m => m.tags))].sort()

  const statuses = manifests.map(m => telemetry?.hosts?.[m.host]?.status || 'unknown')
  const anyDown = statuses.includes('down')
  const anyDegraded = statuses.includes('degraded')
  const allUnknown = statuses.every(s => s === 'unknown')
  const bannerState = anyDown ? 'down' : (anyDegraded ? 'degraded' : (allUnknown ? 'unknown' : 'up'))
  const bannerText = anyDown
    ? 'SERVICE OUTAGE DETECTED'
    : (anyDegraded ? 'PARTIAL SYSTEM DEGRADATION' : (allUnknown ? 'AWAITING INITIAL TELEMETRY PROBE' : 'ALL SYSTEMS OPERATIONAL'))
  const updatedText = telemetry?.updatedAt ? telemetry.updatedAt.replace('T', ' ').replace('.000Z', ' UTC') : 'BOOTSTRAP PENDING'

  const sampleJson = JSON.stringify({
    name: 'api.example.com',
    description: 'Public API and real-time service endpoint',
    url: 'https://api.example.com'
  }, null, 2)
  const defaultPrHref = `${REPO_NEW_URL}?filename=${encodeURIComponent('registry/api.example.com.json')}&value=${encodeURIComponent(`${sampleJson}\n`)}&message=${encodeURIComponent('adds api.example.com')}`

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '  <title>status.codin.gg — Git-Governed Status Registry</title>',
    '  <meta name="description" content="Zero-dependency Git-governed multi-protocol status registry, 28px SVG badges, and Atom 1.0 incident syndicator.">',
    `  <link rel="status" href="${escapeXml(baseUrl)}">`,
    `  <link rel="alternate" type="application/atom+xml" title="status.codin.gg Global Incident Feed" href="${escapeXml(baseUrl)}/feed/all.xml">`,
    '  <link rel="stylesheet" href="/style.css">',
    '</head>',
    '<body>',
    '  <div class="shell">',
    '    <header class="topbar">',
    '      <a class="logo" href="/" aria-label="STATUS.CODIN.GG">',
    '        <span class="logo-prefix">status.</span>codin<span class="logo-gg">.gg<span class="particle p1"></span><span class="particle p2"></span><span class="particle p3"></span><span class="particle p4"></span></span>',
    '      </a>',
    '      <nav class="top-actions" aria-label="Primary">',
    '        <a class="btn" href="https://codin.gg">codin.gg</a>',
    '        <a class="btn" href="/feed/all.xml">Atom Feed</a>',
    '        <a class="btn" href="/api/index.json">JSON API</a>',
    '        <a class="btn btn-accent" href="#pr-builder">+ MONITOR VIA PR</a>',
    '      </nav>',
    '    </header>',
    `    <section class="banner" data-state="${bannerState}" data-updated-at="${escapeXml(telemetry?.updatedAt || '')}" aria-live="polite">`,
    `      <div class="banner-status"><span class="pulse-dot"></span><span data-banner-text>${bannerText}</span></div>`,
    `      <div class="banner-meta"><span data-last-probe>LAST PROBE: ${escapeXml(updatedText)}</span><span>HOSTS: ${manifests.length}</span></div>`,
    '    </section>',
    '    <main>',
    '      <div class="section-head"><h2 class="section-title">01 // CORE INFRASTRUCTURE (*.CODIN.GG)</h2><span class="section-sub">HTTPS · TLS · RFC 5389 STUN · TURN TCP</span></div>',
    '      <div class="cards-grid">',
    ...core.map(m => renderServiceCard(m, telemetry?.hosts?.[m.host], refMs, baseUrl)),
    '      </div>',
    '      <div class="section-head"><h2 class="section-title">02 // COMMUNITY REGISTRY &amp; SEARCH</h2><span class="section-sub">INSTANT FILTER ACROSS ALL MONITORED HOSTS</span></div>',
    '      <div class="filter-bar">',
    '        <input id="registry-search" class="search-input" type="search" placeholder="Search hostname, protocol (STUN, HTTPS, TCP), or tag..." aria-label="Search monitored services">',
    '        <div class="tag-pills" role="group" aria-label="Tag filters">',
    '          <button type="button" class="tag-pill" data-tag-filter="all" aria-pressed="true">ALL</button>',
    ...allTags.map(tag => `          <button type="button" class="tag-pill" data-tag-filter="${escapeXml(tag)}" aria-pressed="false">#${escapeXml(tag)}</button>`),
    '        </div>',
    '      </div>',
    '      <div class="cards-grid">',
    ...(community.length > 0
      ? community.map(m => renderServiceCard(m, telemetry?.hosts?.[m.host], refMs, baseUrl))
      : ['        <div class="empty-card">No external community manifests registered yet. Submit a 1-file JSON manifest below to add your domain with 15-minute multi-protocol telemetry, 28px README badges, and an Atom incident feed.</div>']),
    '        <div id="filter-empty" class="empty-card" hidden>No monitored hosts match the active search or tag filter.</div>',
    '      </div>',
    '      <section id="pr-builder" class="builder-section">',
    '        <span class="builder-kicker">GIT-GOVERNED REGISTRY</span>',
    '        <h2 class="builder-title">YOUR MONITOR IS A PULL REQUEST</h2>',
    '        <p class="builder-lead">Add registry/&lt;hostname&gt;.json via Pull Request. CI automatically probes your endpoints, verifies TLS &amp; SSRF rules, checks &lt;link rel=&quot;status&quot;&gt;, and posts a review table.</p>',
    '        <div class="builder-grid">',
    '          <div>',
    '            <div class="step-group">',
    '              <div class="step-heading">01 // HOSTNAME</div>',
    '              <div class="field"><label for="pr-host">Public DNS Hostname</label><input id="pr-host" class="field-input" placeholder="api.example.com" autocomplete="off"></div>',
    '            </div>',
    '            <div class="step-group">',
    '              <div class="step-heading">02 // URL &amp; DESCRIPTION</div>',
    '              <div class="field"><label for="pr-url">Primary URL</label><input id="pr-url" class="field-input" placeholder="https://api.example.com" autocomplete="off"></div>',
    '              <div class="field"><label for="pr-desc">Service Description</label><input id="pr-desc" class="field-input" placeholder="Public API and real-time service endpoint" autocomplete="off"></div>',
    '            </div>',
    '            <div class="step-group">',
    '              <div class="step-heading">03 // ISSUE TRACKER &amp; TAGS</div>',
    '              <div class="field-row">',
    '                <div class="field"><label for="pr-issues">Issue Tracker URL (Optional)</label><input id="pr-issues" class="field-input" placeholder="https://github.com/org/repo/issues"></div>',
    '                <div class="field"><label for="pr-tags">Tags (Comma-separated, max 6)</label><input id="pr-tags" class="field-input" placeholder="api, web, webrtc"></div>',
    '              </div>',
    '              <details>',
    '                <summary class="step-heading" style="cursor:pointer;margin-top:8px">+ Configure protocol checks (HTTPS, STUN, TCP, WSS, DNS)</summary>',
    '                <div id="pr-checks-list" class="checks-list"></div>',
    '                <button type="button" id="pr-add-check" class="btn">+ ADD PROTOCOL CHECK</button>',
    '              </details>',
    '            </div>',
    '          </div>',
    '          <div class="preview-panel">',
    '            <div class="preview-head"><span id="pr-preview-path">MANIFEST // registry/api.example.com.json</span><span>ES2025 SCHEMA</span></div>',
    `            <pre class="preview-pre"><code id="pr-json-preview">${escapeXml(sampleJson)}</code></pre>`,
    '            <div class="preview-actions">',
    '              <button type="button" id="pr-copy-json" class="btn" data-copy-target="pr-json-preview">COPY JSON</button>',
    `              <a id="pr-submit-link" class="btn btn-accent" href="${escapeXml(defaultPrHref)}" target="_blank" rel="noopener">SUBMIT VIA PULL REQUEST -&gt;</a>`,
    '            </div>',
    '            <p id="pr-validation-msg" class="validation-msg">READY: Opens GitHub PR prefilled with registry/api.example.com.json</p>',
    '          </div>',
    '        </div>',
    '      </section>',
    '    </main>',
    '    <footer class="footer">',
    '      <span>STATUS.CODIN.GG · ZERO-DEPENDENCY GIT-GOVERNED TELEMETRY</span>',
    '      <span><a href="https://github.com/codin-gg/status.codin.gg">GitHub Repository ↗</a> · <a href="/feed/all.xml">Atom 1.0</a></span>',
    '    </footer>',
    '  </div>',
    '  <script type="module" src="/app.js"></script>',
    '</body>',
    '</html>\n'
  ].join('\n')
}
