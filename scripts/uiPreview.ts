/** Renderer-only, synthetic screenshot harness. Never imports main-process runtime code. */
import { build } from 'esbuild'
import { chromium, type Page } from 'playwright'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile, copyFile, readdir } from 'node:fs/promises'
import { resolve, join, extname } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const label = process.argv[process.argv.indexOf('--label') + 1]
if (!process.argv.includes('--label') || !label || !/^[a-zA-Z0-9_-]+$/.test(label))
  throw Error('Usage: pnpm tsx scripts/uiPreview.ts --label <name> (letters, digits, _ or -)')
const app = join(root, '.private/ui-preview/app'),
  out = join(root, '.private/ui-preview/shots', label)
await mkdir(app, { recursive: true })
await mkdir(out, { recursive: true })
await build({
  entryPoints: [join(root, 'apps/desktop/src/renderer/index.tsx')],
  outfile: join(app, 'ui.js'),
  platform: 'browser',
  loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
  bundle: true,
  packages: 'bundle',
  target: 'es2023',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
await copyFile(join(root, 'apps/desktop/src/renderer/index.html'), join(app, 'index.html'))
// Separate same-origin stylesheet preserves the original CSP; no app styles are changed.
const backdropCSS = ['light', 'dark']
  .map((theme) => {
    const dark = theme === 'dark'
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="980" height="720"><rect width="980" height="720" fill="${dark ? '#172234' : '#aabdd8'}"/><rect x="12" y="12" width="940" height="680" rx="12" fill="${dark ? '#242c39' : '#fafbfd'}" stroke="${dark ? '#536074' : '#72839b'}"/><path d="M12 50H952M150 50V692" stroke="${dark ? '#536074' : '#dce2eb'}"/><circle cx="28" cy="30" r="4" fill="#f07878"/><circle cx="42" cy="30" r="4" fill="#e4b861"/><circle cx="56" cy="30" r="4" fill="#79bf96"/><g font-family="system-ui" font-size="13" fill="${dark ? '#c2ccda' : '#4c5b70'}"><text x="180" y="34">Juniper Studio · Project notes</text><text x="28" y="90">Overview</text><text x="28" y="125">Projects</text><text x="28" y="160">Team</text><text x="180" y="95">Website refresh</text><text x="180" y="130">Review the latest design updates</text></g><g fill="${dark ? '#344254' : '#e4eaf3'}"><rect x="180" y="155" width="210" height="100" rx="8"/><rect x="410" y="155" width="210" height="100" rx="8"/><rect x="180" y="280" width="440" height="8" rx="4"/><rect x="180" y="305" width="350" height="8" rx="4"/></g></svg>`
    return `html.preview-${theme} body.isPrompt{background-image:url("data:image/svg+xml,${encodeURIComponent(svg)}");background-position:top left;background-attachment:fixed;min-height:100vh}`
  })
  .join('\n')
await writeFile(join(app, 'backdrop.css'), backdropCSS)
const server = createServer(async (req, res) => {
  const path = new URL(req.url || '/', 'http://localhost').pathname
  const file = path === '/' ? 'index.html' : path.slice(1)
  if (!['index.html', 'ui.js', 'ui.css', 'backdrop.css'].includes(file)) {
    res.writeHead(404).end()
    return
  }
  try {
    res.setHeader(
      'Content-Type',
      ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' } as Record<string, string>)[
        extname(file)
      ],
    )
    res.end(await readFile(join(app, file)))
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const address = server.address()
if (!address || typeof address === 'string') throw Error('Missing port')
const origin = `http://127.0.0.1:${address.port}`
// JSON-only partial fixtures intentionally avoid importing Electron or inventory implementations.
type Fixture = Record<string, any>
type Scenario = {
  name: string
  hash: string
  size: [number, number]
  view: Fixture
  ops?: Record<string, string>
  drive?: (p: Page) => Promise<void>
  notes?: string
}
const model = (provider: string, id: string, name: string, efforts = ['low', 'medium', 'high']) => ({
  provider,
  model: id,
  name,
  efforts,
  defaultEffort: efforts.includes('medium') ? 'medium' : '',
  tiers: provider === 'codex' ? [{ id: 'fast', name: 'Fast' }] : [],
  recommended: true,
})
const base: Fixture = {
  project: 'Juniper Studio',
  folder: '/synthetic/Juniper',
  screenshotFolder: '/synthetic/Pictures/Pointlet',
  background: true,
  hasProject: true,
  ready: true,
  connected: true,
  live: true,
  provider: 'Codex · gpt-5.2',
  model: 'gpt-5.2',
  plan: 'Pro',
  choice: { provider: 'codex', model: 'gpt-5.2', effort: 'medium', tier: '' },
  catalog: [
    model('codex', 'gpt-5.2', 'GPT-5.2'),
    model('codex', 'gpt-5.1-codex', 'GPT-5.1 Codex'),
    model('claude', 'claude-sonnet-4-5', 'Claude Sonnet 4.5', []),
  ],
  availability: Object.fromEntries(
    [
      'codex',
      'claude',
      'gemini',
      'grok',
      'antigravity',
      'opencode',
      'kiro',
      'pi',
      'muse',
      'fx',
      'copilot',
      'acp',
    ].map((x) => [x, x === 'codex' || x === 'claude' ? 'Ready' : 'Not installed']),
  ),
  activity: { running: 0, kept: false, items: [], serial: 1 },
  activityMode: 'compact',
  permissions: { screen: true, accessibility: true },
  route: { serial: 1, page: 'Home' },
  session: 'synthetic-session',
  draftId: 'synthetic-selection',
  shortcut: 'Control+Shift+Space',
  issue: '',
  busy: false,
  draft: false,
  bar: false,
  bottom: false,
  picker: false,
  preview: 'http://localhost:4173',
  primaryUrl: 'https://juniper.example',
  workspace: '/synthetic/drafts/juniper',
  base: 'abc123def456',
  framework: 'vite',
  github: 'juniper-demo',
  projects: [
    {
      key: 'juniper.example',
      localPath: '/synthetic/Juniper',
      appRoot: '.',
      repo: 'juniper-demo/studio',
    },
  ],
  history: [],
}
const diff =
  '--- a/src/Hero.css\n+++ b/src/Hero.css\n@@ -1 +1 @@\n-.hero { gap: 8px; }\n+.hero { gap: 24px; }'
const run = (state = 'ready-to-review') => ({
  state,
  req: {
    changeRequestId: 'synthetic-request',
    instruction: 'Give the hero more breathing room',
    scope: { mode: 'workspace' },
  },
  diff,
  agentMessage: 'Updated the hero spacing. The layout now has a clearer hierarchy.',
  owned: true,
  agentPaths: ['src/Hero.css'],
  sentPrompt: 'Adjust only the selected hero spacing.',
  validation: {
    checks: [
      { name: 'Layout', kind: 'visual', status: 'passed', summary: 'Gap increased from 8 to 24 px' },
    ],
  },
})
const item = (id: number, state = 'running') => ({
  id: String(id),
  provider: 'codex',
  running: state === 'running',
  preview: state === 'preview',
  previous: id === 2,
  deployable: true,
  destination: 'juniper-demo/studio',
  text: ['Increase hero spacing', 'Refine card typography', 'Improve button contrast'][id % 3],
  site: 'https://juniper.example',
  status: state === 'running' ? 'Updating selected section…' : 'Ready to review',
  error: state === 'failed' ? 'PROVIDER_APPROVAL_REQUIRED' : '',
  url: 'http://localhost:4173',
})
const scenarios: Scenario[] = []
const add = (
  name: string,
  hash: string,
  size: [number, number],
  view: Fixture = {},
  drive?: Scenario['drive'],
  ops?: Scenario['ops'],
  notes?: string,
) => scenarios.push({ name, hash, size, view, drive, ops, notes })
const fill = async (p: Page) => {
  await p
    .getByRole('textbox', { name: 'Change request', exact: true })
    .fill('Give the hero more breathing room')
}
const picker = async (p: Page) => {
  await p.getByRole('button', { name: /Choose model and effort/ }).click()
}
const prompt = { draft: true, bar: true }
add('prompt-empty', 'prompt', [436, 56], prompt)
add('prompt-typed-project', 'prompt', [436, 56], prompt, fill)
add('prompt-no-project', 'prompt', [436, 56], { ...prompt, folder: '' }, fill)
add('prompt-picker', 'prompt', [436, 428], prompt, picker)
add('prompt-effort-tier', 'prompt', [436, 428], prompt, async (p) => {
  await picker(p)
  await p.getByRole('button', { name: 'Effort', exact: true }).click()
})
for (const query of ['GPT', 'no-such-model'])
  add(
    'prompt-search-' + (query === 'GPT' ? 'results' : 'empty'),
    'prompt',
    [436, 428],
    prompt,
    async (p) => {
      await picker(p)
      await p.getByLabel('Search models', { exact: true }).fill(query)
    },
  )
add(
  'prompt-provider-managed',
  'prompt',
  [436, 428],
  { ...prompt, choice: { provider: 'claude', model: 'claude-sonnet-4-5', effort: '', tier: '' } },
  async (p) => {
    await picker(p)
    await p.getByRole('button', { name: 'Effort', exact: true }).click()
  },
)
add('prompt-picker-refresh', 'prompt', [436, 428], prompt, async (p) => {
  await picker(p)
  await p.getByRole('button', { name: 'Refresh', exact: true }).click()
})
add('prompt-submit-busy', 'prompt', [504, 60], prompt, async (p) => {
  await fill(p)
  await p.getByLabel('Change request', { exact: true }).press('Enter')
  await p.locator('.working').waitFor()
})
add('prompt-unavailable', 'prompt', [436, 104], { ...prompt, ready: false }, fill)
add(
  'prompt-invalid-selection',
  'prompt',
  [436, 104],
  {
    ...prompt,
    live: false,
    resolution: { confidence: 'ambiguous', candidates: [], reasons: ['Select a complete section.'] },
  },
  async (p) => {
    await fill(p)
    await p.getByLabel('Change request', { exact: true }).press('Enter')
  },
)
add('prompt-empty-submit', 'prompt', [436, 56], prompt, async (p) => {
  await p.getByLabel('Change request', { exact: true }).press('Enter')
})
const rendererSource = await readFile(join(root, 'apps/desktop/src/renderer/index.tsx'), 'utf8')
const errorCodes = [
  ...rendererSource
    .slice(rendererSource.indexOf('const errors:'), rendererSource.indexOf('function App'))
    .matchAll(/^  ([A-Z_]+):/gm),
].map((x) => x[1])
for (const issue of errorCodes)
  add(
    'prompt-error-' + issue.toLowerCase().replaceAll('_', '-'),
    'prompt',
    [436, 104],
    { ...prompt, issue },
    fill,
  )
for (const state of [
  'preparing',
  'running',
  'reconciling',
  'validating',
  'cancelling',
  'cancelled',
  'undoing',
  'undone',
  'accepted',
  'failed',
  'recovery-required',
  'ready-to-review',
])
  add('progress-' + state, 'prompt', [504, 60], {
    bottom: true,
    run: run(state),
    busy: ['preparing', 'running', 'reconciling', 'validating', 'cancelling', 'undoing'].includes(state),
    canRetry: true,
    deployable: true,
    hasPreview: true,
  })
for (const [name, patch] of Object.entries({
  standard: {},
  previous: { previous: true },
  saving: { takingShot: true },
  deploying: { changing: 'deploy' },
  unlinked: { deployable: false },
}))
  add('review-' + name, 'prompt', [398, 54], {
    bottom: true,
    review: true,
    run: run(),
    deployable: true,
    ...patch,
  })
add('progress-link-suggestion', 'prompt', [504, 108], {
  bottom: true,
  canLink: true,
  suggestion: 'Juniper',
  issue: 'PROJECT_SUGGESTION',
})
add('progress-link-github', 'prompt', [504, 108], { bottom: true, canLink: true }, async (p) => {
  await p.getByRole('button', { name: 'GitHub…', exact: true }).click()
  await p.getByLabel('GitHub repository').fill('github.com/juniper-demo/studio')
})
add('progress-search', 'prompt', [504, 60], { bottom: true, search: 'Finding a matching project…' })
add('progress-preview-only', 'prompt', [504, 60], {
  bottom: true,
  busy: true,
  visual: true,
  run: run('running'),
})
add(
  'activity-idle',
  'activity',
  [62, 60],
  {},
  undefined,
  undefined,
  'Activity returns null when there are no items; native window normally hides.',
)
for (const count of [1, 3])
  add('activity-pending-' + count, 'activity', [62, 60], {
    activity: {
      running: count,
      kept: false,
      serial: 1,
      items: Array.from({ length: count }, (_, i) => item(i)),
    },
  })
add('activity-preview', 'activity', [62, 60], {
  activity: { running: 0, kept: true, serial: 1, items: [item(1, 'preview')] },
})
add('activity-error', 'activity', [62, 60], {
  activity: { running: 0, kept: false, serial: 1, items: [item(1, 'failed')] },
})
add(
  'activity-hover',
  'activity',
  [368, 60],
  { activity: { running: 1, kept: false, serial: 1, items: [item(0)] } },
  async (p) => {
    await p.locator('.orb').hover()
    await p.locator('.activityBar').waitFor()
  },
)
add(
  'activity-changes',
  'activity',
  [448, 426],
  {
    activity: {
      running: 1,
      kept: true,
      serial: 1,
      items: [item(0), item(1, 'preview'), item(2, 'preview'), item(3, 'failed')],
    },
  },
  async (p) => {
    await p.locator('.orb').click()
    await p.getByRole('dialog', { name: 'Changes', exact: true }).waitFor()
  },
)
add('activity-updating', 'activity', [448, 160], {
  activityMode: 'list',
  activity: { running: 0, kept: true, serial: 1, items: [{ ...item(1, 'preview'), changing: true }] },
})
add('activity-likely-project', 'activity', [504, 108], {
  canLink: true,
  suggestion: 'Juniper',
  suggestionId: 'synthetic-suggestion',
})
const shell = (
  name: string,
  page: string,
  patch: Fixture = {},
  drive?: Scenario['drive'],
  ops?: Scenario['ops'],
) =>
  add(
    name,
    'conversation',
    [980, 720],
    {
      route: { serial: 1, page: ['Home', 'Projects', 'Conversation'].includes(page) ? page : 'Home' },
      ...patch,
    },
    async (p) => {
      if (page === 'Profile') await p.getByRole('button', { name: 'Profile', exact: true }).click()
      else if (!['Home', 'Projects', 'Conversation'].includes(page))
        await p.locator(`[data-page="${page}"]`).click()
      if (drive) await drive(p)
    },
    ops,
  )
for (const page of [
  'Home',
  'Projects',
  'Skills',
  'Plugins',
  'Upgrade',
  'Settings',
  'Profile',
  'Conversation',
])
  shell('settings-' + page.toLowerCase(), page)
for (const mode of ['results', 'likely', 'empty', 'loading', 'error', 'connect-error'])
  shell(
    'projects-' + mode,
    'Projects',
    {},
    async (p) => {
      await p.getByLabel('Website address').fill('https://juniper.example')
      await p.getByRole('button', { name: 'Find project', exact: true }).click()
      if (mode === 'connect-error') {
        await p.getByRole('button', { name: 'Use folder', exact: true }).click()
      } else if (mode !== 'loading') {
        await p.getByRole('button', { name: 'Find project', exact: true }).waitFor()
      }
    },
    { lookup: mode, connect: mode === 'connect-error' ? 'error' : 'ok' },
  )
shell('projects-no-project', 'Projects', { hasProject: false, projects: [], github: '' })
for (const page of ['Skills', 'Plugins'])
  for (const mode of ['empty', 'loading', 'error', 'search-empty'])
    shell(
      page.toLowerCase() + '-' + mode,
      page,
      {},
      mode === 'search-empty'
        ? async (p) => {
            await p.getByLabel('Search ' + page.toLowerCase(), { exact: true }).fill('no-such-extension')
          }
        : undefined,
      { inventory: mode },
    )
for (const mode of ['saved', 'error', 'loading'])
  shell(
    'profile-' + mode,
    'Profile',
    {},
    async (p) => {
      await p.getByLabel('Display name').fill('Morgan Chen')
      await p.getByRole('button', { name: 'Save profile', exact: true }).click()
    },
    { save: mode },
  )
for (const task of ['Typography', 'Responsive design', 'Color and contrast'])
  shell('skills-' + task.toLowerCase().replaceAll(' ', '-'), 'Skills', {}, async (p) => {
    await p.getByRole('button', { name: new RegExp(task) }).click()
    await p.getByLabel('Your instructions').fill('Keep text readable at narrow widths.')
    await p.getByLabel('Your instructions').scrollIntoViewIfNeeded()
  })
for (const mode of ['error', 'loading'])
  shell('home-tools-' + mode, 'Home', {}, undefined, { tools: mode })
shell('settings-read-error', 'Home', {}, undefined, { read: 'error' })
shell('settings-read-loading', 'Profile', {}, undefined, { read: 'loading' })
shell(
  'home-folder-error',
  'Home',
  {},
  async (p) => {
    await p.locator('[data-action="screenshot-folder"]').click()
  },
  { 'screenshot-folder': 'error' },
)
shell(
  'projects-unlink-error',
  'Projects',
  {},
  async (p) => {
    await p.getByRole('button', { name: 'Unlink', exact: true }).click()
  },
  { unlink: 'error' },
)
for (const issue of ['EXPORTED', 'SHORTCUT_CONFLICT', 'PREVIEW_NOT_CONNECTED'])
  shell('settings-banner-' + issue.toLowerCase().replaceAll('_', '-'), 'Settings', { issue })
for (const [name, patch] of Object.entries({
  paused: { paused: true },
  conflict: { conflict: true },
  offline: { connected: false, background: false },
  unavailable: { ready: false },
  busy: { busy: true },
  permissions: { permissions: { screen: false, accessibility: false } },
}))
  shell('settings-status-' + name, 'Settings', patch)
shell(
  'conversation-diff',
  'Conversation',
  {
    run: run(),
    history: [
      {
        id: 'history-1',
        state: 'ready-to-review',
        instruction: 'Increase hero spacing',
        model: 'gpt-5.2',
        provider: 'codex',
        effort: 'medium',
        response: 'Spacing updated.',
        diff,
        checkpoint: 'synthetic-checkpoint',
        checks: run().validation,
      },
    ],
  },
  async (p) => {
    await p.getByText('Source diff and checkpoint', { exact: true }).click()
    const copied = await p.locator('.history pre').innerText()
    if (copied.replace(/\n$/, '') !== diff.replace(/\n$/, ''))
      throw new Error('Diff copy differs: ' + JSON.stringify(copied))
    console.log('PASS: conversation-diff innerText matches fixture')
    await p.locator('.history').scrollIntoViewIfNeeded()
  },
)
add(
  'panel-selection',
  'prompt',
  [394, 352],
  {
    draft: true,
    live: false,
    resolution: { confidence: 'verified', candidates: [] },
    context: {
      selection: { kind: 'element', label: 'Hero heading' },
      dom: [{ accessibleName: 'Hero heading' }],
    },
    previewImage:
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="104"><rect width="160" height="104" fill="#dfe8fc"/><text x="10" y="55" font-size="18">Juniper Studio</text></svg>',
      ),
  },
  fill,
)
add('panel-review', 'prompt', [394, 352], { run: run(), live: false, deployable: true })
// Additional interaction states distinguish selected choices and inline form feedback.
add('prompt-tier-selected', 'prompt', [436, 428], prompt, async (p) => {
  await picker(p)
  await p.getByRole('button', { name: 'Effort', exact: true }).click()
  await p.getByRole('button', { name: 'High', exact: true }).click()
  await picker(p)
  await p.getByRole('button', { name: 'Effort', exact: true }).click()
  await p.getByRole('button', { name: /Fast/ }).click()
  await picker(p)
  await p.getByRole('button', { name: 'Effort', exact: true }).click()
})
add(
  'prompt-provider-unavailable',
  'prompt',
  [436, 428],
  {
    ...prompt,
    availability: { ...base.availability, claude: 'Sign in required' },
    catalog: [base.catalog[0]],
  },
  async (p) => {
    await picker(p)
    await p.getByRole('button', { name: 'Claude Code', exact: true }).click()
  },
)
for (const mode of ['saved', 'error', 'loading'])
  shell(
    'skills-save-' + mode,
    'Skills',
    {},
    async (p) => {
      await p.getByLabel('Your instructions').fill('Keep generous spacing and visible focus states.')
      await p.getByRole('button', { name: 'Save', exact: true }).click()
    },
    { save: mode },
  )
shell(
  'home-refresh-loading',
  'Home',
  {},
  async (p) => {
    await p.getByRole('button', { name: 'Refresh AI tools', exact: true }).click()
  },
  { refresh: 'loading' },
)
shell(
  'home-refresh-error',
  'Home',
  {},
  async (p) => {
    await p.getByRole('button', { name: 'Refresh AI tools', exact: true }).click()
  },
  { refresh: 'error' },
)
shell('home-empty', 'Home', {
  hasProject: false,
  ready: false,
  availability: Object.fromEntries(Object.keys(base.availability).map((k) => [k, 'Not installed'])),
})
shell('profile-empty', 'Profile', {}, undefined, { read: 'empty' })
shell('projects-selection-banner', 'Projects', { draft: true })
shell('projects-switching', 'Projects', { switching: true })
shell('conversation-permission', 'Conversation', {
  run: { ...run('failed'), issue: 'PROVIDER_APPROVAL_REQUIRED' },
})
add('panel-inspection', 'prompt', [394, 352], {
  draft: true,
  live: false,
  resolution: { confidence: 'ambiguous', candidates: [], reasons: ['Select a complete section.'] },
})
add(
  'panel-details',
  'prompt',
  [394, 352],
  {
    draft: true,
    live: false,
    resolution: { confidence: 'verified', candidates: [] },
    context: { selection: { kind: 'element', label: 'Hero' }, dom: [] },
  },
  async (p) => {
    await p.getByText('Details, verified', { exact: true }).click()
    await p.locator('details').scrollIntoViewIfNeeded()
  },
)
// Explicit bridge contract. Unsupported new operations fail instead of silently masking drift.
const passive = [
  'read',
  'select',
  'conversation',
  'open',
  'permissions',
  'keyboard',
  'screenshot',
  'preview',
  'folder',
  'github',
  'suggestion',
  'visual',
  'pick-folder',
  'model',
  'retry',
  'previous',
  'inspect',
  'cancel-search',
  'adjust',
]
let browser
const records: Fixture[] = []
try {
  browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  for (const s of scenarios)
    for (const theme of ['light', 'dark'] as const)
      for (const backdrop of s.hash === 'conversation' ? [undefined] : ['light', 'dark']) {
        const context = await browser.newContext({
          viewport: { width: s.size[0], height: s.size[1] },
          deviceScaleFactor: 2,
          colorScheme: theme,
          reducedMotion: 'reduce',
          serviceWorkers: 'block',
        })
        await context.route('**/*', (r) =>
          new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
        )
        const page = await context.newPage()
        page.setDefaultTimeout(5000)
        const errors: string[] = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text())
        })
        await page.addInitScript(
          ({ view, ops, passive, requestRun }) => {
            // tsx preserves function names with this helper in serialized callbacks.
            Object.defineProperty(window, '__name', {
              value(fn: unknown) {
                return fn
              },
              configurable: true,
            })
            let state = view
            const listeners: Array<() => void> = []
            const host = window as unknown as { pointlet: unknown; __preview: unknown }
            const calls: unknown[] = []
            host.__preview = {
              calls,
              push: (patch: Record<string, unknown>) => {
                state = { ...state, ...patch }
                listeners.forEach((cb) => cb())
              },
            }
            let prefs = {
              name: 'Morgan Chen',
              custom: { layout: 'Use generous spacing and a clear hierarchy.' },
            }
            const data = () => ({
              prefs,
              rules: {
                layout: 'Adjust spacing within the selected section.',
                typography: 'Preserve readable type.',
                responsive: 'Keep layouts usable on small screens.',
                visual: 'Maintain clear contrast.',
              },
            })
            host.pointlet = {
              listen: (cb: () => void) => listeners.push(cb),
              send: async (name: string, text?: string, key?: string) => {
                calls.push(['send', name, text, key])
                if (name === 'picker')
                  state = { ...state, picker: text !== 'close', checking: text === 'refresh' }
                else if (name === 'choose')
                  state = { ...state, choice: JSON.parse(text!), picker: false }
                else if (name === 'activity') state = { ...state, activityMode: text }
                else if (name === 'apply')
                  state = { ...state, draft: false, bottom: true, busy: true, run: requestRun }
                else if (name === 'toggle') state = { ...state, paused: !state.paused }
                else if (name === 'shortcut') state = { ...state, shortcut: text }
                else if (name === 'export') state = { ...state, issue: 'EXPORTED' }
                else if (
                  ['cancel', 'stop', 'keep', 'undo', 'deploy', 'discard', 'dismiss'].includes(name)
                )
                  state = { ...state, busy: false, issue: name === 'deploy' ? 'DEPLOY_SENT' : '' }
                else if (!passive.includes(name)) throw Error('Unmocked send: ' + name)
                return structuredClone(state)
              },
              settings: async (op: string, input?: any) => {
                calls.push(['settings', op, input])
                const mode = ops[op]
                if (mode === 'error') throw Error('Synthetic ' + op + ' failure')
                if (mode === 'loading') return new Promise(() => {})
                if (op === 'read')
                  return mode === 'empty' ? { ...data(), prefs: { name: '', custom: {} } } : data()
                if (op === 'save') {
                  prefs = input
                  return data()
                }
                if (op === 'tools' || op === 'refresh')
                  return [
                    { name: 'Codex', plan: 'Pro', icon: '' },
                    { name: 'Claude Code', plan: 'Pro', icon: '' },
                  ]
                if (op === 'inventory')
                  return {
                    skills:
                      mode === 'empty'
                        ? []
                        : [
                            {
                              name: 'Accessible layouts',
                              source: 'Synthetic local skill',
                              provider: 'Codex',
                              active: true,
                            },
                            {
                              name: 'Typography review',
                              source: 'Synthetic cache',
                              provider: 'Claude Code',
                              active: false,
                            },
                          ],
                    plugins:
                      mode === 'empty'
                        ? []
                        : [
                            {
                              name: 'Design references',
                              source: 'Synthetic plugin',
                              provider: 'Codex',
                              active: true,
                            },
                          ],
                  }
                if (op === 'lookup')
                  return {
                    github: mode === 'empty' ? 'unavailable' : 'ready',
                    matches:
                      mode === 'empty'
                        ? []
                        : [
                            {
                              key: 'juniper.example',
                              repo: 'juniper-demo/studio',
                              folder: '/synthetic/Juniper',
                              reason: mode === 'likely' ? 'Similar name' : 'Project domain',
                              download: false,
                            },
                            ...(mode === 'results'
                              ? [
                                  {
                                    key: 'juniper-remote.example',
                                    repo: 'juniper-demo/marketing',
                                    reason: 'GitHub repository',
                                    download: true,
                                  },
                                ]
                              : []),
                          ],
                  }
                if (op === 'connect' || op === 'unlink') return true
                if (op === 'screenshot-folder') return '/synthetic/Pictures/Pointlet'
                throw Error('Unmocked settings: ' + op)
              },
            }
          },
          {
            view: { ...structuredClone(base), ...s.view },
            ops: s.ops || {},
            passive,
            requestRun: run('running'),
          },
        )
        try {
          await page.goto(origin + '/#' + s.hash)
          if (s.name !== 'activity-idle') await page.locator('#app > *').first().waitFor()
          if (backdrop)
            await page.evaluate(
              ({ origin, backdrop }) => {
                document.documentElement.classList.add('preview-' + backdrop)
                const link = document.createElement('link')
                link.rel = 'stylesheet'
                link.href = origin + '/backdrop.css'
                document.head.append(link)
              },
              { origin, backdrop },
            )
          if (s.drive) await s.drive(page)
          // Exercise the real listen/read pathway in every scenario, without remounting local UI state.
          await page.evaluate(() => {
            ;(window as any).__preview.push({ session: 'synthetic-session-updated' })
          })
          await page.waitForTimeout(80)
          await page.evaluate(() => document.fonts.ready)
          if (
            s.hash === 'conversation' &&
            (s.name.includes('banner') ||
              ['error', 'saved'].some((mode) => Object.values(s.ops || {}).includes(mode)))
          ) {
            const notice = page.locator('.notice')
            if (await notice.count()) await notice.scrollIntoViewIfNeeded()
          }
          if (s.ops?.save === 'saved')
            await page.getByText('Saved on this Mac.', { exact: true }).waitFor()
          if (s.ops?.read === 'error')
            await page
              .getByText('Couldn’t load settings. Reopen Pointlet to retry.', { exact: true })
              .waitFor()
          if (s.ops?.inventory === 'loading')
            await page.getByText('Reading local installations…', { exact: true }).waitFor()
          if (s.ops?.inventory === 'error')
            await page.getByText('Couldn’t read local installations.', { exact: true }).waitFor()
          if (backdrop)
            await page.waitForFunction(() =>
              Array.from(document.styleSheets).some((s) => s.href?.endsWith('/backdrop.css')),
            )

          if (errors.length) throw Error(errors.join('\n'))
          const name = s.name + (backdrop ? '-backdrop-' + backdrop : '')
          const file = name + '-' + theme + '.png'
          // Warm the compositor after disabling animations so floating shadows are rasterized.
          await page.screenshot({ animations: 'disabled' })
          await page.screenshot({ path: join(out, file), animations: 'disabled' })
          records.push({
            scenario: name,
            file,
            viewport: page.viewportSize(),
            hash: '#' + s.hash,
            theme,
            backdrop,
            deviceScaleFactor: 2,
            notes: s.notes || 'Synthetic fixtures; reduced motion; no native window chrome.',
            calls: await page.evaluate(() => (window as any).__preview.calls),
          })
        } catch (e) {
          throw Error(`${s.name} (${theme}/${backdrop}): ${e}; page errors: ${errors.join('; ')}`)
        } finally {
          await context.close()
        }
        if (records.length % 40 === 0) console.log(`Saved ${records.length} screenshots`)
      }
  await writeFile(join(out, 'index.json'), JSON.stringify(records, null, 2) + '\n')
  const files = [
    'apps/desktop/src/renderer/ui.css',
    'apps/desktop/src/renderer/shell.css',
    'apps/desktop/src/renderer/icons.tsx',
    'packages/bridge/src/selection.ts',
    'packages/browser/src/renderReview.ts',
    'apps/desktop/native/PointletCapture.swift',
    'apps/desktop/src/main/screenshots.ts',
    'apps/desktop/src/main/promptWindow.ts',
    'apps/desktop/src/main/desktop.ts',
  ]
  files.push(
    ...(await readdir(join(root, 'apps/desktop/src/renderer/brands'))).map(
      (x) => 'apps/desktop/src/renderer/brands/' + x,
    ),
  )
  let audit =
    '# Pointlet design inventory\n\nGenerated from the current working tree. CSS entries include declarations and line numbers; repeated declarations are intentional. Brand SVG literals are included.\n\n'
  for (const file of files) {
    const lines = (await readFile(join(root, file), 'utf8')).split('\n')
    audit +=
      '## ' +
      file +
      '\n\n```text\n' +
      lines
        .map((line, i) => ({ line, i }))
        .filter(({ line }) =>
          /--[\w-]+\s*:|#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|color-mix\(|light-dark\(|\b(?:white|black|transparent|currentColor)\b|font|NSColor|\.systemBlue|\.clear/.test(
            line,
          ),
        )
        .map(
          ({ line, i }) =>
            `${i + 1}: ${line}` +
            (/font:\s*$/.test(line)
              ? '\n' +
                lines
                  .slice(i + 1, i + 3)
                  .map((v, j) => `${i + j + 2}: ${v}`)
                  .join('\n')
              : ''),
        )
        .join('\n') +
      '\n```\n\n'
  }
  await writeFile(join(out, 'design-inventory.md'), audit)
  await writeFile(
    join(out, 'scenarios.md'),
    '# Screenshot manifest\n\nEach transparent scenario has both desktop backdrop variants, independently of the renderer color scheme.\n\n' +
      scenarios
        .map(
          (s) =>
            `- **${s.name}**: ${s.size.join(' × ')}, #${s.hash}; ` +
            (s.hash === 'conversation'
              ? `${s.name}-{light,dark}.png`
              : `${s.name}-backdrop-{light,dark}-{light,dark}.png`) +
            (s.notes ? ' — ' + s.notes : ''),
        )
        .join('\n') +
      '\n',
  )
  console.log(`PASS: ${scenarios.length} scenarios, ${records.length} PNGs; ${out}`)
} finally {
  await browser?.close()
  await new Promise<void>((r) => server.close(() => r()))
}
