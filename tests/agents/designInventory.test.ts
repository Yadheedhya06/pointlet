import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { inventory } from '../../packages/agents/src/inventory'

function installation(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'pointlet-design-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const put = (path: string, text: string) => {
    const dest = join(home, path)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, text)
  }
  const skill = (path: string, name: string, fields = '') =>
    put(
      path + '/' + name + '/SKILL.md',
      '---\nname: ' + name + '\n' + fields + '\n---\nPRIVATE_INSTRUCTION\nBuild a UI for UX research.',
    )
  return { home, put, skill }
}

test('arbitrary names qualify by UI or UX purpose across providers, projects and writing systems', async (t) => {
  const { home, skill, put } = installation(t)
  skill(
    '.claude/skills',
    'compass',
    'description: >-\n  Synthesize interviews and map\n  user journeys across checkout.',
  )
  skill('.agents/skills', 'lantern', 'metadata:\n  tags:\n    - a11y\n    - audits')
  skill(
    '.copilot/skills',
    'quiet',
    'description: Interview users to find friction in the onboarding flow.',
  )
  skill('.gemini/skills', 'ripple', 'description: Build responsive layouts and reusable components.')
  skill(
    'repo/.config/opencode/skills',
    'scribe',
    'description: Improve button labels, empty states and error messages.',
  )
  skill(
    'repo/.codex/skills',
    'kit',
    'description: "Crea prototipos y mejora la experiencia de usuario."',
  )
  skill('.pi/agent/skills', '导航', 'description: 分析用户体验和交互设计。')
  skill('.kiro/skills', 'my-ui')
  skill('.fx/skills', 'observe', 'metadata:\n  tags: [heatmaps, session-replay]')
  skill('.agents/skills', 'color-lab', 'keywords: [spacing, color-palette, type-scale]')
  skill('.grok/skills', 'UXResearchKit')
  skill('.muse/skills', 'harmony')
  put(
    '.muse/skills/harmony/agents/openai.yaml',
    'interface:\n  short_description: Audit focus order and keyboard navigation',
  )
  const result = await inventory(home, join(home, 'repo'))
  assert.deepEqual(
    result.skills.map((x) => x.name).sort(),
    [
      'compass',
      'lantern',
      'quiet',
      'ripple',
      'scribe',
      'kit',
      '导航',
      'my-ui',
      'observe',
      'color-lab',
      'UXResearchKit',
      'harmony',
    ].sort(),
  )
  assert.equal(result.skills.filter((x) => x.source === 'Project').length, 2)
  assert(!JSON.stringify(result).includes('PRIVATE_INSTRUCTION'))
  assert(!JSON.stringify(result).includes('checkout'))
})

test('separates design work from incidental references, ambiguous terms and instructions', async (t) => {
  const { home, skill, put } = installation(t)
  const examples = {
    'build-guide': 'Design distributed systems and review architecture diagrams.',
    flux: 'Back up images and styles for presentations.',
    pipeline: 'Deploy any service, including frontend apps. Monitor builds via a web UI.',
    reaction: 'React to alerts. Open the app and click buttons using accessibility APIs.',
    sync: 'Sync tickets between your design team and a spreadsheet.',
    librarian: 'Search a database of scientific research papers.',
    assistant: 'General assistant. Do not use for UI design or UX research.',
    designer: 'Design emails, brochures and social media posts.',
    swift: 'Compile mobile apps and publish release candidates.',
    scribe: 'Format the report with typography and spacing guidelines.',
    'frontend-deploy': 'Publish a build to the cloud.',
    'ui-automation': 'Click buttons to send emails.',
    untagged: '',
  }
  for (const [name, description] of Object.entries(examples))
    skill('.agents/skills', name, 'description: ' + JSON.stringify(description))
  put('.codex/skills/hidden/SKILL.md', '# Helpful\nname: UI-designer\ndescription: wireframe user flows')
  put('.claude/skills/broken/SKILL.md', '---\ndescription: [bad\n---\nUX design')
  put('.gemini/extensions/util/gemini-extension.json', '{"description":{},"tags":[42],"prompt":"UX"}')
  assert.deepEqual(await inventory(home), { skills: [], plugins: [] })
})

test('mixed bundles expose only matching children and their parent, keeping source and cache status', async (t) => {
  const { home, skill, put } = installation(t)
  const cache = '.codex/plugins/cache/tools/'
  const bundle = cache + 'addon/2'
  put(bundle + '/.codex-plugin/plugin.json', JSON.stringify({ interface: { displayName: 'Studio' } }))
  skill(bundle + '/skills', 'palette', 'description: Check WCAG color contrast in app screens.')
  skill(bundle + '/skills', 'calendar', 'description: Arrange meetings and create invoices.')
  skill(cache + 'addon/1/skills', 'obsolete-ui')
  put(
    cache + 'more/1/.codex-plugin/plugin.json',
    JSON.stringify({
      interface: {
        displayName: 'Unfamiliar',
        shortDescription: 'Run card sorting and tree testing studies.',
      },
    }),
  )
  put(
    cache + 'brand/1/.codex-plugin/plugin.json',
    JSON.stringify({ name: 'Brand', keywords: ['ux', 'research'] }),
  )
  skill(cache + 'brand/1/skills', 'invoices', 'description: Export a spreadsheet.')
  put(
    cache + 'stuff/1/.codex-plugin/plugin.json',
    JSON.stringify({
      interface: { displayName: 'Assets' },
      category: 'Design',
      description: 'Design slide decks and posters.',
    }),
  )
  put(
    '.codex/config.toml',
    '[plugins."more@tools"]\nenabled = true\n[plugins."wireframing@tools"]\nenabled = false\n[plugins."backup@tools"]\nenabled = true',
  )
  put(
    '.claude/plugins/installed_plugins.json',
    JSON.stringify({
      plugins: { 'bundle@store': [{ installPath: join(home, 'bundle') }], 'other@store': [] },
    }),
  )
  put('bundle/.claude-plugin/plugin.json', JSON.stringify({ keywords: ['user-interviews'] }))
  put(
    '.gemini/extensions/observer/gemini-extension.json',
    JSON.stringify({ description: 'Uncover usability problems in checkout forms.' }),
  )
  const result = await inventory(home)
  assert.deepEqual(result.skills, [
    { name: 'palette', provider: 'Codex', source: 'Studio', active: false },
  ])
  assert.deepEqual(
    result.plugins.map((x) => x.name).sort(),
    ['Brand', 'Studio', 'Unfamiliar', 'bundle', 'observer', 'wireframing'].sort(),
  )
  assert.deepEqual(
    result.plugins
      .filter((x) => x.active)
      .map((x) => x.name)
      .sort(),
    ['Unfamiliar', 'bundle', 'observer'],
  )
})

test('distinguishes the user-facing task from tooling and other meanings of design terms', async (t) => {
  const { home, skill } = installation(t)
  const accepted = [
    'Generate production-ready frontends from screenshots.',
    'Author accessible React components.',
    'Test the keyboard focus order in signup forms.',
    'Analyze where customers abandon the sign-up flow.',
    'Write labels, tooltips and validation messages for forms.',
    'Polish page layouts, spacing and typography.',
    'Map user journeys with personas and service blueprints.',
    'Generate interactive wireframes and design tokens.',
    'Translate motion specs into animations for mobile interfaces.',
    'Find friction from session replays and click maps.',
    'Compare session recordings and heatmaps to find drop-offs.',
    'Create a palette with consistent type scales and spacing.',
    'Conduct a cognitive walkthrough of a signup process.',
    'Run contextual inquiries and diary studies.',
    'Critique the visual hierarchy of a shopping app.',
    'Design navigation and information architecture.',
    'Audit touch targets and contrast ratios.',
    'Generate a web UI.',
    'Build reusable design components.',
    'Design for screen readers and reduced motion.',
    'Improve the UX of the login dialog.',
    'Turn rough sketches into an interactive mockup.',
    'Détecter les problèmes d’expérience utilisateur.',
  ]
  const rejected = [
    'Review screen recordings and estimate video quality.',
    'Design database interfaces and tables.',
    'Design APIs and command-line interfaces.',
    'Build and test API integrations for a website.',
    'Design cloud infrastructure for frontend services.',
    'Create spreadsheets with the analytics dashboard template.',
    'Screen candidates and review resumes.',
    'Plot geographic heatmaps for a travel report.',
    'Build color palettes from digital photographs.',
    'Open a web UI to review the latest logs.',
    'Use the browser to automate clicks and fill out forms.',
    'Design circuits and prototype hardware.',
    'Build reports based on a spreadsheet or PDF.',
    'Format Google Slides using the design system from a deck.',
    'Use the accessibility API to control apps.',
    'Create branded assets from a website or brochure.',
    'Generate images for websites, logos and merchandise.',
    'Create a social media campaign based on a landing page.',
    'Build a database of user accounts and sessions.',
    'Feedback on marketing emails, ad copy and campaigns.',
    'Create an invisible background service with no UI.',
    'Create alerts for issues reported by the UX team.',
    'Match accessible file permissions for deployment.',
  ]
  for (const [index, description] of [...accepted, ...rejected].entries())
    skill('.agents/skills', 'sample-' + index, 'description: ' + JSON.stringify(description))
  const items = await inventory(home)
  const found = new Set(items.skills.map((x) => x.name))
  assert.deepEqual(
    [...accepted, ...rejected].filter((_, i) => found.has('sample-' + i) !== i < accepted.length),
    [],
  )
})
