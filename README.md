# status.codin.gg

[![CI](https://img.shields.io/github/actions/workflow/status/codin-gg/status.codin.gg/ci.yml?style=for-the-badge&colorB=44CC11)](https://github.com/codin-gg/status.codin.gg/actions/workflows/ci.yml) [![Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg?style=for-the-badge&colorB=44CC11)](https://github.com/codin-gg/status.codin.gg/blob/main/package.json) [![Linter](https://img.shields.io/badge/coding%20style-neostandard-brightgreen.svg?style=for-the-badge)](https://github.com/neostandard/neostandard)

[![node](https://img.shields.io/badge/node-22%2B-blue.svg?style=for-the-badge)](https://nodejs.org/docs) [![npm](https://img.shields.io/badge/npm-10%2B-blue.svg?style=for-the-badge)](https://docs.npmjs.com) [![license](https://img.shields.io/badge/license-MIT-blue.svg?style=for-the-badge&colorB=007EC6)](https://spdx.org/licenses/MIT)

Git-governed, zero-dependency status registry, multi-protocol probe engine, `for-the-badge` SVG sparkline generator, and Atom incident syndicator hosted entirely on GitHub Pages.

**Your monitor is a Pull Request.** Add a manifest to `registry/<hostname>.json`, review the automated CI probe & metadata report on the PR, and get 15-minute rolling telemetry, inline SVG charts, 28px README badges, and per-domain Atom feeds.

---

## Architecture

- **Zero runtime dependencies:** Pure ES2025 Node.js (`fetch`, `node:tls`, `node:net`, `node:dgram`, `node:dns/promises`, `node:test`, `node:assert`). Zero frameworks, zero charting libraries, zero external databases.
- **Self-healing Pages persistence:** Every 15 minutes, the build fetches the current live telemetry snapshot directly from `https://status.codin.gg/api/telemetry.json` (with `actions/cache` as a secondary warm fallback), appends the latest probe tick, prunes expired windows, compiles `www/`, and deploys via `actions/deploy-pages`. Zero commits pollute `main`.
- **Jitter-proof rolling window:** Windowing is strictly UTC timestamp-based (`7 days` of raw 15-minute ticks for sparklines + `90 days` of daily uptime/p50/p95 buckets), staying well under 5 MB for 100+ monitored hosts (1 GB GitHub Pages limit).
- **Dogfooded protocols:** Probes `codin.gg`, `finance.codin.gg`, `stun.codin.gg`, and `turn.codin.gg` across HTTPS, TLS expiry, TCP, WebSocket, DNS, and raw UDP RFC 5389 STUN binding requests.

---

## Registry Manifest Schema (`registry/<hostname>.json`)

One JSON file per hostname inside `registry/`. Minimal manifests use sensible HTTPS defaults; multi-capability hosts declare explicit protocol `checks`.

### Minimal Manifest (`registry/finance.codin.gg.json`)

```json
{
  "name": "finance.codin.gg",
  "description": "Zero-cost market data and interval aggregator",
  "url": "[https://finance.codin.gg](https://finance.codin.gg)",
  "issues": "[https://github.com/codin-gg/finance.codin.gg/issues](https://github.com/codin-gg/finance.codin.gg/issues)",
  "tags": ["codin.gg", "finance"]
}
```

When `checks` is omitted, the engine runs a default `https` `GET` probe against `url` asserting HTTP `200..299`, TLS certificate validity >= `14` days, and response time <= `5000` ms.

### Multi-Protocol Manifest (`registry/stun.codin.gg.json`)

```json
{
  "name": "stun.codin.gg",
  "description": "Public RFC 5389 STUN service for WebRTC NAT traversal",
  "url": "[https://stun.codin.gg](https://stun.codin.gg)",
  "issues": "[https://github.com/codin-gg/stun.codin.gg/issues](https://github.com/codin-gg/stun.codin.gg/issues)",
  "tags": ["codin.gg", "webrtc", "infra"],
  "checks": [
    {
      "id": "stun-udp",
      "type": "stun",
      "host": "stun.codin.gg",
      "port": 3478,
      "timeout": 3000
    },
    {
      "id": "https-landing",
      "type": "https",
      "url": "[https://stun.codin.gg](https://stun.codin.gg)",
      "method": "GET",
      "expectStatus": 200,
      "minTlsDays": 14,
      "timeout": 5000
    }
  ]
}
```

### Supported Check Types & Rules

| `type` | Node Primitive | Default Assertion | Optional Rules |
| :--- | :--- | :--- | :--- |
| `https` / `http` | `fetch` + `node:tls` | Status `200..299`, TLS >= `14` days (`https`) | `method` (`GET` \| `HEAD`), `expectStatus` (number), `expectBody` (substring), `minTlsDays` (number), `timeout` (ms, max `10000`) |
| `stun` | `node:dgram` | RFC 5389 Binding Response (`0x0101` + magic cookie `0x2112A442`) | `host`, `port` (default `3478`), `timeout` (ms, max `5000`) |
| `tcp` | `node:net` / `node:tls` | Socket handshake succeeds | `host`, `port`, `tls` (boolean), `sendHex`, `expectHex`, `timeout` (ms, max `5000`) |
| `wss` / `ws` | `WebSocket` | WebSocket `open` event fires | `url`, `send`, `expectMessage` (substring), `timeout` (ms, max `5000`) |
| `dns` | `node:dns/promises` | Non-empty record set returned | `host`, `record` (`A` \| `AAAA` \| `CNAME` \| `TXT`), `expectValue` (substring) |

---

## Generated Feeds, Badges & Endpoints

Every `registry/<hostname>.json` produces deterministic static assets on each build:

- **Permalink view:** `https://status.codin.gg/#<hostname>`
- **Status badge (`for-the-badge` 28px spec):** `https://status.codin.gg/badge/<hostname>.svg`
- **Sparkline badge (`for-the-badge` 28px spec with inline 24h/7d graph):** `https://status.codin.gg/badge/<hostname>-spark.svg`
- **Per-host Atom 1.0 incident feed:** `https://status.codin.gg/feed/<hostname>.xml`
- **Global Atom 1.0 incident feed:** `https://status.codin.gg/feed/all.xml`
- **Host JSON summary:** `https://status.codin.gg/api/<hostname>.json`
- **Rolling telemetry state:** `https://status.codin.gg/api/telemetry.json`

### Optional Site Backlink Metadata

Monitored websites can declare ownership and discoverability in their HTML `<head>`:

```html
<link rel="status" href="[https://status.codin.gg](https://status.codin.gg)">
<link rel="alternate" type="application/atom+xml" title="Status Feed" href="[https://status.codin.gg/feed/example.com.xml](https://status.codin.gg/feed/example.com.xml)">
```

During Pull Request checks, CI inspects the target site for `<link rel="status" href="https://status.codin.gg">` and includes the verification result in the automated PR review table.

---

## PR Governance & Automated Review Metadata

Pull Requests modifying `registry/*.json` trigger `ci.yml`, which:
1. Enforces `neostandard` code formatting and `node --test`.
2. Validates manifest schema and SSRF safety (blocks `localhost`, raw IP literals, loopback, link-local, RFC1918 private IPv4, unique-local IPv6, and restricted ports).
3. Executes a live probe against all declared `checks`.
4. Inspects the target `url` for `<link rel="status" ...>`, TLS certificate issuer/expiry, DNS resolution, and response headers.
5. Posts an automated **PR Diagnostic Report** comment summarizing every check result, latency, TLS expiry, and ownership signal so maintainers can review and merge in one click.

---

## Milestones & Backlog

### Milestone 1 — Schema, SSRF Guard & Multi-Protocol Probes
- [ ] `src/validate.js`: Strict manifest validation + DNS-resolved SSRF IP range blocker.
- [ ] `src/probes.js`: Zero-dependency probes for `https`/`http` (including `node:tls` cert inspection), `stun` (UDP RFC 5389 20-byte binding request/response parser), `tcp` (plain + TLS), `wss`/`ws`, and `dns`, executed with bounded concurrency.
- [ ] Seed dogfood manifests in `registry/`: `codin.gg.json`, `finance.codin.gg.json`, `stun.codin.gg.json`, `turn.codin.gg.json`.
- [ ] `test/validate.test.js` & `test/probes.test.js`: Full unit + local ephemeral socket tests using `node:test` and `node:assert/strict`.

### Milestone 2 — Self-Healing Rolling Telemetry & State Transitions
- [ ] `src/telemetry.js`: Fetch existing `telemetry.json` from live Pages URL (graceful empty bootstrap on `404` or first deploy), append timestamped probe results, prune raw ticks > 7 days, compute 90-day daily buckets (`up`, `total`, `p50`, `p95`), and emit state-transition events (`DOWN`, `RECOVERED`, `DEGRADED`, `TLS_EXPIRING`) without repeating unchanged states.
- [ ] `test/telemetry.test.js`: Deterministic clock tests covering cron jitter, missed intervals, flap detection, and 90-day pruning.

### Milestone 3 — 28px `for-the-badge` SVGs & Atom 1.0 Feeds
- [ ] `src/badges.js`: Pixel-accurate `height="28"` flat-square uppercase SVGs matching Shields.io `style=for-the-badge` (`#555555` label block, `#44CC11` / `#DFB317` / `#E05D44` status block, crisp edges) for both `badge/<host>.svg` and `badge/<host>-spark.svg` (inline polyline/bar sparkline + latency).
- [ ] `src/feeds.js`: Valid RFC 4287 Atom XML generator (`feed/<host>.xml` and `feed/all.xml`) linking incident entries to the host permalink and project `issues` URL.
- [ ] `test/badges.test.js` & `test/feeds.test.js`: XML/SVG structure, escaping, and dimension assertions.

### Milestone 4 — Static Site Compiler & Interactive PR Manifest Builder
- [ ] Extract live visual branding tokens (colors, fonts, borders, spacing) via `curl` from `https://codin.gg` and `https://finance.codin.gg`.
- [ ] `src/build.js` + `web/`: Static HTML/CSS/JS build outputting `www/` with `CNAME` (`status.codin.gg`), pinned `*.codin.gg` core services, instant search/tag filtering, inline 90-day SVG uptime strips, 7-day latency sparklines, badge Markdown copy buttons, Atom links, and issue tracker links.
- [ ] Interactive **"Monitor via Pull Request"** builder form on the page: live-updates a validated `registry/<hostname>.json` preview, offers `COPY JSON`, and generates a 1-click `SUBMIT VIA PULL REQUEST ->` link pointing to `https://github.com/codin-gg/status.codin.gg/new/main?filename=registry/<hostname>.json&value=<encoded>&message=adds%20<hostname>`.

### Milestone 5 — GitHub Actions Workflows (`ci.yml`, `cron.yml`, `cd.yml`)
- [ ] `.github/workflows/ci.yml`: Lint, test, validate changed `registry/*.json` manifests, run live diagnostic probe + `<link rel="status">` discovery, and post/update a structured Markdown summary comment on the PR (plus `$GITHUB_STEP_SUMMARY`).
- [ ] `.github/workflows/cron.yml`: Scheduled every 15 minutes (`4,19,34,49 * * * *`) + `workflow_dispatch`.
- [ ] `.github/workflows/cd.yml`: Modelled on `finance.codin.gg`'s `workflow_run` pattern (`['CI / PR Checks', 'Cron']` on `main`), restores warm fallback cache, fetches live `https://status.codin.gg/api/telemetry.json`, runs probes, saves cache, builds `www/`, and deploys via `actions/upload-pages-artifact` + `actions/deploy-pages`.

### Backlog (Future)
- [ ] Scheduled maintenance windows inside `registry/<hostname>.json` to mute expected downtime transitions.
- [ ] Optional DNS `TXT` (`_status.example.com`) ownership badge indicator alongside `<link rel="status">`.
- [ ] TURN `ALLOCATE` unauthenticated `401` realm-challenge verification check for `turn.codin.gg`.
