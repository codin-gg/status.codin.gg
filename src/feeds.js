import { escapeXml } from './badges.js'

export const DEFAULT_BASE_URL = 'https://status.codin.gg'

function renderIncidentEntry (incident, manifest, baseUrl) {
  const hostUrl = `${baseUrl}/#${encodeURIComponent(incident.host)}`
  const issuesUrl = manifest?.issues || null
  const title = `[${String(incident.to).toUpperCase()}] ${incident.summary}`
  const checkLines = (Array.isArray(incident.checks) ? incident.checks : [])
    .map(c => `${c.id} (${c.type}): ${c.ok ? 'OK' : (c.error || 'FAILED')}${typeof c.latencyMs === 'number' ? ` [${c.latencyMs}ms]` : ''}`)
  const textSummary = [
    incident.summary,
    ...checkLines,
    `Status permalink: ${hostUrl}`,
    ...(issuesUrl ? [`Issue tracker: ${issuesUrl}`] : [])
  ].join(' | ')

  const htmlParts = [
    `<p><strong>${escapeXml(incident.summary)}</strong></p>`,
    checkLines.length > 0
      ? `<ul>${checkLines.map(line => `<li>${escapeXml(line)}</li>`).join('')}</ul>`
      : '',
    `<p><a href="${escapeXml(hostUrl)}">Status Dashboard (${escapeXml(incident.host)})</a>${
      issuesUrl ? ` · <a href="${escapeXml(issuesUrl)}">Issue Tracker</a>` : ''
    }</p>`
  ].filter(Boolean).join('')

  return [
    '  <entry>',
    `    <title>${escapeXml(title)}</title>`,
    `    <id>urn:status.codin.gg:incident:${escapeXml(incident.id)}</id>`,
    `    <updated>${escapeXml(incident.at)}</updated>`,
    `    <link rel="alternate" type="text/html" href="${escapeXml(hostUrl)}"/>`,
    ...(issuesUrl ? [`    <link rel="related" type="text/html" title="Issue Tracker" href="${escapeXml(issuesUrl)}"/>`] : []),
    `    <summary type="text">${escapeXml(textSummary)}</summary>`,
    `    <content type="html">${escapeXml(htmlParts)}</content>`,
    '  </entry>'
  ].join('\n')
}

export function renderHostFeed (manifest, hostState = null, updatedAt = null, baseUrl = DEFAULT_BASE_URL) {
  const incidents = Array.isArray(hostState?.incidents) ? hostState.incidents : []
  const feedUpdated = incidents[0]?.at || updatedAt || '1970-01-01T00:00:00.000Z'
  const selfUrl = `${baseUrl}/feed/${encodeURIComponent(manifest.host)}.xml`
  const altUrl = `${baseUrl}/#${encodeURIComponent(manifest.host)}`

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <title>${escapeXml(`${manifest.host} Status — status.codin.gg`)}</title>`,
    `  <subtitle>${escapeXml(manifest.description)}</subtitle>`,
    `  <id>${escapeXml(selfUrl)}</id>`,
    `  <updated>${escapeXml(feedUpdated)}</updated>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(altUrl)}"/>`,
    `  <link rel="self" type="application/atom+xml" href="${escapeXml(selfUrl)}"/>`,
    '  <author>',
    '    <name>status.codin.gg</name>',
    `    <uri>${escapeXml(baseUrl)}</uri>`,
    '  </author>',
    ...incidents.map(inc => renderIncidentEntry(inc, manifest, baseUrl)),
    '</feed>\n'
  ].join('\n')
}

export function renderGlobalFeed (manifests, telemetry, baseUrl = DEFAULT_BASE_URL) {
  const byHost = new Map(manifests.map(m => [m.host, m]))
  const allIncidents = []
  for (const manifest of manifests) {
    const hostIncidents = telemetry?.hosts?.[manifest.host]?.incidents
    if (Array.isArray(hostIncidents)) {
      for (const inc of hostIncidents) allIncidents.push(inc)
    }
  }
  allIncidents.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const entries = allIncidents.slice(0, 100)
  const feedUpdated = entries[0]?.at || telemetry?.updatedAt || '1970-01-01T00:00:00.000Z'
  const selfUrl = `${baseUrl}/feed/all.xml`

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    '  <title>status.codin.gg — Global Incident Feed</title>',
    '  <subtitle>Git-governed multi-protocol service status transitions</subtitle>',
    `  <id>${escapeXml(selfUrl)}</id>`,
    `  <updated>${escapeXml(feedUpdated)}</updated>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(`${baseUrl}/`)}"/>`,
    `  <link rel="self" type="application/atom+xml" href="${escapeXml(selfUrl)}"/>`,
    '  <author>',
    '    <name>status.codin.gg</name>',
    `    <uri>${escapeXml(baseUrl)}</uri>`,
    '  </author>',
    ...entries.map(inc => renderIncidentEntry(inc, byHost.get(inc.host), baseUrl)),
    '</feed>\n'
  ].join('\n')
}
