import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultChoice, resolveChoice, type ModelOption } from '../../packages/agents/src/catalog'
import { inventory } from '../../packages/agents/src/inventory'
import { mkdtempSync, mkdirSync, symlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('efforts and tiers are scoped to one provider and model. Newly chosen models prefer High when offered', () => {
  const m: ModelOption = {
    name: 'AI',
    model: 'a',
    provider: 'codex',
    defaultEffort: 'medium',
    efforts: ['medium', 'high'],
    tiers: [{ id: 'priority', name: 'Fast' }],
  }
  const other: ModelOption = { ...m, provider: 'claude', efforts: [], tiers: [] }
  const c = defaultChoice(m),
    list = [m, other]
  assert.equal(c.effort, 'high')
  assert.equal(defaultChoice(other).effort, '')
  assert.equal(defaultChoice({ ...m, efforts: ['medium'] }).effort, 'medium')
  assert.equal(resolveChoice(list, { ...c, tier: 'priority' }).tier, 'priority')
  for (const patch of [
    { tier: 'fake' },
    { effort: 'max' },
    { model: 'fake' },
    { provider: 'claude' },
    { provider: 'gemini' },
    { auth: 'token' },
  ])
    assert.throws(() => resolveChoice(list, { ...c, ...patch }))
})
test('skill and plugin discovery handles shared names, symlinks and inactive versions without executing code or exposing instructions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pl-skills-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const sub of [
    '.codex/skills/sample',
    '.claude/skills/sample',
    '.codex/plugins/cache/store/addon/2/skills/a',
    '.codex/plugins/cache/store/addon/1/skills/b',
    '.gemini/extensions/ex/skills/c',
  ]) {
    const path = join(dir, sub)
    mkdirSync(path, { recursive: true })
    writeFileSync(
      join(path, 'SKILL.md'),
      '---\nname: ' + sub.split('/').at(-1) + '\ndescription: Audit UI layouts.\n---\nPRIVATE_INSTRUCTION',
    )
  }
  symlinkSync(join(dir, '.codex/skills'), join(dir, '.codex/skills/loop'))
  const result = await inventory(dir)
  assert.equal(result.skills.length, 4)
  assert(!result.skills.some((x) => x.name === 'b'))
  assert.equal(result.plugins.length, 2)
  assert(!JSON.stringify(result).includes('PRIVATE_INSTRUCTION'))
})

import { geminiCatalog, permitGemini } from '../../packages/agents/src/geminiAdapter'
import { realpathSync } from 'node:fs'
test('Gemini honors reported models and only advertises reasoning levels for the active model', () => {
  const rows = geminiCatalog({
    sessionId: 's',
    models: {
      currentModelId: 'current',
      availableModels: [
        { modelId: 'current', name: 'A' },
        { modelId: 'other', name: 'B' },
      ],
    },
    configOptions: [
      {
        id: 'effort',
        category: 'thought_level',
        type: 'select',
        name: 'Thinking',
        currentValue: 'low',
        options: [
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' },
        ],
      },
    ],
  })
  assert.deepEqual(
    rows.map((m) => m.efforts),
    [['low', 'high'], []],
  )
  assert.equal(defaultChoice(rows[0]).provider, 'gemini')
  assert.deepEqual(geminiCatalog({ sessionId: 's' }), [])
})
test('Gemini rejects terminal actions, non-edit permissions, symlink escapes and mixed edit lists', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pl-approval-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  symlinkSync(tmpdir(), join(root, 'escape'))
  const permit = (paths: string[], kind: 'edit' | 'execute' = 'edit') =>
    permitGemini(root, {
      sessionId: 'test',
      options: [{ name: 'Once', kind: 'allow_once', optionId: 'ok' }],
      toolCall: { toolCallId: 'id', kind, locations: paths.map((path) => ({ path })) },
    }).outcome.outcome
  assert.equal(permit(['file.ts']), 'selected')
  assert.equal(permit(['file.ts'], 'execute'), 'cancelled')
  for (const paths of [[], ['file.ts', '../outside'], ['escape/name'], ['/etc/hosts']])
    assert.equal(permit(paths), 'cancelled')
})

import { claudeCatalog } from '../../packages/agents/src/claudeAdapter'
import { listModels } from '../../packages/agents/src/codexAdapter'
import { Labels } from '../../packages/agents/src/modelLabels'
import bundled from '../../packages/agents/src/model-labels.json'
test('Claude collapses alias duplicates, preserves version pins across launches and adopts future releases without a label update', () => {
  const rows = claudeCatalog([
    { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-opus-5-5' },
    {
      value: 'opus',
      displayName: 'Opus',
      resolvedModel: 'claude-opus-5-5',
      supportedEffortLevels: ['low', 'high', 'max'],
      supportsFastMode: true,
    },
    { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku', supportsEffort: false },
    {
      value: 'sonnet',
      displayName: 'Sonnet',
      resolvedModel: 'claude-sonnet-20-12',
      supportedEffortLevels: ['medium'],
    },
  ])
  assert.equal(rows.length, 3)
  assert.equal(rows[0].name, 'Claude Opus 5.5')
  assert(rows[0].recommended)
  assert.equal(rows.find((m) => m.model.includes('haiku'))?.name, 'Claude Haiku 4.5')
  assert.equal(rows[1].name, 'Claude Sonnet 20.12')
  for (const model of ['default', 'opus', 'claude-opus-5-5']) {
    assert.equal(
      resolveChoice(rows, { ...defaultChoice(rows[0]), model, tier: 'fast' }).model,
      'claude-opus-5-5',
    )
  }
  assert.throws(() => resolveChoice(rows, { ...defaultChoice(rows[1]), effort: 'high' }))
  assert.throws(() => resolveChoice(rows, { ...defaultChoice(rows[2]), effort: 'high' }))
})
test('Codex discovers more than the first page and fails closed on cursor loops', async () => {
  const item = { model: 'id', inputModalities: ['image', 'text'], isDefault: true }
  const l = await listModels(async (cursor) =>
    cursor
      ? { data: [{ ...item, model: 'new' }], nextCursor: null }
      : { data: [item], nextCursor: 'next' },
  )
  assert.deepEqual(
    l.data.map((x) => x.model),
    ['id', 'new'],
  )
  await assert.rejects(
    listModels(async () => ({ data: [], nextCursor: 'loop' })),
    /INVALID_CATALOG/,
  )
})
test('metadata refresh coalesces, works offline, and rejects stale or malformed updates', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'labels-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const labels = new Labels()
  const next = structuredClone(bundled)
  next.updatedAt = new Date(Date.parse(bundled.updatedAt) + 1000).toISOString()
  next.providers.claudeAgent.models[0].name = 'New model label'
  let count = 0
  const get = async () => {
    count++
    return new Response(JSON.stringify(next))
  }
  await Promise.all(Array.from({ length: 25 }, () => labels.refresh(dir, get)))
  assert.equal(count, 1)
  const again = new Labels()
  again.load(dir)
  assert.equal(again.label('claude', next.providers.claudeAgent.models[0].slug)?.name, 'New model label')
  assert(!again.accept(bundled))
  assert(!again.accept({ ...next, version: 2 }))
  assert(!again.accept({ ...next, updatedAt: '2222-02-02T00:00:00Z' }))
  await again.refresh(dir, async () => {
    throw Error('offline')
  })
  assert.equal(again.label('claude', next.providers.claudeAgent.models[0].slug)?.name, 'New model label')
})
