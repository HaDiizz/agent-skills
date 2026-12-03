import { THEME_PRESETS } from './config.mjs'
import { formatBytes } from './shared.mjs'

// MARK: - Server HTML Helpers

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

function cssString(value) {
  return JSON.stringify(String(value ?? '')).replace(/</g, '\\3c ')
}

function safeHref(url) {
  if (typeof url !== 'string') return ''
  const trimmed = url.trim()
  return /^https?:\/\//i.test(trimmed) ? trimmed : ''
}

function buildFaviconUri(accent, gate) {
  const safeAccent = typeof accent === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(accent.trim()) ? accent.trim() : '#66A1FF'
  const glyph =
    gate === 'passed'
      ? '<path d="M23 33.5L29.5 40 42 26.5" fill="none" stroke="#16a34a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'
      : gate === 'warning'
        ? '<path d="M32 22.5v13" fill="none" stroke="#d97706" stroke-width="6" stroke-linecap="round"/><circle cx="32" cy="43.5" r="3.4" fill="#d97706"/>'
        : '<path d="M24.5 25.5l15 15m0-15l-15 15" fill="none" stroke="#dc2626" stroke-width="6" stroke-linecap="round"/>'
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    `<rect x="2" y="2" width="60" height="60" rx="16" fill="${safeAccent}" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2"/>` +
    '<path d="M32 10L51 17.5v14C51 43.2 42.6 51.8 32 55 21.4 51.8 13 43.2 13 31.5v-14Z" fill="#ffffff"/>' +
    glyph +
    '</svg>'
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function sonarRatingLetter(val) {
  const map = { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'E' }
  const num = Math.round(Number(val))
  return map[num] || ''
}

function formatDebtMinutes(mins) {
  const m = Number(mins)
  if (!Number.isFinite(m) || m <= 0) return '0m'
  const h = Math.floor(m / 60)
  const rem = Math.round(m % 60)
  if (h >= 24) {
    const d = Math.floor(h / 8)
    const rh = h % 8
    return rh ? `${d}d ${rh}h` : `${d}d`
  }
  return h ? (rem ? `${h}h ${rem}m` : `${h}h`) : `${rem}m`
}

function statusDotColor(status) {
  if (status === 'passed' || status === 'OK') return 'var(--c-pass)'
  if (status === 'warning' || status === 'WARN' || status === 'MEDIUM' || status === 'minor') return 'var(--c-warn)'
  if (status === 'CRITICAL' || status === 'BLOCKER' || status === 'major') return 'var(--c-crit)'
  if (status === 'failed' || status === 'ERROR' || status === 'HIGH') return 'var(--c-fail)'
  if (status === 'LOW' || status === 'patch') return 'var(--c-low)'
  return 'var(--c-info)'
}

function renderFilterableCard({ id, titleHtml, pills = [], searchPlaceholder = '', searchId = '', headers = [], extraHtml = '' }) {
  const hasFilters = pills.length > 0 || searchId
  const pillsHtml = pills.length
    ? `<div class="filters" id="${esc(id)}Pills">${pills
        .map(
          (p, i) =>
            `<button type="button" class="pill${i === 0 ? ' active' : ''}" data-val="${esc(p.val)}">${esc(p.label)}${p.count != null ? ` (${p.count})` : ''}</button>`,
        )
        .join('')}</div>`
    : ''
  const searchHtml = searchId
    ? `<input class="search-input search-sm" id="${esc(searchId)}" type="search" placeholder="${esc(searchPlaceholder)}" />`
    : ''

  return `
    <div class="subblock" id="${esc(id)}Block">
      ${titleHtml ? `<div class="subblock-head">${titleHtml}</div>` : ''}
      ${extraHtml}
      ${
        hasFilters
          ? `<div class="toolbar no-print">${pillsHtml}${searchHtml}</div>`
          : ''
      }
      <div class="table-card" style="margin-top:8px;">
        <table>
          <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
          <tbody id="${esc(id)}Body"></tbody>
        </table>
      </div>
      <div class="table-footer no-print" id="${esc(id)}Footer"></div>
    </div>`
}

function buildSonarDetailsHtml(sonar) {
  if (!sonar) return ''
  const m = sonar.measures || {}
  const base = safeHref((sonar.hostUrl || '').replace(/\/$/, ''))
  const key = encodeURIComponent(sonar.projectKey || '') + (sonar.branch ? `&branch=${encodeURIComponent(sonar.branch)}` : '')
  const issueBase = base ? `${base}/project/issues?id=${key}&resolved=false` : ''
  const relGrade = sonarRatingLetter(m.reliability_rating)
  const secGrade = sonarRatingLetter(m.security_rating)
  const maintGrade = sonarRatingLetter(m.sqale_rating)
  const covNum = m.coverage !== undefined && m.coverage !== '' ? Number(m.coverage) : null
  const dupNum = m.duplicated_lines_density !== undefined && m.duplicated_lines_density !== '' ? Number(m.duplicated_lines_density) : 0

  const gradeBadge = (g) => (g ? `<span class="sonar-grade g-${g}">${g}</span>` : '')
  const tiles = [
    {
      label: 'Bugs',
      val: Number(m.bugs ?? 0).toLocaleString(),
      sub: relGrade ? `Reliability ${relGrade}` : 'Reliability',
      badge: gradeBadge(relGrade),
      cls: Number(m.bugs) > 0 ? 'is-warn' : '',
      href: issueBase ? `${issueBase}&types=BUG` : '',
    },
    {
      label: 'Vulnerabilities',
      val: Number(m.vulnerabilities ?? 0).toLocaleString(),
      sub: secGrade ? `Security ${secGrade}` : 'Security',
      badge: gradeBadge(secGrade),
      cls: Number(m.vulnerabilities) > 0 ? 'is-fail' : '',
      href: issueBase ? `${issueBase}&types=VULNERABILITY` : '',
    },
    {
      label: 'Security Hotspots',
      val: Number(m.security_hotspots ?? 0).toLocaleString(),
      sub: 'Needs review',
      badge: '',
      cls: Number(m.security_hotspots) > 0 ? 'is-warn' : '',
      href: base ? `${base}/security_hotspots?id=${key}` : '',
    },
    {
      label: 'Code Smells',
      val: Number(m.code_smells ?? 0).toLocaleString(),
      sub: m.sqale_index !== undefined ? `Debt ${formatDebtMinutes(m.sqale_index)}` : 'Maintainability',
      badge: gradeBadge(maintGrade),
      cls: '',
      href: issueBase ? `${issueBase}&types=CODE_SMELL` : '',
    },
    {
      label: 'Coverage (Sonar)',
      val: covNum !== null && Number.isFinite(covNum) ? `${covNum}%` : '—',
      sub: 'Unit test LCOV',
      badge: '',
      bar: covNum !== null && Number.isFinite(covNum) ? Math.min(100, Math.max(0, covNum)) : null,
      cls: '',
      href: base ? `${base}/component_measures?id=${key}&metric=coverage` : '',
    },
    {
      label: 'Duplications',
      val: `${dupNum}%`,
      sub: m.ncloc ? `${Number(m.ncloc).toLocaleString()} LOC` : 'Duplicated lines',
      badge: '',
      cls: '',
      href: base ? `${base}/component_measures?id=${key}&metric=duplicated_lines_density` : '',
    },
  ]

  const gridHtml = `<div class="sonar-metrics-grid">${tiles
    .map((t) => {
      const inner = `
        <div class="sonar-tile-top"><span>${esc(t.label)}</span>${t.badge}</div>
        <div class="sonar-tile-val ${t.cls}">${esc(t.val)}</div>
        ${t.bar !== undefined && t.bar !== null ? `<div class="cov-bar-wrap" style="margin-top:6px;"><div class="cov-bar" style="width:${t.bar}%"></div></div>` : ''}
        <div class="sonar-tile-sub">${esc(t.sub)}</div>`
      return t.href
        ? `<a class="sonar-tile" href="${esc(t.href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
        : `<div class="sonar-tile">${inner}</div>`
    })
    .join('')}</div>`

  const condLabels = {
    new_reliability_rating: 'New Reliability',
    new_security_rating: 'New Security',
    new_maintainability_rating: 'New Maintainability',
    new_coverage: 'New Coverage',
    new_duplicated_lines_density: 'New Duplications',
    new_security_hotspots_reviewed: 'Hotspots Reviewed',
    reliability_rating: 'Reliability',
    security_rating: 'Security',
    sqale_rating: 'Maintainability',
    coverage: 'Coverage',
    duplicated_lines_density: 'Duplications',
  }
  const condHtml =
    Array.isArray(sonar.conditions) && sonar.conditions.length
      ? `<div class="sonar-conds">${sonar.conditions
          .map((c) => {
            const name = condLabels[c.metricKey] || c.metricKey
            return `<span class="chip"><span class="dot" style="background:${statusDotColor(c.status)};"></span><strong>${esc(name)}</strong>: ${esc(c.actualValue)} (${esc(c.status)})</span>`
          })
          .join('')}</div>`
      : ''

  let issuesHtml = ''
  if (Array.isArray(sonar.issues) && sonar.issues.length) {
    const bugsCnt = sonar.issues.filter((i) => i.type === 'BUG').length
    const vulnCnt = sonar.issues.filter((i) => i.type === 'VULNERABILITY').length
    const smellCnt = sonar.issues.filter((i) => i.type === 'CODE_SMELL').length
    const totalLabel =
      sonar.openIssuesTotal && sonar.openIssuesTotal > sonar.issues.length
        ? `${sonar.issues.length} / ${sonar.openIssuesTotal}`
        : `${sonar.issues.length}`
    issuesHtml = renderFilterableCard({
      id: 'sonarIssues',
      titleHtml: `<div class="subblock-title" data-i18n="subSonarIssues">Open SonarQube Issues</div><span class="meta-chip">${esc(totalLabel)}</span>`,
      pills: [
        { val: 'ALL', label: 'All', count: sonar.issues.length },
        { val: 'BUG', label: 'Bugs', count: bugsCnt },
        { val: 'VULNERABILITY', label: 'Vulnerabilities', count: vulnCnt },
        { val: 'CODE_SMELL', label: 'Code Smells', count: smellCnt },
      ],
      searchId: 'sonarIssuesSearch',
      searchPlaceholder: 'Search file, message, severity...',
      headers: ['Severity', 'Type', 'File &amp; Line', 'Message', 'Effort', 'SonarQube'],
    })
  } else if (sonar.issues === undefined) {
    issuesHtml = `<div class="sonar-hint" data-i18n="sonarRefreshHint">รันรายงานพร้อม SONAR_TOKEN เพื่อดึง Quality Gate Conditions, Grade (A–E), Technical Debt, Coverage Gap และรายการ Bugs/Code Smells ล่าสุดเพิ่มเติม</div>`
  }

  const hotspotsHtml =
    sonar.hotspots && Array.isArray(sonar.hotspots.items) && sonar.hotspots.items.length > 0
      ? renderFilterableCard({
          id: 'sonarHotspots',
          titleHtml: `<div class="subblock-title" data-i18n="subSonarHotspots">Security Hotspots To Review</div><span class="meta-chip">${esc(sonar.hotspots.total ?? sonar.hotspots.items.length)}</span>`,
          pills: [
            { val: 'ALL', label: 'All', count: sonar.hotspots.items.length },
            { val: 'HIGH', label: 'High', count: sonar.hotspots.items.filter((h) => h.vulnerabilityProbability === 'HIGH').length },
            { val: 'MEDIUM', label: 'Medium', count: sonar.hotspots.items.filter((h) => h.vulnerabilityProbability === 'MEDIUM').length },
            { val: 'LOW', label: 'Low', count: sonar.hotspots.items.filter((h) => h.vulnerabilityProbability === 'LOW').length },
          ],
          searchId: 'sonarHotspotsSearch',
          searchPlaceholder: 'Search hotspots...',
          headers: ['Probability', 'Category', 'File &amp; Line', 'Message', 'SonarQube'],
        })
      : ''

  const covGapHtml =
    Array.isArray(sonar.lowCoverageFiles) && sonar.lowCoverageFiles.length > 0
      ? renderFilterableCard({
          id: 'sonarCov',
          titleHtml: `<div class="subblock-title" data-i18n="subSonarCov">Project-Wide Coverage Gap (src/)</div><span class="meta-chip">${sonar.lowCoverageFiles.length}</span>`,
          pills: [
            { val: 'ALL', label: 'All', count: sonar.lowCoverageFiles.length },
            { val: 'UNDER50', label: '&lt; 50%', count: sonar.lowCoverageFiles.filter((f) => f.coverage < 50).length },
            { val: 'MID', label: '50–79%', count: sonar.lowCoverageFiles.filter((f) => f.coverage >= 50 && f.coverage < 80).length },
            { val: 'HIGH', label: '&gt;= 80%', count: sonar.lowCoverageFiles.filter((f) => f.coverage >= 80).length },
          ],
          searchId: 'sonarCovSearch',
          searchPlaceholder: 'Filter files in src/...',
          headers: ['File', 'Coverage', 'Uncovered', 'Lines', 'LOC'],
        })
      : ''

  return gridHtml + condHtml + issuesHtml + hotspotsHtml + covGapHtml
}

function buildSecretEnvPanelHtml(secretScan) {
  if (!secretScan) return ''
  const hasTrackedEnv = (secretScan.trackedEnvFiles?.length || 0) > 0
  const hasFindings = (secretScan.findingsCount || 0) > 0
  const localCount = secretScan.localFindingsCount || 0
  const hasAnyFindings = (secretScan.findings?.length || 0) > 0
  const status = hasTrackedEnv || hasFindings ? 'failed' : secretScan.scanError || localCount > 0 ? 'warning' : 'passed'
  const statusLabel = status === 'failed' ? 'FAILED' : status === 'warning' ? 'WARNING' : 'PASSED'

  return `
    <div class="panel" style="margin-bottom:12px;">
      <div class="sonar-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <div class="check-title" data-i18n="secSecretsTitle">Secret Scan &amp; Env Hygiene</div>
          <button type="button" class="info-btn no-print" onclick="openHelp('secrets', event)" title="Info">i</button>
        </div>
        <span class="badge b-${status}">${statusLabel}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
        <span class="chip"><span class="dot" style="background:${hasTrackedEnv ? 'var(--c-fail)' : 'var(--c-pass)'};"></span>Tracked <code>.env*</code>: <strong>${secretScan.trackedEnvFiles.length}</strong></span>
        <span class="chip"><span class="dot" style="background:${hasFindings ? 'var(--c-fail)' : secretScan.scanError ? 'var(--c-warn)' : 'var(--c-pass)'};"></span>Secret Scanner (${esc(secretScan.scannerUsed || 'none')}): <strong>${secretScan.findingsCount}</strong> finding(s)</span>
        ${localCount > 0 ? `<span class="chip"><span class="dot" style="background:var(--c-warn);"></span>Local untracked files: <strong>${localCount}</strong></span>` : ''}
      </div>
      ${
        hasTrackedEnv
          ? `<div style="margin-top:8px;font-size:0.78rem;color:var(--fail-fg);">Tracked env files: ${secretScan.trackedEnvFiles.map((f) => `<code>${esc(f)}</code>`).join(', ')}</div>`
          : ''
      }
      ${secretScan.scanError ? `<div class="sonar-hint">${esc(secretScan.scanError)}</div>` : ''}
      ${
        hasAnyFindings
          ? renderFilterableCard({
              id: 'secretFindings',
              titleHtml: '',
              pills: [
                { val: 'ALL', label: 'All', count: secretScan.findings.length },
                { val: 'HIGH', label: 'High / Critical', count: secretScan.findings.filter((f) => f.severity === 'HIGH' || f.severity === 'CRITICAL').length },
                { val: 'MEDIUM', label: 'Medium / Low', count: secretScan.findings.filter((f) => f.severity !== 'HIGH' && f.severity !== 'CRITICAL').length },
              ],
              searchId: 'secretFindingsSearch',
              searchPlaceholder: 'Search rule, file...',
              headers: ['Severity', 'Rule', 'File &amp; Line', 'Description'],
            })
          : ''
      }
    </div>`
}

function buildAppSecAndPentestHtml(appsec, pentest) {
  let out = ''

  if (appsec) {
    const s = appsec.summary || { codeFindings: 0, missingHeaders: 0, misconfigsCount: 0 }
    const hasHigh =
      (appsec.findings || []).some((f) => f.severity === 'HIGH' || f.severity === 'CRITICAL') ||
      (appsec.misconfigs || []).some((m) => m.severity === 'HIGH' || m.severity === 'CRITICAL')
    const status = hasHigh ? 'failed' : s.codeFindings > 0 || s.missingHeaders > 0 || s.misconfigsCount > 0 || appsec.misconfigError ? 'warning' : 'passed'
    const statusLabel = status === 'failed' ? 'FAILED' : status === 'warning' ? 'WARNING' : 'PASSED'

    const codeTable = appsec.findings?.length
      ? renderFilterableCard({
          id: 'appsecFindings',
          titleHtml: `<div class="subblock-title" data-i18n="subAppSecCode">Static Code Findings</div><span class="meta-chip">${appsec.findings.length}</span>`,
          pills: [
            { val: 'ALL', label: 'All', count: appsec.findings.length },
            { val: 'HIGH', label: 'High', count: appsec.findings.filter((f) => f.severity === 'HIGH' || f.severity === 'CRITICAL').length },
            { val: 'MEDIUM', label: 'Medium', count: appsec.findings.filter((f) => f.severity === 'MEDIUM').length },
            { val: 'LOW', label: 'Low', count: appsec.findings.filter((f) => f.severity === 'LOW').length },
          ],
          searchId: 'appsecSearch',
          searchPlaceholder: 'Search rule, file...',
          headers: ['Severity', 'Category', 'Rule', 'File &amp; Line', 'Detail'],
        })
      : ''

    const misconfigTable = appsec.misconfigs?.length
      ? renderFilterableCard({
          id: 'appsecMisconfigs',
          titleHtml: `<div class="subblock-title" data-i18n="subAppSecMisconfig">Container &amp; IaC Misconfigurations</div><span class="meta-chip">${appsec.misconfigs.length}</span>`,
          pills: [
            { val: 'ALL', label: 'All', count: appsec.misconfigs.length },
            { val: 'HIGH', label: 'Crit / High', count: appsec.misconfigs.filter((m) => m.severity === 'HIGH' || m.severity === 'CRITICAL').length },
            { val: 'MEDIUM', label: 'Medium', count: appsec.misconfigs.filter((m) => m.severity === 'MEDIUM').length },
            { val: 'LOW', label: 'Low', count: appsec.misconfigs.filter((m) => m.severity === 'LOW').length },
          ],
          searchId: 'appsecMisconfigsSearch',
          searchPlaceholder: 'Search ID, file, rule...',
          headers: ['Severity', 'ID', 'File', 'Misconfiguration', 'Resolution'],
        })
      : ''

    const headersTable =
      appsec.headersApplicable && appsec.headers?.length
        ? renderFilterableCard({
            id: 'appsecHeaders',
            titleHtml: `<div class="subblock-title" data-i18n="subAppSecHeaders">Security Headers &amp; Server Hardening</div><span class="meta-chip">${esc(appsec.headers[0]?.target || 'nginx')}</span>`,
            pills: [
              { val: 'ALL', label: 'All', count: appsec.headers.length },
              { val: 'MISSING', label: 'Missing', count: appsec.headers.filter((h) => !h.present).length },
              { val: 'PRESENT', label: 'Present', count: appsec.headers.filter((h) => h.present).length },
            ],
            searchId: 'appsecHeadersSearch',
            searchPlaceholder: 'Search header, risk, fix...',
            extraHtml:
              s.missingHeaders > 0
                ? `<div class="subblock-banner no-print"><span style="font-size:0.78rem;color:var(--muted);" data-i18n="appsecHeadersHint">Security headers protect against clickjacking, MIME sniffing, XSS, and server fingerprinting. Add missing directives to the target config file.</span><button type="button" class="btn btn-sm" style="flex-shrink:0;" onclick="copyMissingHeaders()" data-i18n="copyMissingHeadersBtn">Copy Missing Nginx Directives</button></div>`
                : '',
            headers: ['Status', 'Header &amp; File', 'What It Protects Against', 'How To Fix'],
          })
        : ''

    out += `
    <div class="panel" style="margin-bottom:12px;">
      <div class="sonar-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <div class="check-title" data-i18n="secAppSecTitle">Pre-Pentest AppSec &amp; Headers Audit</div>
          <button type="button" class="info-btn no-print" onclick="openHelp('appsec', event)" title="Info">i</button>
        </div>
        <span class="badge b-${status}">${statusLabel}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
        <span class="chip"><span class="dot" style="background:${s.codeFindings > 0 ? 'var(--c-fail)' : 'var(--c-pass)'};"></span>Code Risks: <strong>${s.codeFindings}</strong></span>
        <span class="chip"><span class="dot" style="background:${s.missingHeaders > 0 ? 'var(--c-warn)' : 'var(--c-pass)'};"></span>Missing Headers: <strong>${appsec.headersApplicable ? s.missingHeaders : 'N/A'}</strong></span>
        <span class="chip"><span class="dot" style="background:${s.misconfigsCount > 0 ? 'var(--c-fail)' : appsec.misconfigError ? 'var(--c-warn)' : 'var(--c-pass)'};"></span>Container / IaC Misconfig: <strong>${s.misconfigsCount}</strong></span>
      </div>
      ${headersTable}
      ${appsec.misconfigError ? `<div class="sonar-hint">${esc(appsec.misconfigError)}</div>` : ''}
      ${codeTable}
      ${misconfigTable}
    </div>`
  }

  if (pentest) {
    const c = pentest.counts || { high: 0, medium: 0, low: 0, info: 0 }
    const pStatus = c.high > 0 ? 'failed' : c.medium > 0 ? 'warning' : 'passed'
    const alertsTable = pentest.alerts?.length
      ? renderFilterableCard({
          id: 'pentestAlerts',
          titleHtml: `<div class="subblock-title" data-i18n="subPentestAlerts">OWASP ZAP Passive Alerts</div><span class="meta-chip">${pentest.alerts.length}</span>`,
          pills: [
            { val: 'ALL', label: 'All', count: pentest.alerts.length },
            { val: '3', label: 'High', count: c.high },
            { val: '2', label: 'Medium', count: c.medium },
            { val: '1', label: 'Low', count: c.low },
            { val: '0', label: 'Info', count: c.info },
          ],
          searchId: 'pentestSearch',
          searchPlaceholder: 'Search ZAP alert...',
          headers: ['Risk', 'Alert', 'Count', 'Solution'],
        })
      : ''

    out += `
    <div class="panel" style="margin-bottom:12px;">
      <div class="sonar-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <div class="check-title" data-i18n="secPentestTitle">DAST Baseline (OWASP ZAP)</div>
          <button type="button" class="info-btn no-print" onclick="openHelp('pentest', event)" title="Info">i</button>
          ${pentest.targetUrl ? `<span class="meta-chip">${esc(pentest.targetUrl)}</span>` : ''}
        </div>
        <span class="badge b-${pStatus}">${pStatus.toUpperCase()}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
        <span class="chip"><span class="dot" style="background:${c.high > 0 ? 'var(--c-fail)' : 'var(--c-pass)'};"></span>High: <strong>${c.high}</strong></span>
        <span class="chip"><span class="dot" style="background:${c.medium > 0 ? 'var(--c-warn)' : 'var(--c-pass)'};"></span>Medium: <strong>${c.medium}</strong></span>
        <span class="chip"><span class="dot" style="background:var(--c-low);"></span>Low: <strong>${c.low}</strong></span>
        <span class="chip"><span class="dot" style="background:var(--c-info);"></span>Info: <strong>${c.info}</strong></span>
      </div>
      ${alertsTable}
    </div>`
  }

  return out
}

function buildBundleAndDepsHtml(bundle, depsAudit) {
  if (!bundle && !depsAudit) return ''

  const bundlePanel = bundle
    ? `<div class="panel" style="margin-bottom:14px;">
        <div class="sonar-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div class="check-title"><span data-i18n="secBundleTitle">Bundle &amp; Asset Budget</span> (<code>${esc(bundle.distDir)}/</code>)</div>
            <button type="button" class="info-btn no-print" onclick="openHelp('bundle', event)" title="Info">i</button>
            <span class="meta-chip">${bundle.fileCount} files</span>
          </div>
          <span class="badge b-${bundle.overBudgetCount > 0 ? 'warning' : 'passed'}">${bundle.overBudgetCount > 0 ? `${bundle.overBudgetCount} OVER ${Math.round(bundle.budgetBytes / 1024)} KB` : 'WITHIN BUDGET'}</span>
        </div>
        <div class="sonar-metrics-grid">
          <div class="sonar-tile"><div class="sonar-tile-top"><span>Total ${esc(bundle.distDir)}/</span></div><div class="sonar-tile-val">${esc(formatBytes(bundle.totalBytes))}</div><div class="sonar-tile-sub">Raw output</div></div>
          <div class="sonar-tile"><div class="sonar-tile-top"><span>Gzipped Est.</span></div><div class="sonar-tile-val">${esc(formatBytes(bundle.totalGzipBytes))}</div><div class="sonar-tile-sub">JS / CSS / Text</div></div>
          <div class="sonar-tile"><div class="sonar-tile-top"><span>JS / CSS</span></div><div class="sonar-tile-val">${esc(formatBytes(bundle.jsBytes))}</div><div class="sonar-tile-sub">CSS: ${esc(formatBytes(bundle.cssBytes))}</div></div>
          <div class="sonar-tile"><div class="sonar-tile-top"><span>Over Budget</span></div><div class="sonar-tile-val ${bundle.overBudgetCount > 0 ? 'is-warn' : ''}">${bundle.overBudgetCount}</div><div class="sonar-tile-sub">Limit ${Math.round(bundle.budgetBytes / 1024)} KB / chunk</div></div>
        </div>
        ${
          bundle.topChunks?.length
            ? renderFilterableCard({
                id: 'bundleChunks',
                titleHtml: `<div class="subblock-title" data-i18n="subBundleChunks">JS &amp; CSS Chunks</div><span class="meta-chip">${bundle.topChunks.length}</span>`,
                pills: [
                  { val: 'ALL', label: 'All', count: bundle.topChunks.length },
                  { val: 'js', label: 'JS', count: bundle.topChunks.filter((c) => c.type === 'js').length },
                  { val: 'css', label: 'CSS', count: bundle.topChunks.filter((c) => c.type === 'css').length },
                  { val: 'OVER', label: 'Over Budget', count: bundle.topChunks.filter((c) => c.overBudget).length },
                ],
                searchId: 'bundleSearch',
                searchPlaceholder: 'Search chunk filename...',
                headers: ['Chunk File', 'Type', 'Raw Size', 'Gzipped', 'Status'],
              })
            : ''
        }
        ${
          bundle.heavyAssets?.length
            ? `<div style="margin-top:12px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                <span class="kpi-label" style="margin-right:4px;">Heavy Assets (&gt;100 KB):</span>
                ${bundle.heavyAssets
                  .map((a) => `<span class="chip"><code>${esc(a.file)}</code> ${esc(formatBytes(a.bytes))}</span>`)
                  .join('')}
              </div>`
            : ''
        }
      </div>`
    : ''

  const oc = depsAudit?.outdatedCounts || { major: 0, minor: 0, patch: 0, total: 0 }
  const depsPanel = depsAudit
    ? `<div class="panel">
        <div class="sonar-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div class="check-title" data-i18n="secDepsTitle">Dependencies &amp; License Compliance</div>
            <button type="button" class="info-btn no-print" onclick="openHelp('deps', event)" title="Info">i</button>
          </div>
          <span class="badge b-${depsAudit.offlineNote || depsAudit.flaggedLicenses?.length || oc.major > 0 ? 'warning' : 'passed'}">${oc.total} OUTDATED</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
          <span class="chip"><span class="dot" style="background:${oc.major > 0 ? 'var(--c-crit)' : 'var(--c-pass)'};"></span>Major: <strong>${oc.major}</strong></span>
          <span class="chip"><span class="dot" style="background:${oc.minor > 0 ? 'var(--c-warn)' : 'var(--c-pass)'};"></span>Minor: <strong>${oc.minor}</strong></span>
          <span class="chip"><span class="dot" style="background:var(--c-low);"></span>Patch: <strong>${oc.patch}</strong></span>
          <span class="chip"><span class="dot" style="background:${depsAudit.flaggedLicenses?.length ? 'var(--c-fail)' : 'var(--c-pass)'};"></span>Flagged Licenses: <strong>${depsAudit.flaggedLicenses?.length || 0}</strong></span>
        </div>
        ${depsAudit.offlineNote ? `<div class="sonar-hint">${esc(depsAudit.offlineNote)}</div>` : ''}
        ${
          depsAudit.outdated?.length
            ? renderFilterableCard({
                id: 'depsOutdated',
                titleHtml: `<div class="subblock-title" data-i18n="subOutdatedDeps">Outdated Packages</div><span class="meta-chip">${depsAudit.outdated.length}</span>`,
                pills: [
                  { val: 'ALL', label: 'All', count: depsAudit.outdated.length },
                  { val: 'major', label: 'Major', count: oc.major },
                  { val: 'minor', label: 'Minor', count: oc.minor },
                  { val: 'patch', label: 'Patch', count: oc.patch },
                ],
                searchId: 'depsSearch',
                searchPlaceholder: 'Search package name...',
                headers: ['Package', 'Current', 'Wanted', 'Latest', 'Type', 'Change'],
              })
            : ''
        }
        ${
          depsAudit.licenses?.length
            ? `<div class="kpi-label" style="margin-top:14px;">License Distribution</div>
               <div class="stack-chips">${depsAudit.licenses.map((l) => `<span class="chip"><strong>${esc(l.license)}</strong> ${l.count}</span>`).join('')}</div>`
            : ''
        }
        ${
          depsAudit.flaggedLicenses?.length
            ? `<div style="margin-top:10px;font-size:0.78rem;color:var(--fail-fg);">Flagged Licenses: ${depsAudit.flaggedLicenses.map((f) => `<code>${esc(f.name)}@${esc(f.version)} (${esc(f.license)})</code>`).join(', ')}</div>`
            : ''
        }
      </div>`
    : ''

  return `
    <section class="section report-section" id="bundle" data-section="bundle">
      <div class="section-head"><h2 data-i18n="secBundle">Bundle, Dependencies &amp; Licenses</h2></div>
      ${bundlePanel}
      ${depsPanel}
    </section>`
}

function buildStatusDonutSvg(summary) {
  const total = Math.max(1, summary.passed + summary.failed + summary.warnings + summary.skipped)
  const segments = [
    { label: 'Passed', count: summary.passed, color: 'var(--c-pass)' },
    { label: 'Warning', count: summary.warnings, color: 'var(--c-warn)' },
    { label: 'Failed', count: summary.failed, color: 'var(--c-fail)' },
    { label: 'Skipped', count: summary.skipped, color: 'var(--c-info)' },
  ]
  const r = 38
  const c = 2 * Math.PI * r
  let offset = 0
  const arcs = segments
    .filter((s) => s.count > 0)
    .map((s) => {
      const len = (s.count / total) * c
      const arc = `<circle cx="50" cy="50" r="${r}" fill="none" stroke="${s.color}" stroke-width="11" class="donut-seg" data-seg="${s.label.toLowerCase()}" data-count="${s.count}" data-label="${s.label}" stroke-dasharray="${len.toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" />`
      offset += len
      return arc
    })
    .join('')

  return `<svg viewBox="0 0 100 100" class="donut-svg" aria-label="Checks Distribution">
    <circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="11" />
    <g transform="rotate(-90 50 50)">${arcs}</g>
    <text id="donutCenterVal" x="50" y="52" text-anchor="middle" font-size="16" font-weight="800" fill="var(--text)">${summary.score}%</text>
    <text id="donutCenterLbl" x="50" y="64" text-anchor="middle" font-size="7.5" font-weight="700" fill="var(--muted)">SCORE</text>
  </svg>`
}

// MARK: - HTML Report Builder

const EXT_COLOR_MAP = {
  '.js': '#F59E0B',
  '.mjs': '#FB923C',
  '.cjs': '#FBBF24',
  '.vue': '#10B981',
  '.ts': '#38BDF8',
  '.tsx': '#60A5FA',
  '.jsx': '#FACC15',
  '.webp': '#0EA5E9',
  '.png': '#2DD4BF',
  '.svg': '#A855F7',
  '.md': '#818CF8',
  '.scss': '#EC4899',
  '.css': '#F472B6',
  '.json': '#A3E635',
  '.woff2': '#F43F5E',
}

export function buildHtmlReport(report, markdownText) {
  const presetsJson = safeJson(THEME_PRESETS)
  const reportJson = safeJson(report)
  const markdownJson = safeJson(markdownText)
  const defaultLang = report.lang === 'th' ? 'th' : 'en'
  const rawMode = report.theme?.mode === 'dark' ? 'dark' : 'light'
  const rawAccent = /^#[0-9a-fA-F]{3,8}$/.test(report.theme?.accent || '') ? report.theme.accent : '#66A1FF'
  const defaultMode = esc(rawMode)
  const defaultAccent = esc(rawAccent)
  const defaultFavicon = buildFaviconUri(rawAccent, report.summary.gate)
  const donutSvg = buildStatusDonutSvg(report.summary)
  const cleanSonarHost = safeHref(report.sonar?.hostUrl)

  const maxCheckDur = Math.max(1, ...report.checks.map((c) => c.durationMs || 0))
  const totalTracked = Math.max(1, report.insights?.trackedCount || 1)
  const extPalette = ['#F59E0B', '#10B981', '#0EA5E9', '#818CF8', '#A855F7', '#FB923C', '#F43F5E', '#2DD4BF']
  const getExtColor = (ext, idx) => EXT_COLOR_MAP[ext] || extPalette[idx % extPalette.length]

  const cov = report.testMetrics?.coverage
  const isFullCoveragePass =
    cov &&
    Number(cov.lines) >= 100 &&
    Number(cov.branches) >= 100 &&
    Number(cov.functions) >= 100 &&
    Number(cov.statements) >= 100 &&
    (report.testMetrics?.failedTests ?? 0) === 0 &&
    !(report.testMetrics?.lowCoverageFiles?.length)

  return `<!DOCTYPE html>
<html lang="${defaultLang}" data-theme="${defaultMode}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(report.project.displayName)} — Project Health Report</title>
  <link id="appFavicon" rel="icon" type="image/svg+xml" href="${defaultFavicon}" />
  <style>
    :root {
      --accent: ${defaultAccent};
      --accent-soft: color-mix(in srgb, var(--accent) 12%, transparent);
      --accent-border: color-mix(in srgb, var(--accent) 34%, transparent);
      --bg: #fdfdfe;
      --surface: #ffffff;
      --surface-2: #f1f5f9;
      --text: #0f172a;
      --muted: #64748b;
      --border: #e2e8f0;
      --c-pass: #16a34a; --pass-bg: #dcfce7; --pass-fg: #166534;
      --c-warn: #d97706; --warn-bg: #fef3c7; --warn-fg: #92400e;
      --c-fail: #dc2626; --fail-bg: #fee2e2; --fail-fg: #991b1b;
      --c-crit: #be123c; --crit-bg: #ffe4e6; --crit-fg: #9f1239;
      --c-low: #0284c7; --low-bg: #e0f2fe; --low-fg: #075985;
      --c-info: #64748b; --skip-bg: #f1f5f9; --skip-fg: #475569;
      --radius: 12px;
      --shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    html { scroll-behavior: smooth; }
    html[data-theme="dark"],
    [data-theme="dark"] {
      --bg: #0c0d10;
      --surface: #13151a;
      --surface-2: #1b1e25;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --border: #252932;
      --c-pass: #4ade80; --pass-bg: rgba(34, 197, 94, 0.14); --pass-fg: #86efac;
      --c-warn: #fbbf24; --warn-bg: rgba(245, 158, 11, 0.16); --warn-fg: #fcd34d;
      --c-fail: #f87171; --fail-bg: rgba(239, 68, 68, 0.16); --fail-fg: #fca5a5;
      --c-crit: #fb7185; --crit-bg: rgba(244, 63, 94, 0.22); --crit-fg: #fda4af;
      --c-low: #38bdf8; --low-bg: rgba(56, 189, 248, 0.15); --low-fg: #7dd3fc;
      --c-info: #94a3b8; --skip-bg: rgba(148, 163, 184, 0.14); --skip-fg: #cbd5e1;
      --shadow: none;
    }
    * { box-sizing: border-box; }
    html,
    body,
    .table-card,
    .info-popover,
    .output-modal-body,
    .output-modal-pre,
    pre {
      scrollbar-width: thin;
      scrollbar-color: color-mix(in srgb, var(--muted) 32%, transparent) transparent;
    }
    *::-webkit-scrollbar { width: 8px; height: 8px; }
    *::-webkit-scrollbar-track { background: transparent; }
    *::-webkit-scrollbar-thumb {
      background: color-mix(in srgb, var(--muted) 30%, transparent);
      border: 2px solid transparent;
      background-clip: padding-box;
      border-radius: 999px;
    }
    *::-webkit-scrollbar-thumb:hover {
      background: color-mix(in srgb, var(--accent) 55%, transparent);
      border: 2px solid transparent;
      background-clip: padding-box;
    }
    *::-webkit-scrollbar-corner { background: transparent; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Thai", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      overflow-x: hidden;
    }
    .container { max-width: 1260px; margin: 0 auto; padding: 20px 18px 96px; }

    /* Header & Sticky Nav */
    .topbar {
      padding: 6px 2px 18px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 6px;
    }
    .topbar-main {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px 24px;
      flex-wrap: wrap;
    }
    .topbar-identity { min-width: 0; flex: 1 1 320px; }
    .topbar-kicker {
      display: flex;
      align-items: center;
      gap: 8px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.71rem;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 6px;
    }
    .topbar-ver {
      color: var(--text);
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 1px 6px;
      font-size: 0.69rem;
      letter-spacing: 0.02em;
      text-transform: none;
    }
    .topbar h1 {
      margin: 0;
      font-size: clamp(1.45rem, 2.5vw, 1.88rem);
      font-weight: 800;
      letter-spacing: -0.025em;
      line-height: 1.15;
    }
    .subtitle { color: var(--muted); font-size: 0.88rem; margin: 6px 0 0; }
    .topbar-verdict {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 5px;
      flex-shrink: 0;
    }
    .verdict-label {
      font-size: 0.67rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
    }
    .badge.verdict-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 13px;
      border-radius: 8px;
      font-size: 0.78rem;
      font-weight: 800;
      letter-spacing: 0.05em;
      border: 1px solid color-mix(in srgb, currentColor 24%, transparent);
    }
    .verdict-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
      flex-shrink: 0;
    }
    .meta-strip {
      margin-top: 14px;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 12px;
      font-size: 0.8rem;
      color: var(--muted);
    }
    .meta-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .meta-item svg { color: var(--muted); flex-shrink: 0; }
    .meta-item code {
      font-size: 0.78rem;
      color: var(--text);
      font-weight: 600;
      background: transparent;
      padding: 0;
    }
    .meta-commit {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.74rem;
      color: var(--muted);
    }
    .meta-key { font-size: 0.75rem; color: var(--muted); }
    .meta-item strong { font-weight: 600; color: var(--text); font-size: 0.78rem; }
    .meta-item strong.is-dirty { color: var(--warn-fg); }
    .meta-item time {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.76rem;
      color: var(--text);
      font-variant-numeric: tabular-nums;
    }
    .meta-sep {
      width: 1px;
      height: 12px;
      background: var(--border);
      flex-shrink: 0;
    }
    .meta-chip { background: var(--surface-2); padding: 3px 10px; border-radius: 999px; border: 1px solid var(--border); font-size: 0.77rem; color: var(--muted); }

    .nav-sticky-wrap {
      position: sticky; top: 0; z-index: 30;
      padding: 10px 0 8px; margin-top: 6px;
      display: flex; justify-content: center;
      pointer-events: none;
    }
    .nav-shell {
      pointer-events: auto;
      position: relative;
      display: flex;
      align-items: center;
      width: fit-content;
      max-width: 100%;
      background: color-mix(in srgb, var(--surface) 95%, transparent);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      border: 1px solid var(--border);
      border-radius: 999px;
      box-shadow: var(--shadow);
      overflow: hidden;
      transition: border-color 0.2s ease;
    }
    .nav-sticky-wrap.scrolled .nav-shell { border-color: var(--accent-border); }
    .nav-strip {
      width: 100%;
      padding: 5px 8px;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 4px;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scroll-behavior: smooth;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
    }
    .nav-strip::-webkit-scrollbar { display: none; }
    .nav-shell.can-right:not(.can-left) .nav-strip {
      -webkit-mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 72px), transparent calc(100% - 32px), transparent 100%);
      mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 72px), transparent calc(100% - 32px), transparent 100%);
    }
    .nav-shell.can-left:not(.can-right) .nav-strip {
      -webkit-mask-image: linear-gradient(to right, transparent 0%, transparent 32px, #000 72px, #000 100%);
      mask-image: linear-gradient(to right, transparent 0%, transparent 32px, #000 72px, #000 100%);
    }
    .nav-shell.can-left.can-right .nav-strip {
      -webkit-mask-image: linear-gradient(to right, transparent 0%, transparent 32px, #000 72px, #000 calc(100% - 72px), transparent calc(100% - 32px), transparent 100%);
      mask-image: linear-gradient(to right, transparent 0%, transparent 32px, #000 72px, #000 calc(100% - 72px), transparent calc(100% - 32px), transparent 100%);
    }
    .nav-scroll-btn {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      z-index: 2;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      box-shadow: 0 0 8px 2px var(--surface);
      transition: opacity 0.16s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .nav-scroll-btn.prev { left: 6px; }
    .nav-scroll-btn.next { right: 6px; }
    .nav-shell.can-left .nav-scroll-btn.prev,
    .nav-shell.can-right .nav-scroll-btn.next {
      opacity: 1;
      pointer-events: auto;
    }
    .nav-scroll-btn:hover { border-color: var(--accent); color: var(--accent); }
    .nav-link {
      border: none; background: transparent; cursor: pointer;
      padding: 6px 13px; border-radius: 999px; font-size: 0.79rem; font-weight: 600;
      color: var(--muted); text-decoration: none; white-space: nowrap; flex-shrink: 0; transition: background 0.15s ease, color 0.15s ease;
      font-family: inherit;
    }
    .nav-link:hover { color: var(--accent); background: var(--accent-soft); }
    .nav-link.active { color: #fff; background: var(--accent); }
    .nav-sep { width: 1px; height: 18px; background: var(--border); margin: 0 2px; flex-shrink: 0; }

    body.single-view .report-section { display: none; }
    body.single-view .report-section.tab-visible { display: block; margin-top: 14px; }

    .badge {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 3px 10px; border-radius: 999px; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.03em; white-space: nowrap;
    }
    .b-passed, .b-OK { background: var(--pass-bg); color: var(--pass-fg); }
    .b-warning, .b-WARN, .b-MEDIUM, .b-MAJOR { background: var(--warn-bg); color: var(--warn-fg); }
    .b-failed, .b-ERROR, .b-HIGH { background: var(--fail-bg); color: var(--fail-fg); }
    .b-CRITICAL, .b-BLOCKER { background: var(--crit-bg); color: var(--crit-fg); }
    .b-LOW, .b-PATCH, .b-MINOR { background: var(--low-bg); color: var(--low-fg); }
    .b-skipped, .b-UNKNOWN, .b-INFO { background: var(--skip-bg); color: var(--skip-fg); }

    /* Cards & Grids */
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 215px), 1fr)); gap: 12px; margin-top: 10px; }
    .kpi, .panel {
      background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 16px 18px; box-shadow: var(--shadow);
      transition: border-color 0.18s ease;
    }
    .kpi:hover { border-color: var(--accent-border); }
    .kpi-label { font-size: 0.73rem; color: var(--muted); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .kpi-val { font-size: clamp(1.35rem, 2.5vw, 1.75rem); font-weight: 800; margin-top: 6px; color: var(--accent); font-variant-numeric: tabular-nums; }
    .kpi-sub { font-size: 0.79rem; color: var(--muted); margin-top: 4px; }

    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 14px; margin-top: 14px; }
    /* The panel stretches to the height of its neighbour, so the chart and legend sit centred in it. */
    .breakdown-panel { display: flex; flex-direction: column; }
    .donut-wrap { display: flex; align-items: center; justify-content: center; gap: 20px 36px; flex-wrap: wrap; flex: 1; }
    .donut-svg { width: 148px; height: 148px; flex-shrink: 0; overflow: visible; }
    .donut-seg { cursor: pointer; transition: stroke-width 0.18s ease, opacity 0.18s ease; }
    .donut-seg:hover, .donut-seg.active { stroke-width: 14; }
    .donut-svg.has-hover .donut-seg:not(.active) { opacity: 0.4; }
    .legend { display: grid; grid-template-columns: repeat(2, max-content); gap: 8px 20px; font-size: 0.86rem; }
    .legend-item {
      display: flex; align-items: center; gap: 7px; padding: 5px 9px; border-radius: 8px; white-space: nowrap;
      border: 1px solid transparent; cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
    }
    .legend.has-hover .legend-item:not(.active) { opacity: 0.45; }
    .legend-item:hover, .legend-item.active {
      background: var(--surface-2);
      border-color: var(--seg-color, var(--accent));
    }
    .dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; display: inline-block; margin-right: 6px; }
    .legend-item .dot { margin-right: 0; }

    @keyframes barReveal { from { transform: scaleX(0); } to { transform: scaleX(1); } }
    .dur-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
    .dur-row {
      display: grid; grid-template-columns: 140px 1fr 56px; align-items: center; gap: 10px; font-size: 0.8rem;
      padding: 3px 6px; border-radius: 8px; transition: background 0.15s ease;
    }
    .dur-row:hover { background: var(--surface-2); }
    .dur-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
    .dur-track { height: 8px; background: var(--surface-2); border-radius: 999px; overflow: hidden; }
    .dur-fill {
      height: 100%; background: var(--accent); border-radius: 999px;
      transform-origin: left center; animation: barReveal 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    .dur-time { text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }

    .section { margin-top: 26px; scroll-margin-top: 70px; }
    .section-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px 16px; margin-bottom: 14px; }
    .section-head h2 { margin: 0; font-size: 1.12rem; font-weight: 800; }
    .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 10px 14px; flex-wrap: wrap; margin: 12px 0; }
    .filters { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .pill {
      padding: 5px 12px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface);
      color: var(--muted); font-size: 0.76rem; font-weight: 600; cursor: pointer; transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
    }
    .pill:hover { border-color: var(--accent); color: var(--accent); }
    .pill.active { background: var(--accent); color: #fff; border-color: var(--accent); }
    .search-input {
      height: 34px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--border);
      background: var(--surface); color: var(--text); font-size: 0.83rem; min-width: 215px;
    }
    .search-input.search-sm { height: 30px; padding: 0 11px; font-size: 0.78rem; min-width: 195px; background: var(--surface-2); }
    .search-input:focus { outline: 2px solid var(--accent-soft); border-color: var(--accent); }

    .subblock { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
    .panel > .subblock:first-child { margin-top: 0; padding-top: 0; border-top: none; }
    .subblock-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .subblock-title { font-size: 0.84rem; font-weight: 700; color: var(--text); }
    .subblock-banner {
      margin: 10px 0 12px; padding: 10px 12px;
      background: var(--surface-2); border: 1px solid var(--border); border-radius: 9px;
      display: flex; align-items: center; justify-content: space-between; gap: 10px 14px; flex-wrap: wrap;
    }

    .table-footer {
      display: flex; align-items: center; justify-content: space-between; gap: 10px 14px; flex-wrap: wrap;
      margin-top: 12px; font-size: 0.77rem; color: var(--muted);
    }
    .pager { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pager-dd { position: relative; display: inline-flex; align-items: center; }
    .pager-dd-btn {
      background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
      border-radius: 8px; padding: 0 11px 0 12px; height: 28px; gap: 8px;
      display: inline-flex; align-items: center; justify-content: space-between;
      font-size: 0.74rem; font-weight: 600; cursor: pointer; font-family: inherit;
      white-space: nowrap; transition: border-color 0.15s ease, color 0.15s ease;
    }
    .pager-dd-btn:hover, .pager-dd.open .pager-dd-btn { border-color: var(--accent); color: var(--accent); }
    .pager-dd-chev {
      width: 13px; height: 13px; color: var(--muted); flex-shrink: 0;
      transition: transform 0.15s ease, color 0.15s ease;
    }
    .pager-dd-btn:hover .pager-dd-chev, .pager-dd.open .pager-dd-chev { color: var(--accent); }
    .pager-dd.open .pager-dd-chev { transform: rotate(180deg); }
    .pager-dd-menu {
      position: absolute; bottom: calc(100% + 6px); left: 0; min-width: 100%; z-index: 60;
      background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
      padding: 4px; box-shadow: 0 8px 20px rgba(0, 0, 0, 0.12);
      display: none; flex-direction: column; gap: 2px;
    }
    .pager-dd.open .pager-dd-menu { display: flex; }
    .pager-dd-opt {
      border: none; background: transparent; color: var(--text); text-align: left;
      padding: 6px 10px; border-radius: 7px; font-size: 0.74rem; font-weight: 600;
      cursor: pointer; white-space: nowrap; font-family: inherit;
      transition: background 0.12s ease, color 0.12s ease;
    }
    .pager-dd-opt:hover { background: var(--surface-2); }
    .pager-dd-opt.active { background: var(--accent); color: #fff; font-weight: 700; }
    .pager-btn {
      background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
      border-radius: 8px; height: 28px; min-width: 28px; padding: 0 9px; font-size: 0.82rem; font-weight: 700;
      display: inline-flex; align-items: center; justify-content: center; line-height: 1;
      cursor: pointer; transition: border-color 0.15s ease, color 0.15s ease;
    }
    .pager-btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
    .pager-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .pager-page { font-variant-numeric: tabular-nums; font-weight: 700; color: var(--text); padding: 0 4px; font-size: 0.75rem; }
    .code-copy-inline { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .code-copy-inline code { background: var(--surface-2); border: 1px solid var(--border); border-radius: 6px; padding: 2px 7px; font-size: 0.73rem; }
    .empty-state {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
      text-align: center; padding: 28px 18px; color: var(--muted);
      background: var(--surface); border: 1px dashed var(--border); border-radius: var(--radius);
    }
    .table-card .empty-state { border: none; border-radius: 0; background: transparent; padding: 26px 16px; }
    .empty-icon {
      width: 38px; height: 38px; border-radius: 50%; background: var(--surface-2);
      border: 1px solid var(--border); display: inline-flex; align-items: center; justify-content: center; color: var(--muted);
    }
    .empty-title { font-size: 0.88rem; font-weight: 700; color: var(--text); }
    .empty-desc { font-size: 0.78rem; color: var(--muted); max-width: 420px; }

    .checks-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      align-items: stretch;
    }
    @media (max-width: 1040px) { .checks-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 680px) { .checks-grid { grid-template-columns: minmax(0, 1fr); } }
    .check-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 15px 17px; box-shadow: var(--shadow);
      display: flex; flex-direction: column; justify-content: space-between;
      min-width: 0; height: 100%; overflow: hidden;
      transition: border-color 0.18s ease;
    }
    .info-btn {
      width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--border);
      background: var(--surface-2); color: var(--muted); font-size: 0.72rem; font-weight: 700;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
      transition: 0.15s ease; flex-shrink: 0; padding: 0;
    }
    .info-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
    .info-popover {
      position: fixed; top: 16px; left: 16px; z-index: 80; width: min(370px, calc(100vw - 24px));
      max-height: calc(100vh - 32px); overflow-y: auto;
      background: var(--surface);
      border: 1px solid var(--border); border-radius: 12px; padding: 15px 17px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
      visibility: hidden; opacity: 0; transform: translateY(4px); pointer-events: none;
      transition: opacity 0.15s ease, transform 0.18s ease, visibility 0.15s ease;
    }
    .info-popover.open { visibility: visible; opacity: 1; transform: translateY(0); pointer-events: auto; }
    .info-pop-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
    .info-pop-title { font-weight: 800; font-size: 0.92rem; color: var(--text); }
    .info-pop-tabs {
      display: flex; gap: 4px; background: var(--surface-2); border: 1px solid var(--border);
      border-radius: 9px; padding: 3px; margin: 2px 0 10px;
    }
    .info-pop-tab {
      flex: 1; border: none; background: transparent; color: var(--muted);
      font-size: 0.76rem; font-weight: 700; padding: 5px 8px; border-radius: 6px;
      cursor: pointer; transition: background 0.15s ease, color 0.15s ease; white-space: nowrap;
    }
    .info-pop-tab:hover { color: var(--text); }
    .info-pop-tab.active { background: var(--accent); color: #fff; }
    .info-pop-body { font-size: 0.82rem; color: var(--muted); line-height: 1.55; }
    .info-pop-steps { margin: 8px 0 0; padding-left: 18px; font-size: 0.8rem; color: var(--text); }
    .info-pop-steps li { margin-bottom: 8px; }
    /* A command inside a step lines up with the commands below the list, not with the step text. */
    .info-pop-steps .info-pop-cmd { margin-top: 6px; margin-left: -18px; }
    .info-pop-cmd {
      margin-top: 10px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
      background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.74rem; color: var(--text);
    }
    .info-pop-cmd span { min-width: 0; overflow-wrap: anywhere; }
    .check-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; min-width: 0; }
    .check-head-main { min-width: 0; flex: 1; }
    .check-title { font-weight: 700; font-size: 0.95rem; max-width: 100%; overflow-wrap: break-word; }
    .check-card .check-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .check-summary {
      font-size: 0.82rem; color: var(--muted); margin-top: 6px;
      line-height: 1.45; min-height: calc(1.45em * 2);
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
      overflow: hidden; overflow-wrap: anywhere;
    }
    .check-foot { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .check-output-slot { min-height: 24px; display: flex; align-items: center; }
    .output-link {
      border: none; background: transparent; padding: 2px 0; margin: 0;
      font-family: inherit; font-size: 0.79rem; font-weight: 600; color: var(--accent);
      cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
    }
    .output-link:hover { text-decoration: underline; }
    .check-meta { font-size: 0.76rem; color: var(--muted); display: flex; justify-content: space-between; align-items: center; gap: 8px; min-width: 0; }
    .cmd-empty { font-size: 0.73rem; color: var(--muted); padding: 3px 0; border: 1px solid transparent; line-height: 1.25; }
    .cmd-btn {
      background: var(--surface-2); border: 1px solid var(--border); color: var(--muted);
      border-radius: 6px; padding: 3px 8px; font-size: 0.73rem; line-height: 1.25; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      cursor: pointer; flex: 1; min-width: 0; max-width: 100%; text-align: left;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .cmd-btn:hover { border-color: var(--accent); color: var(--accent); }

    .ui-tooltip {
      position: fixed; top: 0; left: 0; z-index: 120;
      max-width: min(380px, calc(100vw - 24px));
      background: var(--text); color: var(--surface);
      padding: 7px 11px; border-radius: 8px;
      font-size: 0.76rem; font-weight: 500; line-height: 1.45;
      word-break: break-word; pointer-events: none;
      opacity: 0; visibility: hidden; transform: translateY(3px);
      transition: opacity 0.12s ease, transform 0.12s ease, visibility 0.12s ease;
    }
    .ui-tooltip.show { opacity: 1; visibility: visible; transform: translateY(0); }

    .output-modal-backdrop {
      position: fixed; inset: 0; z-index: 100;
      background: rgba(15, 23, 42, 0.56); backdrop-filter: blur(2px);
      display: flex; align-items: center; justify-content: center; padding: 16px;
      opacity: 0; visibility: hidden; pointer-events: none;
      transition: opacity 0.16s ease, visibility 0.16s ease;
    }
    .output-modal-backdrop.open { opacity: 1; visibility: visible; pointer-events: auto; }
    .output-modal {
      width: min(760px, 100%); max-height: min(84vh, 720px);
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
      display: flex; flex-direction: column; overflow: hidden;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.22);
      transform: translateY(6px); transition: transform 0.18s ease;
    }
    .output-modal-backdrop.open .output-modal { transform: translateY(0); }
    .output-modal-head {
      padding: 14px 18px; border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .output-modal-title-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; flex: 1; }
    .output-modal-title { font-weight: 800; font-size: 0.98rem; color: var(--text); overflow-wrap: anywhere; }
    .output-modal-meta {
      padding: 10px 18px; background: var(--surface-2); border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    }
    .output-modal-cmd { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; color: var(--text); word-break: break-all; }
    .output-modal-body { padding: 14px 18px; overflow-y: auto; flex: 1; min-height: 0; }
    .output-modal-summary { font-size: 0.84rem; color: var(--muted); line-height: 1.5; margin-bottom: 10px; overflow-wrap: anywhere; }
    .output-modal-pre {
      margin: 0; padding: 12px 14px; border-radius: 8px; background: var(--surface-2);
      border: 1px solid var(--border); font-size: 0.77rem; line-height: 1.5;
      overflow-x: auto; white-space: pre-wrap; word-break: break-word; max-height: none;
    }
    .output-modal-foot {
      padding: 12px 18px; border-top: 1px solid var(--border);
      display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap;
    }

    details { margin-top: 10px; }
    summary {
      font-size: 0.8rem; color: var(--accent); cursor: pointer; font-weight: 600;
      display: inline-flex; align-items: center; gap: 6px; list-style: none; padding: 2px 0;
    }
    summary::-webkit-details-marker { display: none; }
    summary::before {
      content: ''; width: 6px; height: 6px;
      border-right: 1.8px solid currentColor; border-bottom: 1.8px solid currentColor;
      transform: rotate(-45deg); transition: transform 0.15s ease; margin-right: 2px;
    }
    details[open] > summary::before { transform: rotate(45deg); margin-top: -3px; }
    pre {
      margin: 8px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--surface-2);
      border: 1px solid var(--border); font-size: 0.76rem; overflow-x: auto; max-height: 260px; white-space: pre-wrap; word-break: break-word;
    }

    .cov-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); gap: 12px; }
    .cov-pass-card {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      text-align: center; padding: 28px 20px; min-height: 220px;
    }
    .cov-pass-icon {
      width: 48px; height: 48px; border-radius: 50%;
      background: var(--pass-bg); color: var(--pass-fg); border: 1px solid color-mix(in srgb, var(--c-pass) 30%, transparent);
      display: inline-flex; align-items: center; justify-content: center; margin-bottom: 12px;
    }
    .cov-pass-title { font-size: 1.02rem; font-weight: 800; color: var(--text); }
    .cov-pass-desc { font-size: 0.83rem; color: var(--muted); margin-top: 6px; max-width: 340px; line-height: 1.55; }
    .cov-pass-pills { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 14px; }
    .cov-pass-pill {
      background: var(--surface-2); border: 1px solid var(--border); border-radius: 999px;
      padding: 4px 12px; font-size: 0.77rem; font-weight: 600; color: var(--text);
    }
    .cov-bar-wrap { height: 7px; background: var(--surface-2); border-radius: 999px; overflow: hidden; margin-top: 8px; }
    .cov-bar {
      height: 100%; background: var(--accent); border-radius: 999px;
      transform-origin: left center; animation: barReveal 0.6s cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    .sonar-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .sonar-summary { font-size: 0.83rem; color: var(--muted); margin-top: 6px; line-height: 1.5; }
    .sonar-metrics-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr));
      gap: 10px; margin-top: 12px;
    }
    .sonar-tile {
      display: block; text-decoration: none; color: inherit;
      background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px;
      padding: 11px 13px; transition: border-color 0.15s ease, background 0.15s ease;
    }
    a.sonar-tile:hover { text-decoration: none; border-color: var(--accent); background: var(--surface); }
    .sonar-tile-top {
      display: flex; justify-content: space-between; align-items: center; gap: 6px;
      font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted);
    }
    .sonar-tile-val { font-size: 1.38rem; font-weight: 800; color: var(--text); margin-top: 4px; font-variant-numeric: tabular-nums; }
    .sonar-tile-val.is-warn { color: var(--warn-fg); }
    .sonar-tile-val.is-fail { color: var(--fail-fg); }
    .sonar-tile-sub { font-size: 0.74rem; color: var(--muted); margin-top: 3px; }
    .sonar-grade {
      display: inline-flex; align-items: center; justify-content: center;
      width: 20px; height: 20px; border-radius: 6px; font-size: 0.72rem; font-weight: 800;
    }
    .sonar-grade.g-A { background: var(--pass-bg); color: var(--pass-fg); }
    .sonar-grade.g-B, .sonar-grade.g-C { background: var(--warn-bg); color: var(--warn-fg); }
    .sonar-grade.g-D, .sonar-grade.g-E { background: var(--fail-bg); color: var(--fail-fg); }
    .sonar-conds { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
    .sonar-hint {
      margin-top: 10px; font-size: 0.76rem; color: var(--muted);
      background: var(--surface-2); border: 1px dashed var(--border); border-radius: 8px; padding: 8px 11px;
    }

    .stack-bar { display: flex; height: 11px; border-radius: 999px; overflow: hidden; margin-top: 10px; background: var(--surface-2); }
    .stack-seg { transition: opacity 0.15s ease; cursor: pointer; }
    .stack-bar.has-hover .stack-seg:not(.active) { opacity: 0.35; }
    .stack-bar .stack-seg:hover, .stack-seg.active { opacity: 1 !important; }
    .stack-chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 10px; }
    .chip {
      display: inline-flex; align-items: center; gap: 2px;
      background: var(--surface-2); border: 1px solid var(--border); padding: 4px 10px; border-radius: 8px; font-size: 0.77rem;
      transition: border-color 0.15s ease, opacity 0.15s ease, background 0.15s ease;
    }
    .chip.ext-chip { cursor: pointer; }
    .stack-chips.has-hover .ext-chip:not(.active) { opacity: 0.45; }
    .chip.ext-chip:hover, .chip.ext-chip.active {
      opacity: 1 !important;
      border-color: var(--ext-color, var(--accent));
      background: var(--surface);
    }

    .table-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; box-shadow: var(--shadow); }
    table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    th, td { padding: 9px 13px; text-align: left; border-bottom: 1px solid var(--border); vertical-align: middle; }
    th:last-child, td:last-child { padding-right: 16px; }
    th { background: var(--surface-2); font-weight: 700; font-size: 0.73rem; text-transform: uppercase; color: var(--muted); white-space: nowrap; }
    tr:last-child td { border-bottom: none; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.79rem; overflow-wrap: break-word; word-break: normal; }
    a { color: var(--accent); text-decoration: none; font-weight: 600; cursor: pointer; }
    a:hover { text-decoration: underline; }

    .btn {
      background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
      padding: 6px 11px; border-radius: 8px; font-size: 0.8rem; font-weight: 600; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
    }
    .btn:hover { border-color: var(--accent); color: var(--accent); }
    .btn-sm { padding: 4px 10px; font-size: 0.75rem; }
    .btn-primary { background: var(--accent); color: #fff; border-color: var(--accent); }
    .btn-primary:hover { opacity: 0.92; color: #fff; }

    .toast {
      position: fixed; bottom: 88px; right: 24px; background: var(--text); color: var(--surface);
      padding: 9px 14px; border-radius: 8px; font-size: 0.82rem; font-weight: 600;
      opacity: 0; transform: translateY(6px); pointer-events: none; transition: 0.18s ease; z-index: 90;
    }
    .toast.show { opacity: 1; transform: translateY(0); }

    /* Floating Action Button & Controls Panel */
    .fab-wrap {
      position: fixed; bottom: 24px; right: 24px; z-index: 50;
      display: flex; flex-direction: column; align-items: flex-end; gap: 12px;
      pointer-events: none;
    }
    .fab-panel {
      width: 312px; padding: 16px 18px; border-radius: 14px;
      background: var(--surface);
      border: 1px solid var(--border);
      box-shadow: 0 8px 22px rgba(0, 0, 0, 0.12);
      visibility: hidden; opacity: 0; transform: translateY(8px); transform-origin: bottom right;
      pointer-events: none; transition: opacity 0.18s ease, transform 0.2s ease, visibility 0.18s ease;
    }
    .fab-wrap.open .fab-panel { visibility: visible; opacity: 1; transform: translateY(0); pointer-events: auto; }
    .fab-section { padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid var(--border); }
    .fab-group-title { font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 9px; }
    .fab-mode-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
    .fab-swatches { display: flex; gap: 9px; align-items: center; flex-wrap: wrap; padding: 4px 2px; }
    .swatch {
      width: 22px; height: 22px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; padding: 0;
      transition: transform 0.15s ease;
    }
    .swatch:hover { transform: scale(1.12); }
    .swatch.active { border-color: var(--surface); box-shadow: 0 0 0 2px var(--accent); }
    .color-pick-wrap {
      width: 22px; height: 22px; border-radius: 50%; overflow: hidden; border: 2px dashed var(--border);
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer; position: relative;
    }
    .color-pick-wrap input[type="color"] {
      appearance: none; -webkit-appearance: none; width: 30px; height: 30px;
      border: none; padding: 0; margin: 0; background: none; cursor: pointer;
    }
    .color-pick-wrap input[type="color"]::-webkit-color-swatch-wrapper { padding: 0; }
    .color-pick-wrap input[type="color"]::-webkit-color-swatch { border: none; border-radius: 50%; }
    .fab-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .fab-actions .btn { justify-content: center; width: 100%; font-size: 0.8rem; padding: 8px 10px; }
    .fab-actions .btn-full { grid-column: 1 / -1; }
    .fab-btn {
      pointer-events: auto;
      width: 48px; height: 48px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.14); cursor: pointer;
      background: var(--accent); color: #fff;
      display: inline-flex; align-items: center; justify-content: center;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16);
      transition: transform 0.18s ease, opacity 0.15s ease;
    }
    .fab-btn:hover { transform: translateY(-1px); opacity: 0.94; }
    .fab-btn:active { transform: scale(0.96); }
    .fab-btn svg { width: 20px; height: 20px; transition: transform 0.22s ease; }
    .fab-wrap.open .fab-btn svg { transform: rotate(45deg); }

    /* Responsive Breakpoints */
    @media (max-width: 768px) {
      .container { padding: 14px 12px 88px; }
      .topbar { padding: 4px 0 14px; }
      .search-input, .search-input.search-sm { width: 100%; min-width: 0; }
      .dur-row { grid-template-columns: 110px 1fr 48px; font-size: 0.76rem; }
      th, td { padding: 8px 10px; font-size: 0.77rem; }
    }
    @media (max-width: 560px) {
      .topbar-verdict { align-items: flex-start; }
      .meta-sep { display: none; }
      .meta-strip { gap: 6px 14px; }
    }
    @media (max-width: 480px) {
      .kpi-grid, .cov-grid { grid-template-columns: 1fr 1fr; gap: 10px; }
      .kpi { padding: 12px 14px; }
      .fab-wrap { bottom: 16px; right: 16px; }
      .fab-panel { width: calc(100vw - 32px); max-width: 312px; }
      .toast { right: 16px; bottom: 78px; left: 16px; text-align: center; }
    }

    @page {
      size: A4;
      margin: 14mm 10mm 13mm 10mm;
      @top-left { content: ""; }
      @top-center { content: ""; }
      @top-right {
        content: ${cssString(`${report.project.displayName} — Project Health Report`)};
        font-size: 7.5pt;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Thai", sans-serif;
        color: #64748b;
      }
      @bottom-left { content: ""; }
      @bottom-center { content: ""; }
      @bottom-right {
        content: counter(page) " / " counter(pages);
        font-size: 7.5pt;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Thai", sans-serif;
        color: #64748b;
        font-variant-numeric: tabular-nums;
      }
    }
    @page :first {
      @top-right { content: ""; }
    }
    @media print {
      *, *::before, *::after {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        animation: none !important;
        transition: none !important;
      }
      .no-print { display: none !important; }
      :root,
      html[data-theme="dark"],
      [data-theme="dark"],
      html,
      body {
        --bg: #ffffff;
        --surface: #ffffff;
        --surface-2: #f8fafc;
        --text: #0f172a;
        --muted: #475569;
        --border: #cbd5e1;
        --c-pass: #16a34a; --pass-bg: #dcfce7; --pass-fg: #166534;
        --c-warn: #d97706; --warn-bg: #fef3c7; --warn-fg: #92400e;
        --c-fail: #dc2626; --fail-bg: #fee2e2; --fail-fg: #991b1b;
        --c-crit: #be123c; --crit-bg: #ffe4e6; --crit-fg: #9f1239;
        --c-low: #0284c7; --low-bg: #e0f2fe; --low-fg: #075985;
        --c-info: #64748b; --skip-bg: #f1f5f9; --skip-fg: #475569;
        --shadow: none;
        background: #ffffff !important;
        color: #0f172a !important;
        overflow: visible !important;
        font-size: 13px;
      }
      body.single-view .report-section { display: block !important; }
      .container { max-width: 100% !important; width: 100% !important; padding: 0 !important; margin: 0 !important; }
      .section { margin-top: 18px !important; }
      .section-head { margin-bottom: 10px !important; }
      .section-head, h2, .subblock-head, .sonar-head { break-after: avoid !important; page-break-after: avoid !important; }

      .kpi-grid, .cov-grid {
        grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
        gap: 8px !important;
      }
      .kpi { padding: 10px 12px !important; box-shadow: none !important; }
      .two-col { grid-template-columns: minmax(0, 1fr) !important; gap: 12px !important; }
      #overview .two-col { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 10px !important; }
      #overview .donut-wrap { gap: 10px !important; flex-wrap: nowrap !important; }
      #overview .donut-svg { width: 84px !important; height: 84px !important; }
      #overview .legend { min-width: 0 !important; font-size: 0.74rem !important; gap: 4px 6px !important; }
      #overview .legend-item { white-space: normal !important; padding: 3px 6px !important; }
      .dur-row { grid-template-columns: minmax(90px, 125px) 1fr 46px !important; gap: 6px !important; break-inside: avoid !important; page-break-inside: avoid !important; }
      .dur-name { white-space: normal !important; overflow: visible !important; text-overflow: clip !important; overflow-wrap: anywhere !important; }

      .checks-grid { display: flex !important; flex-wrap: wrap !important; gap: 9px !important; align-items: stretch !important; }
      .check-card {
        flex: 0 0 calc(50% - 5px) !important;
        width: calc(50% - 5px) !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        height: auto !important;
        overflow: visible !important;
        padding: 10px 12px !important;
        box-shadow: none !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
      .check-card .check-title {
        white-space: normal !important;
        overflow: visible !important;
        text-overflow: clip !important;
        overflow-wrap: anywhere !important;
        font-size: 0.88rem !important;
      }
      .check-summary {
        display: block !important;
        -webkit-line-clamp: unset !important;
        min-height: 0 !important;
        overflow: visible !important;
        font-size: 0.78rem !important;
      }
      .check-output-slot, .output-link, .cmd-btn, .cmd-empty { display: none !important; }
      .check-foot { margin-top: 8px !important; gap: 0 !important; }
      .check-meta { justify-content: flex-end !important; font-size: 0.72rem !important; }

      .panel {
        padding: 12px 14px !important;
        box-shadow: none !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      .topbar { padding: 0 0 12px !important; margin-bottom: 10px !important; }
      .topbar, .kpi, .cov-pass-card, .sonar-tile, .donut-wrap, .stack-bar {
        box-shadow: none !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
      .sonar-metrics-grid { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; gap: 8px !important; }
      .sonar-metrics-grid:has(> :nth-child(5)) { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
      .sonar-tile { padding: 8px 10px !important; }
      .sonar-tile-val { font-size: 1.15rem !important; }

      .badge {
        border: 1px solid color-mix(in srgb, currentColor 28%, transparent) !important;
        font-size: 0.66rem !important;
        padding: 2px 7px !important;
      }
      .dur-track, .cov-bar-wrap { border: 1px solid var(--border) !important; }
      pre {
        max-height: none !important;
        overflow: visible !important;
        white-space: pre-wrap !important;
        word-break: break-word !important;
      }

      .table-card {
        overflow: visible !important;
        box-shadow: none !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      table { width: 100% !important; table-layout: auto !important; font-size: 0.72rem !important; line-height: 1.42 !important; }
      thead { display: table-header-group !important; }
      tbody { display: table-row-group !important; }
      tr { break-inside: avoid !important; page-break-inside: avoid !important; }
      tbody tr:nth-child(even) td { background: #f8fafc !important; }
      th, td {
        padding: 6px 8px !important;
        vertical-align: top !important;
      }
      th {
        white-space: normal !important;
        overflow-wrap: normal !important;
        word-break: normal !important;
        font-size: 0.66rem !important;
        letter-spacing: 0.03em !important;
        background: #f1f5f9 !important;
        border-bottom: 1.5px solid var(--border) !important;
      }
      td {
        overflow-wrap: break-word !important;
        word-break: normal !important;
      }
      td .meta-chip {
        display: inline-block !important;
        padding: 2px 6px !important;
        border-radius: 5px !important;
        font-size: 0.62rem !important;
        font-weight: 700 !important;
        white-space: nowrap !important;
        overflow-wrap: normal !important;
        background: #f1f5f9 !important;
      }
      code, a { overflow-wrap: anywhere !important; word-break: break-word !important; }
      td[style*="max-width"] { max-width: none !important; }
      .code-copy-inline { display: block !important; }
      .code-copy-inline code { display: block !important; white-space: pre-wrap !important; max-width: 100% !important; }

      /* PDF Table Column Pruning & Width Proportions */
      #sonarIssuesBlock th:nth-child(6),
      #sonarIssuesBlock td:not([colspan]):nth-child(6) { display: none !important; }
      #sonarIssuesBlock th:nth-child(1), #sonarIssuesBlock td:not([colspan]):nth-child(1),
      #sonarIssuesBlock th:nth-child(2), #sonarIssuesBlock td:not([colspan]):nth-child(2) { width: 1%; white-space: nowrap !important; }
      #sonarIssuesBlock th:nth-child(3), #sonarIssuesBlock td:not([colspan]):nth-child(3) { width: 35%; }
      #sonarIssuesBlock th:nth-child(5), #sonarIssuesBlock td:not([colspan]):nth-child(5) { width: 1%; white-space: nowrap !important; text-align: right; }

      #sonarHotspotsBlock th:nth-child(5),
      #sonarHotspotsBlock td:not([colspan]):nth-child(5) { display: none !important; }
      #sonarHotspotsBlock th:nth-child(1), #sonarHotspotsBlock td:not([colspan]):nth-child(1),
      #sonarHotspotsBlock th:nth-child(2), #sonarHotspotsBlock td:not([colspan]):nth-child(2) { width: 1%; white-space: nowrap !important; }
      #sonarHotspotsBlock th:nth-child(3), #sonarHotspotsBlock td:not([colspan]):nth-child(3) { width: 35%; }

      #pentestAlertsBlock th:nth-child(4),
      #pentestAlertsBlock td:not([colspan]):nth-child(4) { display: none !important; }
      #pentestAlertsBlock th:nth-child(1), #pentestAlertsBlock td:not([colspan]):nth-child(1) { width: 1%; white-space: nowrap !important; }
      #pentestAlertsBlock th:nth-child(3), #pentestAlertsBlock td:not([colspan]):nth-child(3) { width: 1%; white-space: nowrap !important; text-align: right; font-variant-numeric: tabular-nums; }

      #vulnTableCard th { white-space: nowrap !important; }
      #vulnTableCard td:not([colspan]):nth-child(1), #vulnTableCard td:not([colspan]):nth-child(2) { width: 1%; white-space: nowrap !important; }
      #appsecHeadersBlock th:nth-child(1), #appsecHeadersBlock td:not([colspan]):nth-child(1) { width: 1%; white-space: nowrap !important; }
      #appsecFindingsBlock th:nth-child(1), #appsecFindingsBlock td:not([colspan]):nth-child(1),
      #appsecFindingsBlock th:nth-child(2), #appsecFindingsBlock td:not([colspan]):nth-child(2) { width: 1%; white-space: nowrap !important; }
      #appsecMisconfigsBlock th:nth-child(1), #appsecMisconfigsBlock td:not([colspan]):nth-child(1) { width: 1%; white-space: nowrap !important; }
      #bundleChunksBlock th:nth-child(2), #bundleChunksBlock td:not([colspan]):nth-child(2),
      #bundleChunksBlock th:nth-child(5), #bundleChunksBlock td:not([colspan]):nth-child(5),
      #depsOutdatedBlock th:nth-child(5), #depsOutdatedBlock td:not([colspan]):nth-child(5),
      #depsOutdatedBlock th:nth-child(6), #depsOutdatedBlock td:not([colspan]):nth-child(6) { width: 1%; white-space: nowrap !important; }
      #sonarCovBlock th:nth-child(3), #sonarCovBlock td:not([colspan]):nth-child(3),
      #sonarCovBlock th:nth-child(4), #sonarCovBlock td:not([colspan]):nth-child(4),
      #sonarCovBlock th:nth-child(5), #sonarCovBlock td:not([colspan]):nth-child(5),
      #bundleChunksBlock th:nth-child(3), #bundleChunksBlock td:not([colspan]):nth-child(3),
      #bundleChunksBlock th:nth-child(4), #bundleChunksBlock td:not([colspan]):nth-child(4),
      #slowSuitesBlock th:nth-child(2), #slowSuitesBlock td:not([colspan]):nth-child(2),
      #slowSuitesBlock th:nth-child(3), #slowSuitesBlock td:not([colspan]):nth-child(3),
      #lowCovFilesBlock th:nth-child(2), #lowCovFilesBlock td:not([colspan]):nth-child(2),
      #lowCovFilesBlock th:nth-child(3), #lowCovFilesBlock td:not([colspan]):nth-child(3),
      #largestFilesBlock th:nth-child(2), #largestFilesBlock td:not([colspan]):nth-child(2) { width: 1%; white-space: nowrap !important; text-align: right; }
      #depsOutdatedBlock th { white-space: nowrap !important; }
    }
  </style>
</head>
<body>
  <div class="container" id="reportRoot">
    <header class="topbar">
      <div class="topbar-main">
        <div class="topbar-identity">
          <div class="topbar-kicker">
            <span>Project Health Report</span>
            <span class="topbar-ver">v${esc(report.project.version)}</span>
          </div>
          <h1>${esc(report.project.displayName)}</h1>
          ${report.project.description ? `<p class="subtitle">${esc(report.project.description)}</p>` : ''}
        </div>
        <div class="topbar-verdict">
          <span class="verdict-label">Release Gate</span>
          <span class="badge b-${esc(report.summary.gate)} verdict-pill">
            <span class="verdict-dot" aria-hidden="true"></span>
            <span>${esc(report.summary.gate.toUpperCase())}</span>
          </span>
        </div>
      </div>
      <div class="meta-strip">
        <span class="meta-item">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>
          <code>${esc(report.git.branch)}</code>
          <span class="meta-commit">${esc(report.git.commit)}</span>
        </span>
        <span class="meta-sep" aria-hidden="true"></span>
        <span class="meta-item">
          <span class="meta-key">PM</span>
          <code>${esc(report.packageManager)}</code>
        </span>
        ${
          report.stack?.label
            ? `<span class="meta-sep" aria-hidden="true"></span>
        <span class="meta-item">
          <span class="meta-key">Stack</span>
          <code>${esc(report.stack.label)}</code>
        </span>`
            : ''
        }
        <span class="meta-sep" aria-hidden="true"></span>
        <span class="meta-item">
          <span class="meta-key">Working Tree</span>
          <strong class="${(report.git?.dirtyFiles ?? 0) > 0 ? 'is-dirty' : ''}">${(report.git?.dirtyFiles ?? 0) > 0 ? `${report.git.dirtyFiles} uncommitted` : 'Clean'}</strong>
        </span>
        <span class="meta-sep" aria-hidden="true"></span>
        <span class="meta-item">
          <span class="meta-key">Generated</span>
          <time>${esc(report.generatedAt)}</time>
        </span>
      </div>
    </header>

    <div class="nav-sticky-wrap no-print" id="navSticky">
      <div class="nav-shell" id="navShell">
        <button type="button" class="nav-scroll-btn prev" id="navPrevBtn" aria-label="Scroll navigation left" tabindex="-1">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <nav class="nav-strip" id="navStrip" aria-label="Report Sections">
          <button type="button" class="nav-link active" data-tab="all" data-i18n="navAll">All</button>
          <span class="nav-sep"></span>
          <button type="button" class="nav-link" data-tab="overview" data-i18n="navOverview">Overview</button>
          <button type="button" class="nav-link" data-tab="checks" data-i18n="navChecks">Checks</button>
          <button type="button" class="nav-link" data-tab="tests" data-i18n="navTests">Tests &amp; Coverage</button>
          <button type="button" class="nav-link" data-tab="security" data-i18n="navSecurity">Security</button>
          ${report.bundle || report.depsAudit ? '<button type="button" class="nav-link" data-tab="bundle" data-i18n="navBundle">Bundle &amp; Deps</button>' : ''}
          <button type="button" class="nav-link" data-tab="codebase" data-i18n="navCodebase">Codebase &amp; Stack</button>
        </nav>
        <button type="button" class="nav-scroll-btn next" id="navNextBtn" aria-label="Scroll navigation right" tabindex="-1">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
      </div>
    </div>

    <section class="section report-section" id="overview" data-section="overview" style="margin-top:10px;">
      <div class="kpi-grid">
        <div class="kpi">
          <div class="check-top"><div class="kpi-label" data-i18n="kpiHealth">Health Score</div><button type="button" class="info-btn no-print" onclick="openHelp('health', event)" title="Info">i</button></div>
          <div class="kpi-val">${report.summary.score}%</div>
          <div class="kpi-sub">${report.summary.passed} pass · ${report.summary.failed} fail · ${report.summary.warnings} warn · ${report.summary.skipped} skip</div>
        </div>
        <div class="kpi">
          <div class="check-top"><div class="kpi-label" data-i18n="kpiTests">Unit Tests</div><button type="button" class="info-btn no-print" onclick="openHelp('test', event)" title="Info">i</button></div>
          <div class="kpi-val">${report.testMetrics?.totalTests != null ? `${report.testMetrics.passedTests}/${report.testMetrics.totalTests}` : '—'}</div>
          <div class="kpi-sub">${report.testMetrics?.coverage?.lines != null ? `Lines: ${report.testMetrics.coverage.lines}%${report.testMetrics.totalSuites != null ? ` · ${report.testMetrics.totalSuites} suites` : ''}` : 'Coverage not reported'}</div>
        </div>
        <div class="kpi">
          <div class="check-top"><div class="kpi-label" data-i18n="kpiSecurity">Security</div><button type="button" class="info-btn no-print" onclick="openHelp('security', event)" title="Info">i</button></div>
          <div class="kpi-val">${report.vulnerabilities.length}</div>
          <div class="kpi-sub">Crit: ${report.securitySummary.CRITICAL} · High: ${report.securitySummary.HIGH} · Med: ${report.securitySummary.MEDIUM}</div>
        </div>
        <div class="kpi">
          <div class="check-top"><div class="kpi-label" data-i18n="kpiDuration">Duration</div><button type="button" class="info-btn no-print" onclick="openHelp('duration', event)" title="Info">i</button></div>
          <div class="kpi-val" title="Total check sum: ${((report.summary.sumDurationMs ?? report.summary.totalDurationMs) / 1000).toFixed(1)}s">${(report.summary.totalDurationMs / 1000).toFixed(1)}s</div>
          <div class="kpi-sub">${report.insights?.trackedCount || 0} files${report.project.dependenciesCount == null ? '' : ` · ${report.project.dependenciesCount} deps`}</div>
        </div>
      </div>

      <div class="two-col">
        <div class="panel breakdown-panel">
          <div class="kpi-label" style="margin-bottom:10px;" data-i18n="checksBreakdown">Checks Breakdown</div>
          <div class="donut-wrap">
            ${donutSvg}
            <div class="legend" id="donutLegend">
              <div class="legend-item" data-seg="passed" style="--seg-color:var(--c-pass);"><span class="dot" style="background:var(--c-pass);"></span><span><span data-i18n="lblPassed">Passed</span>: <strong>${report.summary.passed}</strong></span></div>
              <div class="legend-item" data-seg="warning" style="--seg-color:var(--c-warn);"><span class="dot" style="background:var(--c-warn);"></span><span><span data-i18n="lblWarning">Warning</span>: <strong>${report.summary.warnings}</strong></span></div>
              <div class="legend-item" data-seg="failed" style="--seg-color:var(--c-fail);"><span class="dot" style="background:var(--c-fail);"></span><span><span data-i18n="lblFailed">Failed</span>: <strong>${report.summary.failed}</strong></span></div>
              <div class="legend-item" data-seg="skipped" style="--seg-color:var(--c-info);"><span class="dot" style="background:var(--c-info);"></span><span><span data-i18n="lblSkipped">Skipped</span>: <strong>${report.summary.skipped}</strong></span></div>
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="kpi-label" data-i18n="execBreakdown">Execution Time Breakdown</div>
          <div class="dur-list">
            ${report.checks
              .filter((c) => c.durationMs > 0)
              .sort((a, b) => b.durationMs - a.durationMs)
              .slice(0, 5)
              .map((c) => {
                const w = Math.max(4, Math.round((c.durationMs / maxCheckDur) * 100))
                return `<div class="dur-row"><span class="dur-name" data-tooltip="${esc(c.label)}">${esc(c.label)}</span><div class="dur-track"><div class="dur-fill" style="width:${w}%"></div></div><span class="dur-time">${(c.durationMs / 1000).toFixed(1)}s</span></div>`
              })
              .join('') || '<div class="kpi-sub" style="margin-top:10px;">No timed checks ran.</div>'}
          </div>
        </div>
      </div>
    </section>

    <section class="section report-section" id="checks" data-section="checks">
      <div class="section-head">
        <h2><span data-i18n="secChecks">Pipeline Checks</span> (${report.checks.length})</h2>
        <div class="filters no-print" id="checksFilterBar">
          <button type="button" class="pill active" data-filter="all" data-i18n="fltAll">All</button>
          <button type="button" class="pill" data-filter="passed" data-i18n="lblPassed">Passed</button>
          <button type="button" class="pill" data-filter="failed" data-i18n="lblFailed">Failed</button>
          <button type="button" class="pill" data-filter="warning" data-i18n="lblWarning">Warning</button>
          <button type="button" class="pill" data-filter="skipped" data-i18n="lblSkipped">Skipped</button>
          <input class="search-input" id="checksSearch" type="search" placeholder="Search checks..." />
        </div>
      </div>
      <div class="checks-grid" id="checksGrid"></div>
      <div class="table-footer no-print" id="checksFooter"></div>
    </section>

    <section class="section report-section" id="tests" data-section="tests">
      <div class="section-head"><h2 data-i18n="secTests">Unit Tests &amp; Coverage</h2></div>
      ${
        report.testMetrics?.coverage
          ? `<div class="cov-grid">
        ${['statements', 'branches', 'functions', 'lines']
          .map((k) => {
            const val = report.testMetrics.coverage[k] ?? 0
            return `<div class="kpi"><div class="kpi-label">${k}</div><div class="kpi-val" style="font-size:1.35rem;">${val}%</div><div class="cov-bar-wrap"><div class="cov-bar" style="width:${Math.min(100, val)}%"></div></div></div>`
          })
          .join('')}
      </div>`
          : '<div class="panel"><div class="kpi-sub">Coverage report not available for this run.</div></div>'
      }

      ${
        report.testMetrics?.failedCases?.length
          ? `<div class="panel" style="margin-top:12px;border-color:var(--fail-fg);">
              <div class="kpi-label" style="color:var(--fail-fg);margin-bottom:8px;">Failed Test Cases (${report.testMetrics.failedCases.length})</div>
              ${report.testMetrics.failedCases
                .map((f) => `<div style="margin-bottom:10px;"><strong>${esc(f.file)}</strong> — ${esc(f.title)}<pre>${esc(f.message)}</pre></div>`)
                .join('')}
            </div>`
          : ''
      }

      ${
        report.testMetrics?.slowestSuites?.length || report.testMetrics?.lowCoverageFiles?.length || isFullCoveragePass
          ? `<div class="two-col">
              ${
                report.testMetrics.slowestSuites?.length
                  ? `<div class="panel" style="padding:14px 16px;">
                      ${renderFilterableCard({
                        id: 'slowSuites',
                        titleHtml: `<div class="subblock-title">Slowest Test Suites</div><span class="meta-chip">${report.testMetrics.slowestSuites.length}</span>`,
                        searchId: 'slowSuitesSearch',
                        searchPlaceholder: 'Filter test suite...',
                        headers: ['Slowest Test Suites', 'Tests', 'Duration'],
                      })}
                    </div>`
                  : ''
              }
              ${
                report.testMetrics.lowCoverageFiles?.length
                  ? `<div class="panel" style="padding:14px 16px;">
                      ${renderFilterableCard({
                        id: 'lowCovFiles',
                        titleHtml: `<div class="subblock-title">Files Below 100% Coverage</div><span class="meta-chip">${report.testMetrics.lowCoverageFiles.length}</span>`,
                        searchId: 'lowCovSearch',
                        searchPlaceholder: 'Filter file...',
                        headers: ['File', 'Lines', 'Branches'],
                      })}
                    </div>`
                  : isFullCoveragePass
                    ? `<div class="panel cov-pass-card">
                        <div class="cov-pass-icon">
                          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="20 6 9 17 4 12"></polyline>
                          </svg>
                        </div>
                        <div class="cov-pass-title" data-i18n="covPassTitle">100% Coverage Gate Achieved</div>
                        <div class="cov-pass-desc" data-i18n="covPassDesc">ทุกไฟล์ที่อยู่ภายใต้เงื่อนไข Coverage ผ่านเกณฑ์ 100% ครบทั้งหมดไม่มีไฟล์ต่ำกว่าเกณฑ์</div>
                        <div class="cov-pass-pills">
                          <span class="cov-pass-pill">${report.testMetrics.passedTests ?? 0}/${report.testMetrics.totalTests ?? 0} Passed</span>
                          ${report.testMetrics.totalSuites != null ? `<span class="cov-pass-pill">${report.testMetrics.totalSuites} Suites</span>` : ''}
                          <span class="cov-pass-pill">0 Failures</span>
                        </div>
                      </div>`
                    : `<div class="panel cov-pass-card">
                        <div class="cov-pass-title" data-i18n="covSummaryTitle">Test Execution Summary</div>
                        <div class="cov-pass-desc">${cov?.lines != null ? `Line coverage: ${cov.lines}%` : 'Coverage breakdown not reported for this runner.'}</div>
                        <div class="cov-pass-pills">
                          <span class="cov-pass-pill">${report.testMetrics.passedTests ?? 0}/${report.testMetrics.totalTests ?? 0} Passed</span>
                          ${report.testMetrics.totalSuites != null ? `<span class="cov-pass-pill">${report.testMetrics.totalSuites} Suites</span>` : ''}
                          <span class="cov-pass-pill">${report.testMetrics.failedTests ?? 0} Failures</span>
                        </div>
                      </div>`
              }
            </div>`
          : ''
      }
    </section>

    <section class="section report-section" id="security" data-section="security">
      <div class="section-head">
        <h2 data-i18n="secSecurity">Security &amp; Quality Gate</h2>
      </div>

      <div class="panel" style="margin-bottom:12px;">
        <div class="sonar-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div class="check-title">SonarQube Quality Gate</div>
            <button type="button" class="info-btn no-print" onclick="openHelp('sonarqube', event)" title="Info">i</button>
            ${report.sonar ? `<span class="meta-chip">${esc(report.sonar.projectKey)}</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${
              cleanSonarHost
                ? `<a class="btn btn-sm no-print" href="${esc(cleanSonarHost.replace(/\/$/, ''))}/dashboard?id=${encodeURIComponent(report.sonar.projectKey)}${report.sonar.branch ? `&amp;branch=${encodeURIComponent(report.sonar.branch)}` : ''}" target="_blank" rel="noopener noreferrer">Open Dashboard ↗</a>`
                : ''
            }
            <span class="badge b-${esc(report.sonar?.qualityGate || 'skipped')}">${esc(report.sonar?.qualityGate || 'NOT CONFIGURED')}</span>
          </div>
        </div>
        ${
          report.sonar
            ? buildSonarDetailsHtml(report.sonar)
            : '<div class="sonar-summary"><span data-i18n="sonarUnset">ยังไม่ได้เชื่อมต่อ — กดไอคอน i ด้านบนเพื่อดูขั้นตอนเชื่อมต่อ SonarQube ของทีม หรือรัน Local Docker</span></div>'
        }
      </div>

      ${buildSecretEnvPanelHtml(report.secretScan)}
      ${buildAppSecAndPentestHtml(report.appsec, report.pentest)}

      <div class="panel">
        <div class="sonar-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div class="check-title" data-i18n="secVulnTitle">Dependency Vulnerabilities (OSV &amp; Trivy)</div>
            <button type="button" class="info-btn no-print" onclick="openHelp('security', event)" title="Info">i</button>
            <span class="meta-chip">${report.vulnerabilities.length}</span>
          </div>
        </div>
        <div class="toolbar no-print">
          <div class="filters" id="vulnPills">
            <button type="button" class="pill active" data-val="ALL"><span data-i18n="fltAll">All</span> (${report.vulnerabilities.length})</button>
            <button type="button" class="pill" data-val="CRITICAL">Critical (${report.securitySummary.CRITICAL})</button>
            <button type="button" class="pill" data-val="HIGH">High (${report.securitySummary.HIGH})</button>
            <button type="button" class="pill" data-val="MEDIUM">Medium (${report.securitySummary.MEDIUM})</button>
            <button type="button" class="pill" data-val="LOW">Low (${report.securitySummary.LOW})</button>
            ${report.securitySummary.UNKNOWN > 0 ? `<button type="button" class="pill" data-val="UNKNOWN">Unknown (${report.securitySummary.UNKNOWN})</button>` : ''}
          </div>
          <div class="filters">
            <div class="filters" id="vulnScannerPills">
              <button type="button" class="pill active" data-val="ALL">All Scanners</button>
              <button type="button" class="pill" data-val="OSV">OSV</button>
              <button type="button" class="pill" data-val="Trivy">Trivy</button>
            </div>
            <input class="search-input search-sm" id="vulnSearch" type="search" placeholder="Search CVE, package..." />
          </div>
        </div>
        <div class="table-card" id="vulnTableCard" style="margin-top:8px;">
          <table>
            <thead>
              <tr><th>Scanner</th><th>Severity</th><th>Package</th><th>Installed</th><th>Fixed</th><th>Advisory</th></tr>
            </thead>
            <tbody id="vulnBody"></tbody>
          </table>
        </div>
        <div class="table-footer no-print" id="vulnFooter"></div>
      </div>
    </section>

    ${buildBundleAndDepsHtml(report.bundle, report.depsAudit)}

    <section class="section report-section" id="codebase" data-section="codebase">
      <div class="section-head"><h2 data-i18n="secCodebase">Codebase &amp; Tech Stack</h2></div>
      <div class="two-col">
        <div class="panel">
          <div class="kpi-label"><span data-i18n="repoComp">Repository Composition</span> (${report.insights?.trackedCount || 0} Files)</div>
          <div class="stack-bar" id="stackBar">
            ${(report.insights?.fileBreakdown || [])
              .map((f, idx) => {
                const pct = ((f.count / totalTracked) * 100).toFixed(1)
                return `<div class="stack-seg" data-ext="${esc(f.ext)}" title="${esc(f.ext)}: ${f.count} files (${pct}%)" style="width:${pct}%;background:${getExtColor(f.ext, idx)};"></div>`
              })
              .join('')}
          </div>
          <div class="stack-chips" id="stackChips">
            ${(report.insights?.fileBreakdown || [])
              .map(
                (f, idx) =>
                  `<span class="chip ext-chip" data-ext="${esc(f.ext)}" style="--ext-color:${getExtColor(f.ext, idx)};"><span class="dot" style="background:${getExtColor(f.ext, idx)};"></span><strong>${esc(f.ext)}</strong> ${f.count} (${formatBytes(f.bytes)})</span>`,
              )
              .join('')}
          </div>
          ${
            report.insights?.keyStack?.length
              ? `<div class="kpi-label" style="margin-top:16px;">Key Packages</div>
                 <div class="stack-chips">${report.insights.keyStack
                   .map((s) => `<span class="chip"><code>${esc(s.name)}</code> ${esc(s.version)}</span>`)
                   .join('')}</div>`
              : ''
          }
        </div>
        <div class="panel" style="padding:14px 16px;">
          ${renderFilterableCard({
            id: 'largestFiles',
            titleHtml: `<div class="subblock-title">Largest Tracked Files</div><span class="meta-chip">${report.insights?.largestFiles?.length || 0}</span>`,
            searchId: 'largestFilesSearch',
            searchPlaceholder: 'Filter filename...',
            headers: ['Largest Tracked Files', 'Size'],
          })}
        </div>
      </div>
    </section>
  </div>

  <div class="fab-wrap no-print" id="fabWrap">
    <div class="fab-panel" role="dialog" aria-label="Theme and Export Controls">
      <div class="fab-section">
        <div class="fab-group-title" data-i18n="fabAppearance">Appearance &amp; Color</div>
        <div class="fab-mode-row">
          <span style="font-size:0.82rem;color:var(--muted);font-weight:600;" data-i18n="fabThemeLabel">Theme Mode</span>
          <button class="btn" id="btnMode" type="button">Light Mode</button>
        </div>
        <div class="fab-mode-row">
          <span style="font-size:0.82rem;color:var(--muted);font-weight:600;" data-i18n="fabLangLabel">Language</span>
          <div style="display:flex;gap:4px;">
            <button class="pill" id="btnLangTh" type="button" onclick="setLang('th')">ไทย</button>
            <button class="pill" id="btnLangEn" type="button" onclick="setLang('en')">EN</button>
          </div>
        </div>
        <div class="fab-swatches" id="swatches">
          <label class="color-pick-wrap" title="Custom Color">
            <input type="color" id="accentPicker" value="${defaultAccent}" />
          </label>
        </div>
      </div>
      <div class="fab-group-title" data-i18n="fabExport">Export Report</div>
      <div class="fab-actions">
        <button class="btn btn-primary btn-full" id="btnExportPng" type="button" data-i18n="btnPng">Export PNG Image</button>
        <button class="btn" id="btnCopyMd" type="button" data-i18n="btnCopyMd">Copy MD</button>
        <button class="btn" id="btnDownloadMd" type="button" data-i18n="btnDlMd">Download .md</button>
        <button class="btn" id="btnDownloadJson" type="button" data-i18n="btnDlJson">Download .json</button>
        <button class="btn" id="btnPrint" type="button" data-i18n="btnPrint">Print / PDF</button>
      </div>
    </div>
    <button class="fab-btn" id="fabToggle" type="button" aria-label="Toggle Theme and Export Menu" title="Theme & Export">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="12" y1="5" x2="12" y2="19"></line>
        <line x1="5" y1="12" x2="19" y2="12"></line>
      </svg>
    </button>
  </div>

  <div class="info-popover no-print" id="infoPopover" role="dialog" aria-hidden="true">
    <div class="info-pop-head">
      <div class="info-pop-title" id="infoPopTitle"></div>
      <button type="button" class="btn btn-sm" onclick="closeHelp()" data-i18n="btnClose">ปิด</button>
    </div>
    <div class="info-pop-body" id="infoPopBody"></div>
  </div>

  <div class="output-modal-backdrop no-print" id="outputModalBackdrop" role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="outputModalTitle" onclick="closeOutputModal()">
    <div class="output-modal" onclick="event.stopPropagation()">
      <div class="output-modal-head">
        <div class="output-modal-title-wrap">
          <div class="output-modal-title" id="outputModalTitle"></div>
          <span class="badge" id="outputModalBadge"></span>
          <span class="meta-chip" id="outputModalDur"></span>
        </div>
        <button type="button" class="btn btn-sm" onclick="closeOutputModal()" data-i18n="btnClose">ปิด</button>
      </div>
      <div class="output-modal-meta" id="outputModalCmdWrap"></div>
      <div class="output-modal-body">
        <div class="output-modal-summary" id="outputModalSummary"></div>
        <pre class="output-modal-pre" id="outputModalPre"></pre>
      </div>
      <div class="output-modal-foot">
        <button type="button" class="btn btn-sm" id="outputModalCopyBtn" data-i18n="btnCopyOutput">คัดลอก Output</button>
        <button type="button" class="btn btn-sm btn-primary" onclick="closeOutputModal()" data-i18n="btnClose">ปิด</button>
      </div>
    </div>
  </div>

  <div class="ui-tooltip no-print" id="uiTooltip" role="tooltip" aria-hidden="true"></div>
  <div class="toast no-print" id="toast"></div>

  <script>
    // MARK: - Client Helpers & Safe Storage

    const REPORT = ${reportJson};
    const MARKDOWN = ${markdownJson};
    const PRESETS = ${presetsJson};
    const DEFAULT_LANG = ${safeJson(defaultLang)};
    const DEFAULT_MODE = ${safeJson(rawMode)};
    const DEFAULT_ACCENT = ${safeJson(rawAccent)};
    const PROJECT_SLUG = ${safeJson(String(report.project?.name || 'project').replace(/[^a-zA-Z0-9._-]+/g, '-'))};

    function getStorage(key) {
      try {
        return window.localStorage ? window.localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    }

    function setStorage(key, val) {
      try {
        if (window.localStorage) window.localStorage.setItem(key, val);
      } catch {}
    }

    function escHtml(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    function validUrl(url) {
      return typeof url === 'string' && /^https?:\\/\\//i.test(url.trim()) ? url.trim() : '';
    }

    function linkifyText(str) {
      return escHtml(str).replace(/(https?:\\/\\/[^\\s)]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    }

    function renderCmdBox(cmd) {
      return '<div class="info-pop-cmd"><span title="' + escHtml(cmd) + '">' + escHtml(cmd) + '</span><button type="button" class="btn btn-sm" style="flex-shrink:0;" onclick="copyCmd(' + escHtml(JSON.stringify(cmd)) + ')">Copy</button></div>';
    }

    const RAW_PM = REPORT.packageManager || 'none';
    const IS_NODE_PM = ['npm', 'pnpm', 'yarn', 'bun'].includes(RAW_PM);
    const PM = IS_NODE_PM ? RAW_PM : 'npm';
    const REPORT_ENTRY_MAP = {
      report: 'scripts/report/index.mjs',
      'report:sonar': 'scripts/report/sonar-local.mjs',
      'report:pentest': 'scripts/report/pentest-baseline.mjs',
    };
    const pmRun = (script) => {
      if (!IS_NODE_PM) return 'node ' + (REPORT_ENTRY_MAP[script] || REPORT_ENTRY_MAP.report) + (script === 'report:fast' ? ' --fast' : '');
      return PM === 'yarn' ? 'yarn ' + script : PM + ' run ' + script;
    };
    const pmExec = (cmd) => (PM === 'npm' ? 'npm exec -- ' + cmd : PM === 'bun' ? 'bunx ' + cmd : PM + ' exec ' + cmd);
    const NON_NODE_AUDIT = { go: 'govulncheck ./...', composer: 'composer audit', pip: 'pip-audit', cargo: 'cargo audit', bundler: 'bundle audit check --update', flutter: 'flutter pub outdated', dart: 'dart pub outdated', deno: 'deno outdated', maven: 'mvn org.owasp:dependency-check-maven:check', gradle: './gradlew dependencyCheckAnalyze' };
    const NON_NODE_OUTDATED = { go: 'go list -u -m all', composer: 'composer outdated --direct', pip: 'pip list --outdated', cargo: 'cargo update --dry-run', bundler: 'bundle outdated', flutter: 'flutter pub outdated', dart: 'dart pub outdated', deno: 'deno outdated', maven: 'mvn versions:display-dependency-updates', gradle: './gradlew dependencyUpdates' };
    const pmAuditCmd = () => (!IS_NODE_PM ? NON_NODE_AUDIT[RAW_PM] || 'osv-scanner scan .' : PM + ' audit');
    const pmOutdatedCmd = () => (!IS_NODE_PM ? NON_NODE_OUTDATED[RAW_PM] || 'osv-scanner scan .' : PM + ' outdated');
    // The command the report actually ran for a check comes first; package.json shortcuts follow for Node projects.
    const checkCmd = (id) => ((REPORT.checks || []).find((c) => c.id === id && c.status !== 'skipped') || {}).command || '';
    const helpCmds = (id, nodeCmds) => Array.from(new Set([checkCmd(id), ...(IS_NODE_PM ? nodeCmds : [])].filter(Boolean)));
    const NON_NODE_UPDATE = { go: 'go get -u ./... && go mod tidy', composer: 'composer update', pip: 'pip install -U <package>', cargo: 'cargo update', bundler: 'bundle update', flutter: 'flutter pub upgrade --major-versions', dart: 'dart pub upgrade --major-versions', deno: 'deno outdated --update --latest', maven: 'mvn versions:use-latest-releases', gradle: './gradlew dependencies --refresh-dependencies' };
    const NON_NODE_LICENSES = { go: 'go list -m all', composer: 'composer licenses', pip: 'pip-licenses', cargo: 'cargo license', bundler: 'bundle licenses', flutter: 'flutter pub deps', dart: 'dart pub deps' };
    const pmUpdateCmd = () => (!IS_NODE_PM ? NON_NODE_UPDATE[RAW_PM] || pmAuditCmd() : PM === 'yarn' ? 'yarn upgrade' : PM + ' update');
    const pmLicensesCmd = () => (!IS_NODE_PM ? NON_NODE_LICENSES[RAW_PM] || pmAuditCmd() : PM === 'pnpm' ? 'pnpm licenses list' : PM === 'yarn' ? 'yarn licenses list' : pmAuditCmd());
    const TEAM_SONAR_HOST = validUrl(REPORT.sonarqubeTeamHint) || validUrl(REPORT.sonar?.hostUrl);

    const toastEl = document.getElementById('toast');
    function showToast(msg) {
      toastEl.textContent = msg;
      toastEl.classList.add('show');
      setTimeout(() => toastEl.classList.remove('show'), 2200);
    }

    async function copyToClipboard(text) {
      try {
        if (navigator.clipboard && window.isSecureContext !== false) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {}
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }

    const I18N = {
      th: {
        navAll: 'ทั้งหมด',
        navOverview: 'ภาพรวม',
        navChecks: 'การตรวจสอบ',
        navTests: 'เทส & Coverage',
        navSecurity: 'ความปลอดภัย',
        navBundle: 'Bundle & Deps',
        navCodebase: 'โค้ดเบส & สแตก',
        kpiHealth: 'คะแนนสุขภาพ',
        kpiTests: 'Unit Tests',
        kpiSecurity: 'ช่องโหว่ความปลอดภัย',
        kpiDuration: 'เวลารวม',
        checksBreakdown: 'สรุปผลการตรวจสอบ',
        execBreakdown: 'เวลาที่ใช้แต่ละขั้นตอน',
        secChecks: 'รายการตรวจสอบ',
        secTests: 'Unit Tests & Coverage',
        secSecurity: 'ความปลอดภัย & Quality Gate',
        secVulnTitle: 'ช่องโหว่แพ็กเกจ (OSV & Trivy)',
        secBundle: 'Bundle, Dependencies & Licenses',
        secBundleTitle: 'ขนาด Bundle & Asset Budget',
        secDepsTitle: 'แพ็กเกจล้าสมัย & ตรวจสอบ License',
        secSecretsTitle: 'สแกน Secret & ความปลอดภัยไฟล์ .env',
        secAppSecTitle: 'Pre-Pentest AppSec & Security Headers',
        secPentestTitle: 'ผลสแกน DAST Baseline (OWASP ZAP)',
        secCodebase: 'โครงสร้างโค้ดเบส & สแตก',
        subSonarIssues: 'Open SonarQube Issues',
        subSonarHotspots: 'Security Hotspots ที่ต้องตรวจ',
        subSonarCov: 'Coverage Gap ทั้งโปรเจกต์',
        subAppSecHeaders: 'Security Headers & การป้องกันระดับ Web Server',
        appsecHeadersHint: 'Security Header ป้องกันการโจมตีฝั่งเบราว์เซอร์ (Clickjacking, XSS, MIME Sniffing) และการเปิดเผยเวอร์ชันเซิร์ฟเวอร์ — ควรเพิ่มคำสั่งด้านล่างในไฟล์ config',
        copyMissingHeadersBtn: 'คัดลอก Headers ที่ขาดทั้งหมด',
        subAppSecCode: 'ความเสี่ยงในโค้ด (SAST)',
        subAppSecMisconfig: 'Container & IaC Misconfigurations',
        subPentestAlerts: 'OWASP ZAP Passive Alerts',
        subBundleChunks: 'JS & CSS Chunks',
        subOutdatedDeps: 'แพ็กเกจที่ออกเวอร์ชันใหม่',
        repoComp: 'สัดส่วนไฟล์ในโปรเจกต์',
        fltAll: 'ทั้งหมด',
        lblPassed: 'ผ่าน',
        lblWarning: 'แจ้งเตือน',
        lblFailed: 'ไม่ผ่าน',
        lblSkipped: 'ข้าม',
        covPassTitle: 'ผ่านเกณฑ์ Coverage 100% ครบทุกไฟล์',
        covPassDesc: 'ทุกไฟล์ที่อยู่ภายใต้เงื่อนไข Coverage ผ่านเกณฑ์ 100% ครบทั้งหมดไม่มีไฟล์ต่ำกว่าเกณฑ์',
        covSummaryTitle: 'สรุปผลการทดสอบ',
        sonarUnset: 'ยังไม่ได้เชื่อมต่อ — กดไอคอน i ด้านบนเพื่อดูขั้นตอนเชื่อมต่อ SonarQube Server หรือรัน Local Docker',
        sonarRefreshHint: 'รัน SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report') + ' (หรือบันทึก token ใน .env.sonar) เพื่อดึง Quality Gate Conditions, Grade (A–E), Technical Debt, Coverage Gap และรายการ Bugs/Code Smells ล่าสุดเพิ่มเติม',
        fabAppearance: 'ธีม สี และภาษา',
        fabThemeLabel: 'โหมดสี',
        fabLangLabel: 'ภาษา',
        fabExport: 'ส่งออกรายงาน',
        btnPng: 'ส่งออกรูป PNG',
        btnCopyMd: 'คัดลอก MD',
        btnDlMd: 'ดาวน์โหลด .md',
        btnDlJson: 'ดาวน์โหลด .json',
        btnPrint: 'พิมพ์ / PDF',
        btnClose: 'ปิด',
        viewOutputBtn: 'ดู Output',
        btnCopyOutput: 'คัดลอก Output',
        btnCopyCmd: 'คัดลอกคำสั่ง',
        modeLight: 'โหมดสว่าง',
        modeDark: 'โหมดมืด',
        searchPlaceholder: 'ค้นหา Check...',
        searchPlaceholders: {
          checksSearch: 'ค้นหา Check...',
          vulnSearch: 'ค้นหา CVE, แพ็กเกจ, scanner...',
          sonarIssuesSearch: 'ค้นหาไฟล์, ข้อความ, severity...',
          sonarHotspotsSearch: 'ค้นหา Security Hotspots...',
          sonarCovSearch: 'กรองชื่อไฟล์...',
          secretFindingsSearch: 'ค้นหา rule, ไฟล์...',
          appsecHeadersSearch: 'ค้นหา header, ความเสี่ยง, วิธีแก้...',
          appsecSearch: 'ค้นหา rule, ไฟล์...',
          appsecMisconfigsSearch: 'ค้นหา ID, ไฟล์, rule...',
          pentestSearch: 'ค้นหา Alert, คำอธิบาย...',
          bundleSearch: 'กรองชื่อไฟล์ chunk...',
          depsSearch: 'กรองชื่อแพ็กเกจ...',
          lowCovSearch: 'กรองชื่อไฟล์...',
          slowSuitesSearch: 'กรองชื่อชุดทดสอบ...',
          largestFilesSearch: 'กรองชื่อไฟล์...',
        },
        showingRange: 'แสดง {start}–{end} จาก {total} รายการ',
        perPage: '{n} / หน้า',
        pageOf: 'หน้า {page} / {pages}',
        showingOf: 'แสดง {n} จาก {total} รายการ',
        showAllBtn: 'ดูทั้งหมด ({total})',
        showLessBtn: 'ย่อเหลือ {limit} รายการ',
        resetFilterBtn: 'ล้างตัวกรอง',
        emptyFilterTitle: 'ไม่พบข้อมูลที่ตรงกับเงื่อนไข',
        emptyFilterDesc: 'ลองล้างคำค้นหาหรือเปลี่ยนตัวกรองสถานะเพื่อดูข้อมูลทั้งหมด',
        emptyNoVulnsTitle: 'ไม่พบช่องโหว่ความปลอดภัย',
        emptyNoVulnsDesc: 'OSV-Scanner และ Trivy ไม่พบรายการ CVE ที่มีความเสี่ยงในรอบนี้',
        emptySkippedVulnsTitle: 'ยังไม่ได้รันตัวสแกนช่องโหว่ (OSV / Trivy)',
        emptySkippedVulnsDesc: 'รอบนี้ข้ามการสแกน (เช่น ใช้ --fast หรือไม่มี Docker) — รัน ' + pmRun('report') + ' เพื่อตรวจหาช่องโหว่',
      },
      en: {
        navAll: 'All',
        navOverview: 'Overview',
        navChecks: 'Checks',
        navTests: 'Tests & Coverage',
        navSecurity: 'Security',
        navBundle: 'Bundle & Deps',
        navCodebase: 'Codebase & Stack',
        kpiHealth: 'Health Score',
        kpiTests: 'Unit Tests',
        kpiSecurity: 'Security',
        kpiDuration: 'Duration',
        checksBreakdown: 'Checks Breakdown',
        execBreakdown: 'Execution Time Breakdown',
        secChecks: 'Pipeline Checks',
        secTests: 'Unit Tests & Coverage',
        secSecurity: 'Security & Quality Gate',
        secVulnTitle: 'Dependency Vulnerabilities (OSV & Trivy)',
        secBundle: 'Bundle, Dependencies & Licenses',
        secBundleTitle: 'Bundle & Asset Budget',
        secDepsTitle: 'Dependencies & License Compliance',
        secSecretsTitle: 'Secret Scan & Env Hygiene',
        secAppSecTitle: 'Pre-Pentest AppSec & Security Headers',
        secPentestTitle: 'DAST Baseline (OWASP ZAP)',
        secCodebase: 'Codebase & Tech Stack',
        subSonarIssues: 'Open SonarQube Issues',
        subSonarHotspots: 'Security Hotspots To Review',
        subSonarCov: 'Project-Wide Coverage Gap',
        subAppSecHeaders: 'Security Headers & Server Hardening',
        appsecHeadersHint: 'Security headers protect against browser attacks (clickjacking, XSS, MIME sniffing) and version fingerprinting. Add missing directives to the target config file.',
        copyMissingHeadersBtn: 'Copy Missing Nginx Directives',
        subAppSecCode: 'Static Code Findings',
        subAppSecMisconfig: 'Container & IaC Misconfigurations',
        subPentestAlerts: 'OWASP ZAP Passive Alerts',
        subBundleChunks: 'JS & CSS Chunks',
        subOutdatedDeps: 'Outdated Packages',
        repoComp: 'Repository Composition',
        fltAll: 'All',
        lblPassed: 'Passed',
        lblWarning: 'Warning',
        lblFailed: 'Failed',
        lblSkipped: 'Skipped',
        covPassTitle: '100% Coverage Gate Achieved',
        covPassDesc: 'All files in coverage scope meet 100% across Statements, Branches, Functions, and Lines.',
        covSummaryTitle: 'Test Execution Summary',
        sonarUnset: 'Not configured — click the i icon above for SonarQube Server or Local Docker setup steps.',
        sonarRefreshHint: 'Run SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report') + ' (or store token in .env.sonar) to pull Quality Gate conditions, A–E ratings, tech debt, coverage gap, and open issues.',
        fabAppearance: 'Appearance & Language',
        fabThemeLabel: 'Theme Mode',
        fabLangLabel: 'Language',
        fabExport: 'Export Report',
        btnPng: 'Export PNG Image',
        btnCopyMd: 'Copy MD',
        btnDlMd: 'Download .md',
        btnDlJson: 'Download .json',
        btnPrint: 'Print / PDF',
        btnClose: 'Close',
        viewOutputBtn: 'View output',
        btnCopyOutput: 'Copy Output',
        btnCopyCmd: 'Copy Command',
        modeLight: 'Light Mode',
        modeDark: 'Dark Mode',
        searchPlaceholder: 'Search checks...',
        searchPlaceholders: {
          checksSearch: 'Search checks...',
          vulnSearch: 'Search CVE, package, scanner...',
          sonarIssuesSearch: 'Search file, message, severity...',
          sonarHotspotsSearch: 'Search hotspots...',
          sonarCovSearch: 'Filter files...',
          secretFindingsSearch: 'Search rule, file...',
          appsecHeadersSearch: 'Search header, risk, fix...',
          appsecSearch: 'Search rule, file...',
          appsecMisconfigsSearch: 'Search ID, file, rule...',
          pentestSearch: 'Search alert, description...',
          bundleSearch: 'Filter chunk filename...',
          depsSearch: 'Filter package name...',
          lowCovSearch: 'Filter file path...',
          slowSuitesSearch: 'Filter test suite...',
          largestFilesSearch: 'Filter filename...',
        },
        showingRange: 'Showing {start}–{end} of {total}',
        perPage: '{n} / page',
        pageOf: 'Page {page} / {pages}',
        showingOf: 'Showing {n} of {total}',
        showAllBtn: 'Show all ({total})',
        showLessBtn: 'Show {limit}',
        resetFilterBtn: 'Reset filters',
        emptyFilterTitle: 'No matching items found',
        emptyFilterDesc: 'Try clearing your search query or switching filter pills.',
        emptyNoVulnsTitle: 'No vulnerabilities reported',
        emptyNoVulnsDesc: 'OSV-Scanner and Trivy reported 0 known vulnerabilities in this run.',
        emptySkippedVulnsTitle: 'Vulnerability scanners were skipped',
        emptySkippedVulnsDesc: 'OSV-Scanner and Trivy did not run in this pass (--fast or no Docker). Run ' + pmRun('report') + ' for a full scan.',
      },
    };

    // MARK: - Theme & Language State

    let isHelpReady = false;
    const rawStoredLang = getStorage('pr_lang');
    let currentLang = rawStoredLang === 'th' || rawStoredLang === 'en' ? rawStoredLang : DEFAULT_LANG;
    const html = document.documentElement;
    const rawSavedMode = getStorage('pr_theme_mode');
    const savedMode = rawSavedMode === 'dark' || rawSavedMode === 'light' ? rawSavedMode : DEFAULT_MODE;
    const rawSavedAccent = getStorage('pr_theme_accent');
    const savedAccent = /^#[0-9a-fA-F]{3,8}$/.test(rawSavedAccent || '') ? rawSavedAccent : DEFAULT_ACCENT;
    const tableUpdaters = [];

    function tStr(key, vars) {
      let s = (I18N[currentLang] || I18N.en)[key] || key;
      if (vars) {
        Object.entries(vars).forEach(([k, v]) => {
          s = s.replace('{' + k + '}', String(v));
        });
      }
      return s;
    }

    const buildFaviconUri = ${buildFaviconUri.toString()};

    function updateFavicon(accent) {
      const link = document.getElementById('appFavicon');
      if (link) link.href = buildFaviconUri(accent, REPORT.summary.gate);
    }

    function applyTheme(mode, accent) {
      const safeMode = mode === 'dark' ? 'dark' : 'light';
      const safeAccent = /^#[0-9a-fA-F]{3,8}$/.test(accent || '') ? accent : DEFAULT_ACCENT;
      html.setAttribute('data-theme', safeMode);
      html.style.setProperty('--accent', safeAccent);
      document.getElementById('accentPicker').value = safeAccent;
      const t = I18N[currentLang] || I18N.en;
      document.getElementById('btnMode').textContent = safeMode === 'dark' ? t.modeDark : t.modeLight;
      document.querySelectorAll('.swatch').forEach((el) => {
        el.classList.toggle('active', el.dataset.accent.toLowerCase() === safeAccent.toLowerCase());
      });
      updateFavicon(safeAccent);
      setStorage('pr_theme_mode', safeMode);
      setStorage('pr_theme_accent', safeAccent);
    }

    window.setLang = (lang) => {
      currentLang = lang === 'en' ? 'en' : 'th';
      setStorage('pr_lang', currentLang);
      html.setAttribute('lang', currentLang);
      const t = I18N[currentLang];
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.getAttribute('data-i18n');
        if (t[key]) el.textContent = t[key];
      });
      if (t.searchPlaceholders) {
        Object.entries(t.searchPlaceholders).forEach(([inputId, text]) => {
          const el = document.getElementById(inputId);
          if (el) el.placeholder = text;
        });
      }
      document.getElementById('btnLangTh').classList.toggle('active', currentLang === 'th');
      document.getElementById('btnLangEn').classList.toggle('active', currentLang === 'en');
      const storedAccent = getStorage('pr_theme_accent');
      applyTheme(html.getAttribute('data-theme') || DEFAULT_MODE, /^#[0-9a-fA-F]{3,8}$/.test(storedAccent || '') ? storedAccent : DEFAULT_ACCENT);
      if (isHelpReady) {
        renderChecks();
        tableUpdaters.forEach((fn) => fn());
      }
      if (typeof window.__syncNavOverflow === 'function') window.__syncNavOverflow();
    };

    const swatchesEl = document.getElementById('swatches');
    Object.values(PRESETS).forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch';
      btn.title = p.name;
      btn.dataset.accent = p.accent;
      btn.style.background = p.accent;
      btn.onclick = () => applyTheme(html.getAttribute('data-theme'), p.accent);
      swatchesEl.insertBefore(btn, swatchesEl.lastElementChild);
    });
    document.getElementById('btnMode').onclick = () => {
      const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      const storedAccent = getStorage('pr_theme_accent');
      applyTheme(next, /^#[0-9a-fA-F]{3,8}$/.test(storedAccent || '') ? storedAccent : DEFAULT_ACCENT);
    };
    document.getElementById('accentPicker').oninput = (e) => applyTheme(html.getAttribute('data-theme'), e.target.value);
    applyTheme(savedMode, savedAccent);
    window.setLang(currentLang);

    // MARK: - Floating Action Button & Popover Help

    const fabWrap = document.getElementById('fabWrap');
    document.getElementById('fabToggle').onclick = (e) => {
      e.stopPropagation();
      fabWrap.classList.toggle('open');
    };
    const sonarProjKey = REPORT.sonarqubeKey || REPORT.project.name;
    const sonarRemoteHost = TEAM_SONAR_HOST || 'https://your-sonarqube-host';
    const sonarRemoteTabLabelTh = TEAM_SONAR_HOST ? 'Server ที่ตั้งค่าไว้' : 'Remote Server';
    const sonarRemoteTabLabelEn = TEAM_SONAR_HOST ? 'Configured Server' : 'Remote Server';
    const HELP_MAP = {
      th: {
        health: {
          title: 'Health Score & Gate Status',
          desc: 'คะแนนรวมจาก Check ที่ทำงานจริง (Passed = 100%, Warning = 50%, Failed = 0%, Skipped ไม่นำมาหาร) หากมีรายการ Failed แม้แต่ 1 ตัว Gate จะเป็น FAILED',
          steps: ['ตรวจสอบการ์ดที่มีสถานะ FAILED หรือ WARNING แล้วกด View output เพื่อดูสาเหตุ', 'เลือกใช้โหมดเร็วระหว่างพัฒนา หรือโหมดเต็มพร้อมสแกนความปลอดภัย Docker'],
          cmds: [pmRun('report:fast'), pmRun('report')],
        },
        lint: {
          title: 'Lint / Code Check',
          desc: 'ตรวจจับข้อผิดพลาดทางไวยากรณ์, ตัวแปรไม่ได้ใช้ และมาตรฐานการเขียนโค้ดของโปรเจกต์',
          steps: ['รันคำสั่ง lint fix เพื่อแก้ไขอัตโนมัติ หรือรันโหมด fast เพื่อตรวจซ้ำ'],
          cmds: [...helpCmds('lint', [pmRun('lint')]), pmRun('report:fast')],
        },
        format: {
          title: 'Format Check',
          desc: 'ตรวจสอบการจัดหน้า ย่อหน้า และรูปแบบโค้ดให้ตรงกันทั้งทีม',
          steps: ['จัดรูปแบบโค้ดทั้งโปรเจกต์อัตโนมัติ หรือตรวจซ้ำเฉพาะ format'],
          cmds: helpCmds('format', [pmRun('format'), pmExec('prettier --check .')]),
        },
        typecheck: {
          title: 'Type Check',
          desc: 'ตรวจสอบ Type Safety ของโปรเจกต์ (หากเป็นโปรเจกต์ JavaScript ล้วนหรือไม่มี Type checker ระบบจะข้ามให้อัตโนมัติ)',
          steps: ['สำหรับโปรเจกต์ TypeScript สามารถรันตรวจสอบ Type แยกได้ทันที'],
          cmds: helpCmds('typecheck', [pmExec('tsc --noEmit')]),
        },
        test: {
          title: 'Unit Tests & Coverage',
          desc: 'รันชุดทดสอบอัตโนมัติ พร้อมวัดผล Coverage (Statements, Branches, Functions, Lines)',
          steps: ['หากมีเทสไม่ผ่าน ดูชื่อไฟล์และข้อความ error ได้ในหมวด เทส & Coverage', 'ดูไฟล์ที่มี Coverage ต่ำกว่า 100% ได้ในตารางด้านล่าง'],
          cmds: helpCmds('test', [pmRun('test:coverage'), pmRun('test')]),
        },
        build: {
          title: 'Production Build',
          desc: 'จำลองการ Build ไฟล์จริงสำหรับ Deploy เพื่อเช็กว่า Bundle ไม่พังและไม่มี import ที่ขาดหาย',
          steps: ['รัน build เพื่อทดสอบผลลัพธ์ในโฟลเดอร์ output'],
          cmds: helpCmds('build', [pmRun('build'), pmRun('preview')]),
        },
        osv: {
          title: 'OSV-Scanner (Supply Chain)',
          desc: 'สแกนช่องโหว่ (CVE/GHSA) จากไฟล์ Lockfile โดยใช้ Google OSV Database (https://osv.dev) ผ่าน Docker แบบ Read-only',
          steps: ['ดูแพ็กเกจที่มีช่องโหว่และเวอร์ชันที่แก้ไขแล้ว (Fixed) ได้ในตาราง Security', 'อัปเดตแพ็กเกจแล้วรันสแกนซ้ำ'],
          cmds: [pmRun('report'), pmAuditCmd()],
        },
        trivy: {
          title: 'Trivy Security Scan',
          desc: 'สแกนช่องโหว่ระดับไฟล์ระบบและ Dependencies ทั้งโปรเจกต์ผ่าน Docker (https://trivy.dev)',
          steps: ['ทำงานคู่กับ OSV-Scanner เพื่อความครอบคลุมทั้ง Lockfile และ Workspace'],
          cmds: [pmRun('report')],
        },
        security: {
          title: 'Security Findings (OSV + Trivy)',
          desc: 'รวมรายการช่องโหว่ที่พบจาก OSV-Scanner และ Trivy แยกตามระดับความรุนแรง (Critical / High / Medium / Low)',
          steps: ['กดปุ่มกรองระดับความรุนแรงหรือคลิกรหัส Advisory เพื่ออ่านวิธีแก้ไข', 'อัปเดต package ที่มีช่องโหว่ไปยังเวอร์ชัน Fixed แล้วรันสแกนใหม่'],
          cmds: [pmUpdateCmd(), pmRun('report')],
        },
        sonarqube: {
          title: 'SonarQube Quality Gate',
          tabs: [
            {
              label: sonarRemoteTabLabelTh,
              desc: 'เชื่อมต่อกับ SonarQube Server หลักเพื่อดึงผล Quality Gate หรือส่งผลสแกนจากเครื่องนี้ขึ้น Server',
              steps: [
                { text: 'เปิดเว็บ SonarQube → คัดลอก Project Key และสร้าง User Token ที่ My Account > Security (สามารถเก็บใน .env.sonar)' },
                { text: 'ดึงผล Quality Gate ที่มีอยู่แล้วบน Server:', cmd: 'SONAR_HOST_URL=' + sonarRemoteHost + ' SONAR_PROJECT_KEY=' + sonarProjKey + ' SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report') },
                { text: 'หรือสแกนโค้ด + Coverage จากเครื่องนี้ส่งขึ้น Server:', cmd: 'SONAR_HOST_URL=' + sonarRemoteHost + ' SONAR_PROJECT_KEY=' + sonarProjKey + ' SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report:sonar') },
              ],
            },
            {
              label: 'Local Docker',
              desc: 'ใช้กรณี Remote Server เข้าไม่ได้ — เปิด SonarQube Container บนเครื่องตัวเองผ่าน Docker (หรือเก็บ SONAR_TOKEN ใน .env.sonar เพื่อไม่ต้องแนบ token ทุกครั้ง)',
              steps: [
                { text: 'เปิด Local SonarQube Container บนพอร์ต 9000:', cmd: pmRun('report:sonar') },
                { text: 'เปิด http://localhost:9000 (admin / admin) → สร้างโปรเจกต์และ User Token ที่ My Account > Security' },
                { text: 'รันสแกนโค้ดขึ้น Local SonarQube และอัปเดตรายงาน:', cmd: 'SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report:sonar') },
              ],
            },
          ],
        },
        bundle: {
          title: 'Bundle & Asset Budget',
          desc: 'วิเคราะห์ขนาดไฟล์ผลลัพธ์หลัง Build ทั้ง Raw และ Gzipped พร้อมแจ้งเตือน Chunk ที่เกินงบประมาณ',
          steps: ['ดูรายการ Chunk ที่ใหญ่ที่สุดในหมวด Bundle & Deps และพิจารณาทำ lazy-load / split chunks หากเกินงบ'],
          cmds: [pmRun('build'), pmRun('report')],
        },
        deps: {
          title: 'Dependencies & License Compliance',
          desc: 'ตรวจแพ็กเกจที่ออกเวอร์ชันใหม่ (Major/Minor/Patch) และสรุป License ของทุก Dependencies เพื่อคัดกรอง Copyleft (GPL/AGPL)',
          steps: ['ตรวจแพ็กเกจ Major หรือ Flagged License ก่อนอัปเกรดหรือส่งมอบงาน'],
          cmds: [pmOutdatedCmd(), pmLicensesCmd()],
        },
        secrets: {
          title: 'Secret Scan & Env Hygiene',
          desc: 'ตรวจว่าไม่มีไฟล์ .env ถูก track ใน Git (ยกเว้นไฟล์ตัวอย่าง) และสแกนหา Pattern ของ Secret/Key ที่อาจหลุดในโค้ดด้วย Trivy',
          steps: ['หากพบไฟล์ .env ถูก track ให้เอาออกจาก Git index ทันที และ rotate key หากพบความเสี่ยง'],
          cmds: ['git ls-files "*.env*"', pmRun('report')],
        },
        appsec: {
          title: 'Pre-Pentest AppSec Audit',
          desc: 'สแกนจุดเสี่ยงในโค้ดตามภาษาของโปรเจกต์ (XSS sinks, template ที่ไม่ escape, shell/eval, deserialization ที่ไม่ปลอดภัย, ปิดการตรวจ TLS, tabnabbing), ตรวจ Security Headers ของ Web Server config และรัน Trivy IaC misconfig checks',
          steps: ['ตรวจแต่ละจุดว่าข้อมูลมาจาก input จริงไหม: escape หรือ sanitize ก่อนแสดงผล, เลี่ยง shell/eval, เปิดการตรวจ TLS และตั้งค่า Security Headers ให้ครบถ้วน'],
          cmds: [pmRun('report:fast'), pmRun('report')],
        },
        pentest: {
          title: 'DAST Baseline (OWASP ZAP)',
          desc: 'สแกนเว็บที่รันอยู่จริงแบบ Passive ด้วย OWASP ZAP ผ่าน Docker เพื่อตรวจ Security Headers, CSP, Cookie flags และ Info leak โดยไม่ยิง Exploit ใส่ระบบ',
          steps: [
            'รันสแกนกับ local preview server (สร้าง reports/pentest-baseline.json)',
            { text: 'หรือกำหนด URL เป้าหมายที่ได้รับอนุญาต:', cmd: 'PENTEST_TARGET_URL=https://your-staging-url ' + pmRun('report:pentest') },
          ],
          cmds: [pmRun('report:pentest'), pmRun('report')],
        },
        duration: {
          title: 'Total Execution Duration',
          desc: 'เวลารวมแบบ Wall-clock ที่ใช้สร้างรายงาน (แสดงกราฟ 5 ขั้นตอนที่ใช้เวลานานสุดใน Execution Time Breakdown)',
          steps: ['หากต้องการเช็กเฉพาะ Lint / Format / Test แบบรวดเร็วขณะเขียนโค้ด ให้ใช้โหมด fast'],
          cmds: [pmRun('report:fast'), pmRun('report')],
        },
        hygiene: {
          title: 'Repository Hygiene',
          desc: 'ตรวจสอบสุขภาพพื้นฐานของคลังโค้ดจาก git ls-files, Lockfile, สัดส่วน Source เทียบ Test และจำนวน Dependencies หลัก',
          steps: ['สถานะจะผ่าน (PASSED) เมื่อพบ Lockfile เพื่อล็อกเวอร์ชันแพ็กเกจให้ตรงกันทั้งทีม หากไม่พบจะเตือน WARNING'],
          cmds: ['git ls-files | wc -l', pmRun('report:fast')],
        },
      },
      en: {
        health: {
          title: 'Health Score & Gate Status',
          desc: 'Aggregate score across active checks (Passed = 100%, Warning = 50%, Failed = 0%, Skipped excluded). Any single failed check sets the gate to FAILED.',
          steps: ['Inspect FAILED or WARNING cards via View output to identify root causes.', 'Use fast mode during local dev or full mode for Docker security scans.'],
          cmds: [pmRun('report:fast'), pmRun('report')],
        },
        lint: {
          title: 'Lint / Code Check',
          desc: 'Checks syntax issues, unused variables, and project coding standards.',
          steps: ['Run auto-fix before regenerating the report if lint errors appear.'],
          cmds: [...helpCmds('lint', [pmRun('lint')]), pmRun('report:fast')],
        },
        format: {
          title: 'Format Check',
          desc: 'Verifies consistent code formatting and indentation across the repository.',
          steps: ['Run formatter write to format files automatically, then re-verify.'],
          cmds: helpCmds('format', [pmRun('format'), pmExec('prettier --check .')]),
        },
        typecheck: {
          title: 'Type Check',
          desc: 'Validates static types for the project (automatically skipped on JS-only or untyped projects).',
          steps: ['On TypeScript projects, run typecheck directly to inspect compiler errors.'],
          cmds: helpCmds('typecheck', [pmExec('tsc --noEmit')]),
        },
        test: {
          title: 'Unit Tests & Coverage',
          desc: 'Executes automated test suites and measures Statements, Branches, Functions, and Lines coverage.',
          steps: ['Review failed test details or files below 100% coverage in the Tests & Coverage section.'],
          cmds: helpCmds('test', [pmRun('test:coverage'), pmRun('test')]),
        },
        build: {
          title: 'Production Build',
          desc: 'Runs a full production bundle build to catch missing imports or bundling errors.',
          steps: ['Inspect generated build artifacts by running build or preview directly.'],
          cmds: helpCmds('build', [pmRun('build'), pmRun('preview')]),
        },
        osv: {
          title: 'OSV-Scanner (Supply Chain)',
          desc: 'Scans lockfiles against the Google OSV database (https://osv.dev) inside a read-only Docker container.',
          steps: ['Check affected packages and Fixed versions in the Security table below.', 'Update or override vulnerable dependencies and re-run the scan.'],
          cmds: [pmRun('report'), pmAuditCmd()],
        },
        trivy: {
          title: 'Trivy Security Scan',
          desc: 'Performs filesystem & dependency vulnerability scanning via Aqua Security Trivy (https://trivy.dev) in Docker.',
          steps: ['Runs alongside OSV-Scanner for layered vulnerability coverage.'],
          cmds: [pmRun('report')],
        },
        security: {
          title: 'Security Findings (OSV + Trivy)',
          desc: 'Combines advisories found by OSV-Scanner and Trivy grouped by severity (Critical / High / Medium / Low).',
          steps: ['Filter by severity or click any Advisory ID to view remediation details.'],
          cmds: [pmUpdateCmd(), pmRun('report')],
        },
        sonarqube: {
          title: 'SonarQube Quality Gate',
          tabs: [
            {
              label: sonarRemoteTabLabelEn,
              desc: 'Connect to your remote SonarQube server to fetch an existing Quality Gate or push a fresh scan from this machine.',
              steps: [
                { text: 'Open your SonarQube portal → copy the Project Key and create a User Token under My Account > Security (can be saved in .env.sonar).' },
                { text: 'Fetch existing Quality Gate metrics from the server:', cmd: 'SONAR_HOST_URL=' + sonarRemoteHost + ' SONAR_PROJECT_KEY=' + sonarProjKey + ' SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report') },
                { text: 'Or run scanner + coverage locally and push to the server:', cmd: 'SONAR_HOST_URL=' + sonarRemoteHost + ' SONAR_PROJECT_KEY=' + sonarProjKey + ' SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report:sonar') },
              ],
            },
            {
              label: 'Local Docker',
              desc: 'Fallback when a remote server is unavailable — run SonarQube locally in Docker (or save SONAR_TOKEN in .env.sonar to skip typing it each time).',
              steps: [
                { text: 'Start the local SonarQube container on port 9000:', cmd: pmRun('report:sonar') },
                { text: 'Open http://localhost:9000 (admin / admin) → create a project & User Token under My Account > Security.' },
                { text: 'Run scanner & refresh this report:', cmd: 'SONAR_TOKEN=YOUR_TOKEN ' + pmRun('report:sonar') },
              ],
            },
          ],
        },
        bundle: {
          title: 'Bundle & Asset Budget',
          desc: 'Measures production bundle output (raw & gzipped) and warns when JS/CSS chunks exceed the configured budget.',
          steps: ['Inspect the largest chunks in the Bundle & Deps section and split heavy vendors via dynamic imports or chunk splitting.'],
          cmds: [pmRun('build'), pmRun('report')],
        },
        deps: {
          title: 'Dependencies & License Compliance',
          desc: 'Audits outdated packages (Major / Minor / Patch) and aggregates dependency licenses to flag copyleft or unknown licenses.',
          steps: ['Review Major updates and flagged licenses carefully before upgrading or releasing.'],
          cmds: [pmOutdatedCmd(), pmLicensesCmd()],
        },
        secrets: {
          title: 'Secret Scan & Env Hygiene',
          desc: 'Verifies no .env files (beyond example templates) are tracked in Git and runs Trivy secret scanning with redacted reporting.',
          steps: ['Untrack any committed .env files immediately and rotate exposed credentials if any finding appears.'],
          cmds: ['git ls-files "*.env*"', pmRun('report')],
        },
        appsec: {
          title: 'Pre-Pentest AppSec Audit',
          desc: 'Scans source code with per-language rules (XSS sinks, unescaped template output, shell/eval execution, unsafe deserialization, disabled TLS verification, tabnabbing), checks web server security headers, and runs Trivy IaC misconfig checks.',
          steps: ['Check whether each finding handles untrusted input: escape or sanitize before output, avoid shell/eval, keep TLS verification on, and add hardening security headers to your server config.'],
          cmds: [pmRun('report:fast'), pmRun('report')],
        },
        pentest: {
          title: 'DAST Baseline (OWASP ZAP)',
          desc: 'Runs a safe passive OWASP ZAP baseline scan via Docker against the local preview server or an authorized target URL to verify headers, CSP, and cookies.',
          steps: [
            'Run against local preview server to generate reports/pentest-baseline.json.',
            { text: 'Or point at an authorized staging URL:', cmd: 'PENTEST_TARGET_URL=https://your-staging-url ' + pmRun('report:pentest') },
          ],
          cmds: [pmRun('report:pentest'), pmRun('report')],
        },
        duration: {
          title: 'Total Execution Duration',
          desc: 'Wall-clock execution time for this report run (top 5 slowest checks appear in Execution Time Breakdown).',
          steps: ['Use fast mode during local dev to skip Docker security scans and run in seconds.'],
          cmds: [pmRun('report:fast'), pmRun('report')],
        },
        hygiene: {
          title: 'Repository Hygiene',
          desc: 'Audits repository baseline health via git ls-files, lockfile presence, source vs test file ratio, and dependency footprint.',
          steps: ['Passes when a lockfile is present for reproducible installs; warns if no lockfile is found.'],
          cmds: ['git ls-files | wc -l', pmRun('report:fast')],
        },
      },
    };

    const infoPop = document.getElementById('infoPopover');
    let activeHelpItem = null;
    let activeHelpTab = 0;
    let lastHelpTrigger = null;

    function positionHelpPopover(trigger) {
      const rect = trigger?.getBoundingClientRect();
      const popW = Math.min(370, window.innerWidth - 24);
      const popH = infoPop.offsetHeight || 220;
      let left = rect ? rect.left - popW + 24 : 16;
      if (left < 12) left = 12;
      if (left + popW > window.innerWidth - 12) left = window.innerWidth - popW - 12;
      let top = rect ? rect.bottom + 8 : 80;
      if (top + popH > window.innerHeight - 16) top = Math.max(16, (rect?.top || 200) - popH - 8);
      infoPop.style.left = left + 'px';
      infoPop.style.top = top + 'px';
    }

    function renderHelpBody() {
      const item = activeHelpItem;
      if (!item) return;
      const hasTabs = Array.isArray(item.tabs) && item.tabs.length > 0;
      const idx = hasTabs ? Math.min(activeHelpTab, item.tabs.length - 1) : 0;
      const activeData = hasTabs ? item.tabs[idx] : item;
      const tabsHtml = hasTabs
        ? '<div class="info-pop-tabs" role="tablist">' + item.tabs.map((tb, i) => '<button type="button" role="tab" aria-selected="' + (i === idx) + '" class="info-pop-tab' + (i === idx ? ' active' : '') + '" onclick="switchHelpTab(' + i + ', event)">' + escHtml(tb.label) + '</button>').join('') + '</div>'
        : '';
      const stepsHtml = activeData.steps?.length
        ? '<ol class="info-pop-steps">' + activeData.steps.map((s) => {
            if (typeof s === 'string') return '<li>' + linkifyText(s) + '</li>';
            return '<li>' + linkifyText(s.text) + (s.cmd ? renderCmdBox(s.cmd) : '') + '</li>';
          }).join('') + '</ol>'
        : '';
      const cmdList = activeData.cmds || (activeData.cmd ? [activeData.cmd] : []);
      const cmdsHtml = cmdList.map((c) => renderCmdBox(c)).join('');
      document.getElementById('infoPopBody').innerHTML = tabsHtml + '<p style="margin:0;">' + linkifyText(activeData.desc) + '</p>' + stepsHtml + cmdsHtml;
    }

    window.switchHelpTab = (idx, ev) => {
      if (ev) ev.stopPropagation();
      activeHelpTab = idx;
      renderHelpBody();
      positionHelpPopover(lastHelpTrigger);
    };
    window.hasHelp = (key) => {
      const map = HELP_MAP[currentLang] || HELP_MAP.th;
      return Boolean(map && map[key]);
    };
    window.closeHelp = () => {
      infoPop.classList.remove('open');
      infoPop.setAttribute('aria-hidden', 'true');
      lastHelpTrigger = null;
    };
    window.openHelp = (key, ev) => {
      if (ev) ev.stopPropagation();
      const map = HELP_MAP[currentLang] || HELP_MAP.th;
      const item = map && map[key];
      if (!item) { closeHelp(); return; }
      const trigger = ev?.currentTarget || ev?.target?.closest?.('button') || null;
      if (infoPop.classList.contains('open') && trigger && lastHelpTrigger === trigger) {
        closeHelp();
        return;
      }
      activeHelpItem = item;
      activeHelpTab = 0;
      lastHelpTrigger = trigger;
      document.getElementById('infoPopTitle').textContent = activeHelpItem.title;
      renderHelpBody();
      infoPop.classList.add('open');
      infoPop.setAttribute('aria-hidden', 'false');
      positionHelpPopover(lastHelpTrigger);
    };

    const outputModalBackdrop = document.getElementById('outputModalBackdrop');
    let activeOutputCheck = null;
    window.closeOutputModal = () => {
      if (!outputModalBackdrop) return;
      outputModalBackdrop.classList.remove('open');
      outputModalBackdrop.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
      activeOutputCheck = null;
    };
    window.openOutputModal = (idx) => {
      const c = REPORT.checks[Number(idx)];
      if (!c || !outputModalBackdrop) return;
      activeOutputCheck = c;
      document.getElementById('outputModalTitle').textContent = c.label || '';
      const badge = document.getElementById('outputModalBadge');
      badge.className = 'badge b-' + (c.status || 'skipped');
      badge.textContent = String(c.status || '').toUpperCase();
      document.getElementById('outputModalDur').textContent = ((c.durationMs || 0) / 1000).toFixed(2) + 's';
      const cmdWrap = document.getElementById('outputModalCmdWrap');
      if (c.command) {
        cmdWrap.style.display = 'flex';
        cmdWrap.innerHTML = '<span class="output-modal-cmd">' + escHtml(c.command) + '</span>' +
          '<button type="button" class="btn btn-sm" style="flex-shrink:0;" onclick="copyCmd(' + escHtml(JSON.stringify(c.command)) + ')">' + escHtml(tStr('btnCopyCmd')) + '</button>';
      } else {
        cmdWrap.style.display = 'none';
        cmdWrap.innerHTML = '';
      }
      document.getElementById('outputModalSummary').textContent = c.summary || '';
      document.getElementById('outputModalPre').textContent = c.output || '';
      const copyOutBtn = document.getElementById('outputModalCopyBtn');
      copyOutBtn.onclick = async () => {
        const ok = await copyToClipboard(activeOutputCheck?.output || '');
        showToast(ok ? 'Copied check output to clipboard' : 'Copy failed');
      };
      outputModalBackdrop.classList.add('open');
      outputModalBackdrop.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
      hideTooltip();
    };

    const uiTooltip = document.getElementById('uiTooltip');
    let activeTipTarget = null;
    function hideTooltip() {
      activeTipTarget = null;
      if (!uiTooltip) return;
      uiTooltip.classList.remove('show');
      uiTooltip.setAttribute('aria-hidden', 'true');
    }
    function isTextClipped(el) {
      return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
    }
    function showTooltip(el) {
      if (!uiTooltip || !el) return;
      const text = el.getAttribute('data-tooltip');
      if (!text || !isTextClipped(el)) { hideTooltip(); return; }
      activeTipTarget = el;
      uiTooltip.textContent = text;
      uiTooltip.classList.add('show');
      uiTooltip.setAttribute('aria-hidden', 'false');
      const rect = el.getBoundingClientRect();
      const tipW = uiTooltip.offsetWidth || 220;
      const tipH = uiTooltip.offsetHeight || 36;
      let left = rect.left + Math.min(rect.width / 2, 120) - tipW / 2;
      if (left < 12) left = 12;
      if (left + tipW > window.innerWidth - 12) left = window.innerWidth - tipW - 12;
      let top = rect.top - tipH - 8;
      if (top < 12) top = Math.min(window.innerHeight - tipH - 12, rect.bottom + 8);
      uiTooltip.style.left = left + 'px';
      uiTooltip.style.top = top + 'px';
    }
    document.addEventListener('mouseover', (e) => {
      const target = e.target.closest?.('[data-tooltip]');
      if (target) showTooltip(target);
      else if (activeTipTarget) hideTooltip();
    });
    document.addEventListener('mouseout', (e) => {
      if (!activeTipTarget) return;
      const related = e.relatedTarget?.closest?.('[data-tooltip]');
      if (related !== activeTipTarget) hideTooltip();
    });
    document.addEventListener('focusin', (e) => {
      const target = e.target.closest?.('[data-tooltip]');
      if (target) showTooltip(target);
    });
    document.addEventListener('focusout', () => hideTooltip());
    window.addEventListener('scroll', hideTooltip, { passive: true });

    document.addEventListener('click', (e) => {
      if (!fabWrap.contains(e.target)) fabWrap.classList.remove('open');
      if (!infoPop.contains(e.target) && !e.target.closest('.info-btn')) closeHelp();
      if (!e.target.closest('.pager-dd')) {
        document.querySelectorAll('.pager-dd.open').forEach((d) => {
          d.classList.remove('open');
          const b = d.querySelector('.pager-dd-btn');
          if (b) b.setAttribute('aria-expanded', 'false');
        });
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        fabWrap.classList.remove('open');
        closeHelp();
        closeOutputModal();
        hideTooltip();
        document.querySelectorAll('.pager-dd.open').forEach((d) => {
          d.classList.remove('open');
          const b = d.querySelector('.pager-dd-btn');
          if (b) b.setAttribute('aria-expanded', 'false');
        });
      }
    });

    window.copyCmd = async (cmd) => {
      const ok = await copyToClipboard(cmd);
      showToast((ok ? 'Copied command: ' : 'Copy failed: ') + cmd);
    };

    // MARK: - Section Tab Navigation & Scroll Spy

    const navSticky = document.getElementById('navSticky');
    const navShell = document.getElementById('navShell');
    const navStrip = document.getElementById('navStrip');
    const navPrevBtn = document.getElementById('navPrevBtn');
    const navNextBtn = document.getElementById('navNextBtn');
    const navLinks = Array.from(document.querySelectorAll('.nav-link[data-tab]'));
    const reportSections = Array.from(document.querySelectorAll('.report-section[data-section]'));
    let activeTab = 'all';
    let lastVisibleActiveBtn = null;

    function syncNavOverflow() {
      if (!navShell || !navStrip) return;
      const maxScroll = Math.max(0, navStrip.scrollWidth - navStrip.clientWidth);
      const canLeft = maxScroll > 4 && navStrip.scrollLeft > 4;
      const canRight = maxScroll > 4 && navStrip.scrollLeft < maxScroll - 4;
      navShell.classList.toggle('can-left', canLeft);
      navShell.classList.toggle('can-right', canRight);
      if (navPrevBtn) navPrevBtn.tabIndex = canLeft ? 0 : -1;
      if (navNextBtn) navNextBtn.tabIndex = canRight ? 0 : -1;
    }
    window.__syncNavOverflow = syncNavOverflow;

    function scrollNavHorizontal(nextLeft) {
      if (!navStrip) return;
      if (typeof navStrip.scrollTo === 'function') {
        navStrip.scrollTo({ left: nextLeft, behavior: 'smooth' });
      } else {
        navStrip.scrollLeft = nextLeft;
      }
    }

    function ensureActiveNavVisible() {
      if (!navStrip) return;
      const activeBtn = navLinks.find((b) => b.classList.contains('active'));
      if (!activeBtn || activeBtn === lastVisibleActiveBtn) return;
      lastVisibleActiveBtn = activeBtn;
      const maxScroll = navStrip.scrollWidth - navStrip.clientWidth;
      if (maxScroll <= 4) return;
      const inset = 68;
      const btnLeft = activeBtn.offsetLeft;
      const btnRight = btnLeft + activeBtn.offsetWidth;
      const viewLeft = navStrip.scrollLeft;
      const viewRight = viewLeft + navStrip.clientWidth;
      if (btnLeft < viewLeft + inset) {
        scrollNavHorizontal(Math.max(0, btnLeft - inset));
      } else if (btnRight > viewRight - inset) {
        scrollNavHorizontal(Math.min(maxScroll, btnRight - navStrip.clientWidth + inset));
      }
    }

    if (navStrip) {
      navStrip.addEventListener('scroll', syncNavOverflow, { passive: true });
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(syncNavOverflow).observe(navStrip);
      }
      window.addEventListener('resize', syncNavOverflow, { passive: true });
    }
    if (navPrevBtn && navStrip) {
      navPrevBtn.onclick = () => {
        const step = Math.max(140, Math.round(navStrip.clientWidth * 0.6));
        scrollNavHorizontal(Math.max(0, navStrip.scrollLeft - step));
      };
    }
    if (navNextBtn && navStrip) {
      navNextBtn.onclick = () => {
        const maxScroll = Math.max(0, navStrip.scrollWidth - navStrip.clientWidth);
        const step = Math.max(140, Math.round(navStrip.clientWidth * 0.6));
        scrollNavHorizontal(Math.min(maxScroll, navStrip.scrollLeft + step));
      };
    }

    window.selectSection = (tab, scrollInto = true) => {
      activeTab = tab || 'all';
      navLinks.forEach((b) => b.classList.toggle('active', b.dataset.tab === activeTab));
      ensureActiveNavVisible();
      if (activeTab === 'all') {
        document.body.classList.remove('single-view');
        reportSections.forEach((s) => s.classList.remove('tab-visible'));
        updateScrollSpy();
      } else {
        document.body.classList.add('single-view');
        reportSections.forEach((s) => s.classList.toggle('tab-visible', s.dataset.section === activeTab));
        if (scrollInto && window.scrollY > 140 && navSticky) {
          const headerEl = document.querySelector('.topbar');
          const targetY = headerEl ? headerEl.offsetTop + headerEl.offsetHeight + 10 : Math.max(0, navSticky.offsetTop - 16);
          if (window.scrollY > targetY + 40) {
            window.scrollTo({ top: targetY, behavior: 'smooth' });
          }
        }
      }
    };

    navLinks.forEach((btn) => {
      btn.onclick = () => {
        const t = btn.dataset.tab;
        if (t === 'all') {
          window.selectSection('all', false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          window.selectSection(t, true);
        }
      };
    });

    function updateScrollSpy() {
      if (navSticky) navSticky.classList.toggle('scrolled', window.scrollY > 120);
      if (activeTab !== 'all') return;
      const y = window.scrollY + 110;
      let current = reportSections[0]?.dataset.section || 'overview';
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24;
      if (atBottom && reportSections.length) {
        current = reportSections[reportSections.length - 1].dataset.section;
      } else {
        for (const sec of reportSections) {
          if (sec.offsetTop <= y) current = sec.dataset.section;
        }
      }
      navLinks.forEach((b) => b.classList.toggle('active', b.dataset.tab === 'all' ? false : b.dataset.tab === current));
      if (window.scrollY < 40) {
        navLinks.forEach((b) => b.classList.toggle('active', b.dataset.tab === 'all'));
      }
      ensureActiveNavVisible();
    }
    window.addEventListener('scroll', updateScrollSpy, { passive: true });
    updateScrollSpy();
    syncNavOverflow();

    // MARK: - Shared Empty State Builder

    function emptyStateHtml({ title, desc, showReset = false, resetFnName = '' }) {
      return '<div class="empty-state">' +
        '<div class="empty-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div>' +
        '<div class="empty-title">' + escHtml(title) + '</div>' +
        '<div class="empty-desc">' + escHtml(desc) + '</div>' +
        (showReset && resetFnName ? '<button type="button" class="btn btn-sm" onclick="' + resetFnName + '()">' + escHtml(tStr('resetFilterBtn')) + '</button>' : '') +
      '</div>';
    }

    // MARK: - Pagination Helper & Pipeline Checks Renderer

    window.__togglePagerDd = (btn, ev) => {
      if (ev) ev.stopPropagation();
      const wrap = btn.closest('.pager-dd');
      const willOpen = wrap && !wrap.classList.contains('open');
      document.querySelectorAll('.pager-dd.open').forEach((d) => {
        d.classList.remove('open');
        const b = d.querySelector('.pager-dd-btn');
        if (b) b.setAttribute('aria-expanded', 'false');
      });
      if (wrap && willOpen) {
        wrap.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    };
    window.__pickPagerSize = (fnName, nextSize, ev) => {
      if (ev) ev.stopPropagation();
      if (typeof window[fnName] === 'function') window[fnName](Number(nextSize));
    };

    function renderPagerFooter({ total, page, pageSize, pageSizes, onPageFn, onSizeFn }) {
      const safeSize = Math.max(1, Number(pageSize) || pageSizes[0] || 5);
      const totalPages = Math.max(1, Math.ceil(total / safeSize));
      const safePage = Math.min(Math.max(1, page), totalPages);
      const start = total === 0 ? 0 : (safePage - 1) * safeSize + 1;
      const end = Math.min(total, safePage * safeSize);
      const rangeHtml = '<span>' + escHtml(tStr('showingRange', { start, end, total })) + '</span>';

      if (total <= pageSizes[0]) return rangeHtml;

      const optionsHtml = pageSizes
        .map((sz) =>
          '<button type="button" role="option" aria-selected="' + (sz === safeSize) + '" class="pager-dd-opt' + (sz === safeSize ? ' active' : '') + '" onclick="__pickPagerSize(' + escHtml(JSON.stringify(onSizeFn)) + ', ' + sz + ', event)">' +
            escHtml(tStr('perPage', { n: sz })) +
          '</button>'
        )
        .join('');

      return rangeHtml +
        '<div class="pager">' +
          '<div class="pager-dd">' +
            '<button type="button" class="pager-dd-btn" aria-haspopup="listbox" aria-expanded="false" aria-label="Rows per page" onclick="__togglePagerDd(this, event)">' +
              '<span>' + escHtml(tStr('perPage', { n: safeSize })) + '</span>' +
              '<svg class="pager-dd-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
            '</button>' +
            '<div class="pager-dd-menu" role="listbox">' + optionsHtml + '</div>' +
          '</div>' +
          '<button type="button" class="pager-btn" aria-label="Previous page"' + (safePage <= 1 ? ' disabled' : '') + ' onclick="' + onPageFn + '(' + (safePage - 1) + ')">&#8249;</button>' +
          '<span class="pager-page">' + escHtml(tStr('pageOf', { page: safePage, pages: totalPages })) + '</span>' +
          '<button type="button" class="pager-btn" aria-label="Next page"' + (safePage >= totalPages ? ' disabled' : '') + ' onclick="' + onPageFn + '(' + (safePage + 1) + ')">&#8250;</button>' +
        '</div>';
    }

    let activeCheckFilter = 'all';
    let checksQuery = '';
    let showAllChecks = false;
    let isPrintExpanded = false;

    function renderCardHtml(c) {
      const idx = REPORT.checks.indexOf(c);
      return '<article class="check-card">' +
        '<div>' +
          '<div class="check-top">' +
            '<div class="check-head-main">' +
              '<div class="check-title" data-tooltip="' + escHtml(c.label) + '">' + escHtml(c.label) + '</div>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">' +
              '<span class="badge b-' + escHtml(c.status) + '">' + escHtml(c.status.toUpperCase()) + '</span>' +
              (hasHelp(c.id) ? '<button type="button" class="info-btn no-print" onclick="openHelp(' + escHtml(JSON.stringify(c.id)) + ', event)" title="Info">i</button>' : '') +
            '</div>' +
          '</div>' +
          '<div class="check-summary" data-tooltip="' + escHtml(c.summary) + '">' + escHtml(c.summary) + '</div>' +
        '</div>' +
        '<div class="check-foot">' +
          '<div class="check-output-slot no-print">' +
            (c.output
              ? '<button type="button" class="output-link no-print" onclick="openOutputModal(' + idx + ')">' +
                  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3"/><line x1="12" y1="15" x2="17" y2="15"/></svg>' +
                  '<span>' + escHtml(tStr('viewOutputBtn')) + '</span>' +
                '</button>'
              : '') +
          '</div>' +
          '<div class="check-meta">' +
            (c.command
              ? '<button type="button" class="cmd-btn" data-tooltip="' + escHtml(c.command) + '" onclick="copyCmd(' + escHtml(JSON.stringify(c.command)) + ')">' + escHtml(c.command) + '</button>'
              : '<span class="cmd-empty">—</span>') +
            '<span style="flex-shrink:0;">' + (c.durationMs / 1000).toFixed(2) + 's</span>' +
          '</div>' +
        '</div>' +
      '</article>';
    }

    window.resetChecksFilters = () => {
      activeCheckFilter = 'all';
      checksQuery = '';
      showAllChecks = false;
      const sb = document.getElementById('checksSearch');
      if (sb) sb.value = '';
      document.querySelectorAll('#checksFilterBar .pill').forEach((x) => x.classList.toggle('active', x.dataset.filter === 'all'));
      renderChecks();
    };
    window.toggleAllChecks = () => {
      showAllChecks = !showAllChecks;
      renderChecks();
    };

    function renderChecks() {
      const q = isPrintExpanded ? '' : checksQuery.trim().toLowerCase();
      const matched = isPrintExpanded
        ? REPORT.checks
        : REPORT.checks.filter((c) => {
            if (activeCheckFilter !== 'all' && c.status !== activeCheckFilter) return false;
            if (!q) return true;
            return (c.label + ' ' + c.summary + ' ' + c.command).toLowerCase().includes(q);
          });
      const gridEl = document.getElementById('checksGrid');
      const footerEl = document.getElementById('checksFooter');
      if (!matched.length) {
        gridEl.innerHTML = emptyStateHtml({
          title: tStr('emptyFilterTitle'),
          desc: tStr('emptyFilterDesc'),
          showReset: activeCheckFilter !== 'all' || Boolean(q),
          resetFnName: 'resetChecksFilters',
        });
        footerEl.innerHTML = '';
        return;
      }
      const isFiltered = isPrintExpanded || activeCheckFilter !== 'all' || Boolean(q);
      const limit = isFiltered || showAllChecks ? matched.length : 6;
      const visible = matched.slice(0, limit);
      gridEl.innerHTML = visible.map(renderCardHtml).join('');

      if (!isFiltered && matched.length > 6) {
        footerEl.innerHTML =
          '<span>' + escHtml(tStr('showingOf', { n: visible.length, total: matched.length })) + '</span>' +
          '<button type="button" class="btn btn-sm" onclick="toggleAllChecks()">' +
            escHtml(showAllChecks ? tStr('showLessBtn', { limit: 6 }) : tStr('showAllBtn', { total: matched.length })) +
          '</button>';
      } else {
        footerEl.innerHTML = '<span>' + escHtml(tStr('showingOf', { n: visible.length, total: matched.length })) + '</span>';
      }
    }

    document.querySelectorAll('#checksFilterBar .pill').forEach((p) => {
      p.onclick = () => {
        document.querySelectorAll('#checksFilterBar .pill').forEach((x) => x.classList.remove('active'));
        p.classList.add('active');
        activeCheckFilter = p.dataset.filter;
        renderChecks();
      };
    });
    document.getElementById('checksSearch').oninput = (e) => { checksQuery = e.target.value; renderChecks(); };

    // MARK: - Generic Filterable & Paginated Table Controller

    function mountTable({
      id,
      items,
      colsSpan,
      defaultLimit = 5,
      pillsId = id + 'Pills',
      extraPillsId = '',
      searchId = '',
      filterFn,
      renderRow,
      emptyFn,
    }) {
      const bodyEl = document.getElementById(id + 'Body');
      const footerEl = document.getElementById(id + 'Footer');
      if (!bodyEl) return;

      const pageSizes = Array.from(new Set([defaultLimit, 5, 10, 25, 50, 100])).sort((a, b) => a - b);
      const state = { pill: 'ALL', extraPill: 'ALL', query: '', page: 1, pageSize: defaultLimit };
      const resetFnName = '__reset_' + id;
      const pageFnName = '__page_' + id;
      const sizeFnName = '__size_' + id;

      window[resetFnName] = () => {
        state.pill = 'ALL';
        state.extraPill = 'ALL';
        state.query = '';
        state.page = 1;
        const sEl = searchId ? document.getElementById(searchId) : null;
        if (sEl) sEl.value = '';
        document.querySelectorAll('#' + pillsId + ' .pill').forEach((x) => x.classList.toggle('active', x.dataset.val === 'ALL'));
        if (extraPillsId) {
          document.querySelectorAll('#' + extraPillsId + ' .pill').forEach((x) => x.classList.toggle('active', x.dataset.val === 'ALL'));
        }
        renderTbl();
      };
      window[pageFnName] = (nextPage) => {
        state.page = Math.max(1, Number(nextPage) || 1);
        renderTbl();
      };
      window[sizeFnName] = (nextSize) => {
        state.pageSize = Math.max(1, Number(nextSize) || defaultLimit);
        state.page = 1;
        renderTbl();
      };

      function renderTbl() {
        if (isPrintExpanded) {
          const allRows = items || [];
          if (!allRows.length) {
            const customEmpty = emptyFn ? emptyFn(false, resetFnName) : null;
            const htmlEmpty = customEmpty || emptyStateHtml({
              title: tStr('emptyFilterTitle'),
              desc: tStr('emptyFilterDesc'),
              showReset: false,
              resetFnName,
            });
            bodyEl.innerHTML = '<tr><td colspan="' + colsSpan + '" style="padding:0;">' + htmlEmpty + '</td></tr>';
            if (footerEl) footerEl.innerHTML = '';
            return;
          }
          bodyEl.innerHTML = allRows.map(renderRow).join('');
          if (footerEl) footerEl.innerHTML = '';
          return;
        }
        const q = state.query.trim().toLowerCase();
        const filtered = (items || []).filter((item) => filterFn(item, state, q));
        const isFiltered = state.pill !== 'ALL' || state.extraPill !== 'ALL' || Boolean(q);

        if (!filtered.length) {
          const customEmpty = emptyFn ? emptyFn(isFiltered, resetFnName) : null;
          const htmlEmpty = customEmpty || emptyStateHtml({
            title: tStr('emptyFilterTitle'),
            desc: tStr('emptyFilterDesc'),
            showReset: isFiltered,
            resetFnName,
          });
          bodyEl.innerHTML = '<tr><td colspan="' + colsSpan + '" style="padding:0;">' + htmlEmpty + '</td></tr>';
          if (footerEl) footerEl.innerHTML = '';
          return;
        }

        const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
        if (state.page > totalPages) state.page = totalPages;
        const startIdx = (state.page - 1) * state.pageSize;
        const visible = filtered.slice(startIdx, startIdx + state.pageSize);
        bodyEl.innerHTML = visible.map(renderRow).join('');
        if (footerEl) {
          footerEl.innerHTML = renderPagerFooter({
            total: filtered.length,
            page: state.page,
            pageSize: state.pageSize,
            pageSizes,
            onPageFn: pageFnName,
            onSizeFn: sizeFnName,
          });
        }
      }

      document.querySelectorAll('#' + pillsId + ' .pill').forEach((p) => {
        p.onclick = () => {
          document.querySelectorAll('#' + pillsId + ' .pill').forEach((x) => x.classList.remove('active'));
          p.classList.add('active');
          state.pill = p.dataset.val;
          state.page = 1;
          renderTbl();
        };
      });
      if (extraPillsId) {
        document.querySelectorAll('#' + extraPillsId + ' .pill').forEach((p) => {
          p.onclick = () => {
            document.querySelectorAll('#' + extraPillsId + ' .pill').forEach((x) => x.classList.remove('active'));
            p.classList.add('active');
            state.extraPill = p.dataset.val;
            state.page = 1;
            renderTbl();
          };
        });
      }
      if (searchId) {
        const sEl = document.getElementById(searchId);
        if (sEl) {
          sEl.oninput = (e) => { state.query = e.target.value; state.page = 1; renderTbl(); };
        }
      }

      tableUpdaters.push(renderTbl);
      renderTbl();
    }

    function fmtBytesClient(b) {
      if (!b) return '0 B';
      if (b < 1024) return b + ' B';
      if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
      return (b / 1048576).toFixed(2) + ' MB';
    }

    // MARK: - Mount Report Tables

    const osvSkipped = REPORT.checks.find((c) => c.id === 'osv')?.status === 'skipped';
    const trivySkipped = REPORT.checks.find((c) => c.id === 'trivy')?.status === 'skipped';

    mountTable({
      id: 'vuln',
      items: REPORT.vulnerabilities || [],
      colsSpan: 6,
      defaultLimit: 5,
      extraPillsId: 'vulnScannerPills',
      searchId: 'vulnSearch',
      filterFn: (v, st, q) => {
        if (st.pill !== 'ALL' && v.severity !== st.pill) return false;
        if (st.extraPill !== 'ALL' && v.scanner !== st.extraPill) return false;
        if (!q) return true;
        return (v.id + ' ' + v.packageName + ' ' + v.severity + ' ' + v.scanner).toLowerCase().includes(q);
      },
      renderRow: (v) => {
        const u = validUrl(v.advisoryUrl);
        return '<tr>' +
          '<td>' + escHtml(v.scanner) + '</td>' +
          '<td><span class="badge b-' + escHtml(v.severity) + '">' + escHtml(v.severity) + '</span></td>' +
          '<td><code>' + escHtml(v.packageName) + '</code></td>' +
          '<td><code>' + escHtml(v.installedVersion) + '</code></td>' +
          '<td><code>' + escHtml(v.fixedVersion) + '</code></td>' +
          '<td>' + (u ? '<a href="' + escHtml(u) + '" target="_blank" rel="noopener noreferrer">' + escHtml(v.id) + '</a>' : escHtml(v.id)) + '</td>' +
        '</tr>';
      },
      emptyFn: (isFiltered, resetFnName) => {
        if (!REPORT.vulnerabilities?.length && !isFiltered) {
          if (osvSkipped && trivySkipped) {
            return emptyStateHtml({ title: tStr('emptySkippedVulnsTitle'), desc: tStr('emptySkippedVulnsDesc') });
          }
          return emptyStateHtml({ title: tStr('emptyNoVulnsTitle'), desc: tStr('emptyNoVulnsDesc') });
        }
        return emptyStateHtml({ title: tStr('emptyFilterTitle'), desc: tStr('emptyFilterDesc'), showReset: isFiltered, resetFnName });
      },
    });

    if (REPORT.sonar?.issues?.length) {
      const base = validUrl((REPORT.sonar.hostUrl || '').replace(/\\/$/, ''));
      const key = encodeURIComponent(REPORT.sonar.projectKey || '') + (REPORT.sonar.branch ? '&branch=' + encodeURIComponent(REPORT.sonar.branch) : '');
      mountTable({
        id: 'sonarIssues',
        items: REPORT.sonar.issues,
        colsSpan: 6,
        defaultLimit: 5,
        searchId: 'sonarIssuesSearch',
        filterFn: (iss, st, q) => {
          if (st.pill !== 'ALL' && iss.type !== st.pill) return false;
          if (!q) return true;
          return (iss.file + ' ' + iss.message + ' ' + iss.severity + ' ' + iss.type).toLowerCase().includes(q);
        },
        renderRow: (iss) => {
          const loc = iss.line ? iss.file + ':' + iss.line : iss.file;
          const url = base ? base + '/project/issues?id=' + key + '&open=' + encodeURIComponent(iss.key) + '&resolved=false' : '';
          return '<tr>' +
            '<td><span class="badge b-' + escHtml(iss.severity) + '">' + escHtml(iss.severity) + '</span></td>' +
            '<td><span class="meta-chip">' + escHtml(iss.type) + '</span></td>' +
            '<td><code>' + escHtml(loc) + '</code></td>' +
            '<td>' + escHtml(iss.message) + '</td>' +
            '<td style="white-space:nowrap;">' + escHtml(iss.effort || '—') + '</td>' +
            '<td>' + (url ? '<a href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">Open ↗</a>' : '—') + '</td>' +
          '</tr>';
        },
      });
    }

    if (REPORT.sonar?.hotspots?.items?.length) {
      const base = validUrl((REPORT.sonar.hostUrl || '').replace(/\\/$/, ''));
      const key = encodeURIComponent(REPORT.sonar.projectKey || '') + (REPORT.sonar.branch ? '&branch=' + encodeURIComponent(REPORT.sonar.branch) : '');
      mountTable({
        id: 'sonarHotspots',
        items: REPORT.sonar.hotspots.items,
        colsSpan: 5,
        defaultLimit: 5,
        searchId: 'sonarHotspotsSearch',
        filterFn: (h, st, q) => {
          if (st.pill !== 'ALL' && h.vulnerabilityProbability !== st.pill) return false;
          return !q || ((h.file || '') + ' ' + (h.message || '') + ' ' + (h.securityCategory || '')).toLowerCase().includes(q);
        },
        renderRow: (h) => {
          const loc = h.line ? h.file + ':' + h.line : h.file;
          const url = base ? base + '/security_hotspots?id=' + key + '&hotspots=' + encodeURIComponent(h.key) : '';
          return '<tr>' +
            '<td><span class="badge b-' + escHtml(h.vulnerabilityProbability) + '">' + escHtml(h.vulnerabilityProbability) + '</span></td>' +
            '<td><span class="meta-chip">' + escHtml(h.securityCategory || 'security') + '</span></td>' +
            '<td><code>' + escHtml(loc) + '</code></td>' +
            '<td>' + escHtml(h.message) + '</td>' +
            '<td>' + (url ? '<a href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">Review ↗</a>' : '—') + '</td>' +
          '</tr>';
        },
      });
    }

    if (REPORT.sonar?.lowCoverageFiles?.length) {
      mountTable({
        id: 'sonarCov',
        items: REPORT.sonar.lowCoverageFiles,
        colsSpan: 5,
        defaultLimit: 5,
        searchId: 'sonarCovSearch',
        filterFn: (f, st, q) => {
          if (st.pill === 'UNDER50' && f.coverage >= 50) return false;
          if (st.pill === 'MID' && (f.coverage < 50 || f.coverage >= 80)) return false;
          if (st.pill === 'HIGH' && f.coverage < 80) return false;
          return !q || f.file.toLowerCase().includes(q);
        },
        renderRow: (f) => {
          const pct = Math.max(0, Math.min(100, Number(f.coverage ?? 0)));
          const barColor = pct >= 80 ? 'var(--c-pass)' : pct >= 50 ? 'var(--c-warn)' : 'var(--c-fail)';
          return '<tr>' +
            '<td><code>' + escHtml(f.file) + '</code></td>' +
            '<td style="min-width:130px;"><div style="display:flex;align-items:center;gap:8px;"><strong style="min-width:44px;font-variant-numeric:tabular-nums;">' + pct + '%</strong><div class="dur-track" style="flex:1;"><div class="dur-fill" style="width:' + pct + '%;background:' + barColor + ';"></div></div></div></td>' +
            '<td>' + escHtml(f.uncoveredLines) + '</td>' +
            '<td>' + escHtml(f.linesToCover) + '</td>' +
            '<td>' + escHtml(f.ncloc) + '</td>' +
          '</tr>';
        },
      });
    }

    if (REPORT.secretScan?.findings?.length) {
      mountTable({
        id: 'secretFindings',
        items: REPORT.secretScan.findings,
        colsSpan: 4,
        defaultLimit: 5,
        searchId: 'secretFindingsSearch',
        filterFn: (f, st, q) => {
          if (st.pill === 'HIGH' && f.severity !== 'HIGH' && f.severity !== 'CRITICAL') return false;
          if (st.pill === 'MEDIUM' && (f.severity === 'HIGH' || f.severity === 'CRITICAL')) return false;
          return !q || ((f.file || '') + ' ' + (f.ruleId || '') + ' ' + (f.title || '')).toLowerCase().includes(q);
        },
        renderRow: (f) => '<tr><td><span class="badge b-' + escHtml(f.severity) + '">' + escHtml(f.severity) + '</span></td><td><code>' + escHtml(f.ruleId) + '</code></td><td><code>' + escHtml(f.file) + (f.line ? ':' + f.line : '') + '</code>' + (f.tracked === false ? ' <span class="meta-chip">local</span>' : '') + '</td><td>' + escHtml(f.title) + '</td></tr>',
      });
    }

    const HEADER_GUIDES = {
      server_tokens: {
        severity: 'LOW',
        th: 'เปิดเผยชื่อและเวอร์ชันของ Nginx ใน Response Header ทำให้ผู้โจมตีรู้รุ่นและหาช่องโหว่เฉพาะเวอร์ชันได้ง่ายขึ้น',
        en: 'Exposes the exact web server software/version in response headers, aiding targeted CVE reconnaissance.',
        snippet: 'server_tokens off;',
      },
      csp: {
        severity: 'HIGH',
        th: 'ควบคุมแหล่งที่มาของ Script/Style/API เพื่อป้องกันการรันสคริปต์แปลกปลอม (XSS) และการขโมยข้อมูล',
        en: 'Restricts allowed script/style/API origins to prevent XSS payload execution and data exfiltration.',
        snippet: ${safeJson(`add_header Content-Security-Policy "default-src 'self'; object-src 'none'; frame-ancestors 'self';" always;`)},
      },
      xfo: {
        severity: 'MEDIUM',
        th: 'ป้องกันไม่ให้เว็บอื่นนำหน้าเว็บของเราไปซ่อนฝังใน <iframe> เพื่อหลอกผู้ใช้กด (Clickjacking)',
        en: 'Prevents the app from being embedded in unauthorized iframes (Clickjacking protection).',
        snippet: 'add_header X-Frame-Options "SAMEORIGIN" always;',
      },
      nosniff: {
        severity: 'MEDIUM',
        th: 'ป้องกันเบราว์เซอร์เดา Content-Type เอง (MIME Sniffing) ซึ่งอาจแปลงไฟล์อัปโหลดให้รันเป็น Script ได้',
        en: 'Stops browsers from MIME-sniffing files into executable script/HTML types.',
        snippet: 'add_header X-Content-Type-Options "nosniff" always;',
      },
      referrer: {
        severity: 'LOW',
        th: 'จำกัดไม่ให้ URL เต็มหรือ Query Params ภายในระบบหลุดออกไปยังเว็บไซต์ภายนอกผ่าน Referer header',
        en: 'Prevents internal paths and query parameters from leaking to external origins in Referer headers.',
        snippet: 'add_header Referrer-Policy "strict-origin-when-cross-origin" always;',
      },
      permissions: {
        severity: 'LOW',
        th: 'ปิดสิทธิ์เข้าถึง Camera, Microphone และ Geolocation โดยค่าเริ่มต้น ลดผลกระทบหากมีสคริปต์บุคคลที่สาม',
        en: 'Disables sensitive browser hardware APIs (camera, mic, geolocation) by default.',
        snippet: 'add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;',
      },
    };

    const APPSEC_RULE_GUIDES = {
      'unsanitized-v-html': {
        th: 'แก้โดยส่งค่าผ่าน DOMPurify.sanitize(...) ก่อนแสดงผลใน v-html หรือเปลี่ยนไปใช้ text interpolation {{ ... }}',
        en: 'Pass dynamic HTML through DOMPurify.sanitize(...) before v-html, or use plain text interpolation {{ ... }}.',
      },
      'unsanitized-dangerous-html': {
        th: 'แก้โดยส่งค่าผ่าน DOMPurify.sanitize(...) ก่อนกำหนดให้ dangerouslySetInnerHTML',
        en: 'Wrap dynamic HTML with DOMPurify.sanitize(...) before passing to dangerouslySetInnerHTML.',
      },
      'dangerous-dom-sink': {
        th: 'หลีกเลี่ยง innerHTML/eval หรือ sanitize ข้อมูลทั้งหมดก่อนเขียนลง DOM',
        en: 'Avoid raw innerHTML/eval sinks or sanitize untrusted input strictly before DOM writes.',
      },
      'insecure-http-url': {
        th: 'เปลี่ยนเป็น https:// เพื่อเข้ารหัสข้อมูลระหว่างรับส่ง (ยกเว้น localhost เพื่อทดสอบ)',
        en: 'Switch plain http:// endpoints to https:// for transport encryption.',
      },
      'target-blank-no-noopener': {
        th: 'เพิ่ม rel="noopener noreferrer" ในแท็ก <a target="_blank"> ทุกจุดเพื่อกัน Reverse Tabnabbing',
        en: 'Add rel="noopener noreferrer" to every <a target="_blank"> anchor to prevent reverse tabnabbing.',
      },
      'exposed-sourcemap': {
        th: 'ปิดการสร้างหรืออัปโหลดไฟล์ .map ขึ้น Production web server เพื่อลดการเปิดเผยโค้ดต้นฉบับ',
        en: 'Disable or strip .map source maps from production web assets to avoid exposing source structure.',
      },
    };

    window.copyMissingHeaders = async () => {
      const missing = (REPORT.appsec?.headers || []).filter((h) => !h.present);
      if (!missing.length) return showToast('All headers are present');
      const target = missing[0]?.target || 'docker/nginx/default.conf';
      const isNginx = /\\.conf$|nginx/i.test(target);
      const snippet = (isNginx ? '# Add inside server { ... } in ' : '# Add to ') + target + '\\n' +
        missing.map((h) => h.snippet || HEADER_GUIDES[h.key]?.snippet || '').filter(Boolean).join('\\n');
      const ok = await copyToClipboard(snippet);
      showToast(ok ? 'Copied ' + missing.length + ' header setting(s)' : 'Copy failed');
    };

    if (REPORT.appsec?.headersApplicable && REPORT.appsec?.headers?.length) {
      mountTable({
        id: 'appsecHeaders',
        items: REPORT.appsec.headers,
        colsSpan: 4,
        defaultLimit: 10,
        searchId: 'appsecHeadersSearch',
        filterFn: (h, st, q) => {
          if (st.pill === 'MISSING' && h.present) return false;
          if (st.pill === 'PRESENT' && !h.present) return false;
          const guide = HEADER_GUIDES[h.key] || {};
          const risk = (guide[currentLang] || h.risk || guide.en || '');
          const fix = (h.snippet || guide.snippet || '');
          return !q || (h.label + ' ' + (h.target || '') + ' ' + risk + ' ' + fix).toLowerCase().includes(q);
        },
        renderRow: (h) => {
          const guide = HEADER_GUIDES[h.key] || {};
          const riskText = guide[currentLang] || h.risk || guide.en || '—';
          const fixSnippet = h.snippet || guide.snippet || '—';
          const sevCls = h.present ? 'passed' : (h.severity || guide.severity || 'MEDIUM') === 'HIGH' ? 'failed' : 'warning';
          return '<tr>' +
            '<td><span class="badge b-' + sevCls + '">' + (h.present ? 'PRESENT' : 'MISSING') + '</span></td>' +
            '<td><strong>' + escHtml(h.label) + '</strong><div style="font-size:0.74rem;color:var(--muted);margin-top:2px;"><code>' + escHtml(h.target || 'nginx') + '</code></div></td>' +
            '<td style="max-width:340px;">' + escHtml(riskText) + '</td>' +
            '<td>' + (fixSnippet !== '—'
              ? '<div class="code-copy-inline"><code>' + escHtml(fixSnippet) + '</code><button type="button" class="btn btn-sm no-print" onclick="copyCmd(' + escHtml(JSON.stringify(fixSnippet)) + ')">Copy</button></div>'
              : '—') + '</td>' +
          '</tr>';
        },
      });
    }

    if (REPORT.appsec?.findings?.length) {
      mountTable({
        id: 'appsecFindings',
        items: REPORT.appsec.findings,
        colsSpan: 5,
        defaultLimit: 5,
        searchId: 'appsecSearch',
        filterFn: (f, st, q) => {
          if (st.pill === 'HIGH' && f.severity !== 'HIGH' && f.severity !== 'CRITICAL') return false;
          if (st.pill === 'MEDIUM' && f.severity !== 'MEDIUM') return false;
          if (st.pill === 'LOW' && f.severity !== 'LOW') return false;
          return !q || (f.rule + ' ' + f.file + ' ' + f.detail + ' ' + f.category).toLowerCase().includes(q);
        },
        renderRow: (f) => {
          const guide = APPSEC_RULE_GUIDES[f.rule]?.[currentLang] || APPSEC_RULE_GUIDES[f.rule]?.en || '';
          return '<tr><td><span class="badge b-' + escHtml(f.severity) + '">' + escHtml(f.severity) + '</span></td><td><span class="meta-chip">' + escHtml(f.category) + '</span></td><td><code>' + escHtml(f.rule) + '</code></td><td><code>' + escHtml(f.file) + (f.line ? ':' + f.line : '') + '</code></td><td><div>' + escHtml(f.detail) + '</div>' + (guide ? '<div style="font-size:0.74rem;color:var(--muted);margin-top:3px;">' + escHtml(guide) + '</div>' : '') + '</td></tr>';
        },
      });
    }

    if (REPORT.appsec?.misconfigs?.length) {
      mountTable({
        id: 'appsecMisconfigs',
        items: REPORT.appsec.misconfigs,
        colsSpan: 5,
        defaultLimit: 5,
        searchId: 'appsecMisconfigsSearch',
        filterFn: (m, st, q) => {
          if (st.pill === 'HIGH' && m.severity !== 'HIGH' && m.severity !== 'CRITICAL') return false;
          if (st.pill === 'MEDIUM' && m.severity !== 'MEDIUM') return false;
          if (st.pill === 'LOW' && m.severity !== 'LOW') return false;
          return !q || ((m.id || '') + ' ' + (m.file || '') + ' ' + (m.title || '') + ' ' + (m.resolution || '')).toLowerCase().includes(q);
        },
        renderRow: (m) => '<tr><td><span class="badge b-' + escHtml(m.severity) + '">' + escHtml(m.severity) + '</span></td><td><code>' + escHtml(m.id) + '</code></td><td><code>' + escHtml(m.file) + '</code></td><td>' + escHtml(m.title) + '</td><td>' + escHtml(m.resolution || '—') + '</td></tr>',
      });
    }

    if (REPORT.pentest?.alerts?.length) {
      mountTable({
        id: 'pentestAlerts',
        items: REPORT.pentest.alerts,
        colsSpan: 4,
        defaultLimit: 5,
        searchId: 'pentestSearch',
        filterFn: (a, st, q) => {
          if (st.pill !== 'ALL' && String(a.riskcode) !== st.pill) return false;
          return !q || (a.alert + ' ' + a.desc + ' ' + a.solution).toLowerCase().includes(q);
        },
        renderRow: (a) => {
          const sev = a.riskcode === 3 ? 'HIGH' : a.riskcode === 2 ? 'MEDIUM' : a.riskcode === 1 ? 'LOW' : 'INFO';
          return '<tr><td><span class="badge b-' + sev + '">' + escHtml(a.riskdesc || sev) + '</span></td><td><strong>' + escHtml(a.alert) + '</strong>' + (a.desc ? '<div style="font-size:0.75rem;color:var(--muted);margin-top:2px;">' + escHtml(a.desc) + '</div>' : '') + '</td><td>' + escHtml(a.count) + '</td><td>' + escHtml(a.solution || '—') + '</td></tr>';
        },
      });
    }

    if (REPORT.bundle?.topChunks?.length) {
      mountTable({
        id: 'bundleChunks',
        items: REPORT.bundle.topChunks,
        colsSpan: 5,
        defaultLimit: 5,
        searchId: 'bundleSearch',
        filterFn: (c, st, q) => {
          if (st.pill === 'OVER' && !c.overBudget) return false;
          if ((st.pill === 'js' || st.pill === 'css') && c.type !== st.pill) return false;
          return !q || c.file.toLowerCase().includes(q);
        },
        renderRow: (c) => '<tr><td><code>' + escHtml(c.file) + '</code></td><td><span class="meta-chip">' + escHtml(c.type.toUpperCase()) + '</span></td><td>' + escHtml(fmtBytesClient(c.bytes)) + '</td><td>' + escHtml(fmtBytesClient(c.gzipBytes)) + '</td><td><span class="badge b-' + (c.overBudget ? 'warning' : 'passed') + '">' + (c.overBudget ? 'OVER' : 'OK') + '</span></td></tr>',
      });
    }

    if (REPORT.depsAudit?.outdated?.length) {
      mountTable({
        id: 'depsOutdated',
        items: REPORT.depsAudit.outdated,
        colsSpan: 6,
        defaultLimit: 5,
        searchId: 'depsSearch',
        filterFn: (d, st, q) => {
          if (st.pill !== 'ALL' && d.changeType !== st.pill) return false;
          return !q || d.name.toLowerCase().includes(q);
        },
        renderRow: (d) => {
          const bCls = d.changeType === 'major' ? 'CRITICAL' : d.changeType === 'minor' ? 'MEDIUM' : 'PATCH';
          return '<tr><td><code>' + escHtml(d.name) + '</code></td><td><code>' + escHtml(d.current) + '</code></td><td><code>' + escHtml(d.wanted) + '</code></td><td><code>' + escHtml(d.latest) + '</code></td><td>' + escHtml(d.dependencyType) + '</td><td><span class="badge b-' + bCls + '">' + escHtml(d.changeType.toUpperCase()) + '</span></td></tr>';
        },
      });
    }

    if (REPORT.testMetrics?.slowestSuites?.length) {
      mountTable({
        id: 'slowSuites',
        items: REPORT.testMetrics.slowestSuites,
        colsSpan: 3,
        defaultLimit: 5,
        searchId: 'slowSuitesSearch',
        filterFn: (s, _st, q) => !q || s.file.toLowerCase().includes(q),
        renderRow: (s) => '<tr><td><code>' + escHtml(s.file) + '</code></td><td>' + escHtml(s.tests) + '</td><td>' + (s.durationMs / 1000).toFixed(2) + 's</td></tr>',
      });
    }

    if (REPORT.testMetrics?.lowCoverageFiles?.length) {
      mountTable({
        id: 'lowCovFiles',
        items: REPORT.testMetrics.lowCoverageFiles,
        colsSpan: 3,
        defaultLimit: 5,
        searchId: 'lowCovSearch',
        filterFn: (f, _st, q) => !q || f.file.toLowerCase().includes(q),
        renderRow: (f) => '<tr><td><code>' + escHtml(f.file) + '</code></td><td>' + escHtml(f.lines) + '%</td><td>' + escHtml(f.branches) + '%</td></tr>',
      });
    }

    if (REPORT.insights?.largestFiles?.length) {
      mountTable({
        id: 'largestFiles',
        items: REPORT.insights.largestFiles,
        colsSpan: 2,
        defaultLimit: 5,
        searchId: 'largestFilesSearch',
        filterFn: (f, _st, q) => !q || f.file.toLowerCase().includes(q),
        renderRow: (f) => '<tr><td><code>' + escHtml(f.file) + '</code></td><td>' + escHtml(fmtBytesClient(f.size)) + '</td></tr>',
      });
    }

    isHelpReady = true;
    renderChecks();

    // MARK: - Interactive Donut & Stack Legend Sync

    const donutSvg = document.querySelector('.donut-svg');
    const donutLegend = document.getElementById('donutLegend');
    const centerVal = document.getElementById('donutCenterVal');
    const centerLbl = document.getElementById('donutCenterLbl');
    function highlightSegment(segName) {
      if (!donutSvg || !centerVal || !centerLbl) return;
      if (!segName) {
        donutSvg.classList.remove('has-hover');
        if (donutLegend) donutLegend.classList.remove('has-hover');
        document.querySelectorAll('.donut-seg, .legend-item').forEach((el) => el.classList.remove('active'));
        centerVal.textContent = REPORT.summary.score + '%';
        centerLbl.textContent = 'SCORE';
        return;
      }
      donutSvg.classList.add('has-hover');
      if (donutLegend) donutLegend.classList.add('has-hover');
      document.querySelectorAll('.donut-seg, .legend-item').forEach((el) => {
        el.classList.toggle('active', el.dataset.seg === segName);
      });
      const targetSeg = donutSvg.querySelector('.donut-seg[data-seg="' + segName + '"]');
      const countMap = { passed: REPORT.summary.passed, warning: REPORT.summary.warnings, failed: REPORT.summary.failed, skipped: REPORT.summary.skipped };
      centerVal.textContent = String(targetSeg ? targetSeg.dataset.count : (countMap[segName] ?? 0));
      centerLbl.textContent = segName.toUpperCase();
    }
    document.querySelectorAll('.donut-seg, .legend-item').forEach((el) => {
      const seg = el.dataset.seg;
      el.addEventListener('mouseenter', () => highlightSegment(seg));
      el.addEventListener('mouseleave', () => highlightSegment(null));
      el.addEventListener('click', () => {
        if (activeTab !== 'all' && activeTab !== 'checks') window.selectSection('checks', true);
        const pill = document.querySelector('#checksFilterBar .pill[data-filter="' + seg + '"]');
        if (pill) pill.click();
        if (activeTab === 'all') document.getElementById('checks').scrollIntoView({ behavior: 'smooth' });
      });
    });

    const stackBar = document.getElementById('stackBar');
    const stackChips = document.getElementById('stackChips');
    function highlightExt(ext) {
      const has = Boolean(ext);
      if (stackBar) stackBar.classList.toggle('has-hover', has);
      if (stackChips) stackChips.classList.toggle('has-hover', has);
      document.querySelectorAll('.stack-seg, .ext-chip').forEach((el) => {
        el.classList.toggle('active', has && el.dataset.ext === ext);
      });
    }
    document.querySelectorAll('.stack-seg, .ext-chip').forEach((el) => {
      const ext = el.dataset.ext;
      el.addEventListener('mouseenter', () => highlightExt(ext));
      el.addEventListener('mouseleave', () => highlightExt(null));
    });

    // MARK: - Exporters

    function downloadBlob(content, filename, mime) {
      const objectUrl = URL.createObjectURL(new Blob([content], { type: mime }));
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    }
    document.getElementById('btnCopyMd').onclick = async () => {
      const ok = await copyToClipboard(MARKDOWN);
      showToast(ok ? 'Copied Markdown report to clipboard' : 'Copy failed');
    };
    document.getElementById('btnDownloadMd').onclick = () => downloadBlob(MARKDOWN, PROJECT_SLUG + '-report.md', 'text/markdown');
    document.getElementById('btnDownloadJson').onclick = () => downloadBlob(JSON.stringify(REPORT, null, 2), PROJECT_SLUG + '-report.json', 'application/json');
    function enterPrintMode() {
      if (isPrintExpanded) return;
      isPrintExpanded = true;
      fabWrap.classList.remove('open');
      closeHelp();
      closeOutputModal();
      hideTooltip();
      document.querySelectorAll('.pager-dd.open').forEach((d) => {
        d.classList.remove('open');
        const b = d.querySelector('.pager-dd-btn');
        if (b) b.setAttribute('aria-expanded', 'false');
      });
      document.body.style.overflow = '';
      renderChecks();
      tableUpdaters.forEach((fn) => fn());
    }
    function exitPrintMode() {
      if (!isPrintExpanded) return;
      isPrintExpanded = false;
      renderChecks();
      tableUpdaters.forEach((fn) => fn());
    }
    window.addEventListener('beforeprint', enterPrintMode);
    window.addEventListener('afterprint', exitPrintMode);
    document.getElementById('btnPrint').onclick = () => {
      enterPrintMode();
      window.print();
    };

    document.getElementById('btnExportPng').onclick = async () => {
      try {
        fabWrap.classList.remove('open');
        const root = document.getElementById('reportRoot');
        const clone = root.cloneNode(true);
        clone.querySelectorAll('.no-print').forEach((el) => el.remove());
        const styles = Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('\\n').replace(/]]>/g, ']]]]><![CDATA[>');
        const serializedClone = typeof XMLSerializer !== 'undefined' ? new XMLSerializer().serializeToString(clone) : clone.outerHTML;
        const width = Math.max(1080, root.scrollWidth);
        const height = root.scrollHeight + 40;
        const scale = height > 7500 ? 1 : 2;
        const bg = getComputedStyle(document.body).backgroundColor;
        const bodyCls = document.body.classList.contains('single-view') ? ' class="single-view"' : '';
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '">' +
          '<foreignObject width="100%" height="100%">' +
            '<div xmlns="http://www.w3.org/1999/xhtml"' + bodyCls + ' data-theme="' + escHtml(html.getAttribute('data-theme')) + '" style="--accent:' + escHtml(getComputedStyle(html).getPropertyValue('--accent')) + ';background:' + escHtml(bg) + ';color:var(--text);padding:20px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;">' +
              '<style><![CDATA[' + styles + ']]></style>' +
              serializedClone +
            '</div>' +
          '</foreignObject>' +
        '</svg>';
        const img = new Image();
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
        img.onerror = () => {
          URL.revokeObjectURL(url);
          showToast('PNG export failed');
        };
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = width * scale;
          canvas.height = height * scale;
          const ctx = canvas.getContext('2d');
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0);
          URL.revokeObjectURL(url);
          canvas.toBlob((blob) => {
            if (!blob) return showToast('PNG export failed');
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = PROJECT_SLUG + '-report.png';
            a.click();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
            showToast('Exported PNG image');
          }, 'image/png');
        };
        img.src = url;
      } catch (err) {
        showToast('PNG export error: ' + err.message);
      }
    };
  </script>
</body>
</html>`
}
