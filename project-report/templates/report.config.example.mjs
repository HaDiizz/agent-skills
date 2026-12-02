export default {
  lang: 'en',
  timeZone: 'UTC',
  project: {
    displayName: 'My Project',
    description: 'Automated project health, coverage, supply-chain security, and DAST baseline report',
  },
  theme: {
    mode: 'light',
    preset: 'sky',
    accent: '#66A1FF',
  },
  sonarqube: {
    teamHostHint: '',
    // Branch to read (SONAR_BRANCH wins); needs Developer Edition or SonarCloud.
    // branch: 'develop',
  },
  outDir: 'reports',
  // Cap the file and asset lists in very large repositories (0 or omitted keeps every entry).
  // limits: { maxListItems: 0 },
  checks: {
    bundle: {
      budgetKb: 500,
      // distDir: '.next/static', // detected per stack; set it to analyse another folder
    },
    // Any check accepts { enabled, label, cmd, args } and replaces what was detected, for any stack:
    // lint: { label: 'staticcheck', cmd: 'staticcheck', args: ['./...'] },
    // Backends (Laravel, Go, Django, Rails, Spring, ...) are not started for the DAST scan automatically.
    // Start one here, bound to 127.0.0.1:4173, or pass PENTEST_TARGET_URL instead:
    // pentest: { previewCmd: { cmd: 'php', args: ['artisan', 'serve', '--host=127.0.0.1', '--port=4173'] } },
  },
}
