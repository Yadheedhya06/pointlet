import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executable, probe, type Availability } from '../../packages/agents/src/providerCheck'
test('a GUI launch finds the signed-in CLI outside PATH and ignores a relative shim', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pointlet-provider-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, '.local/bin')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(home, 'claude'), 'not executable')
  const cli = join(dir, 'claude')
  writeFileSync(cli, '#!/bin/sh\nexit 0', { mode: 0o700 })
  assert.equal(executable('claude', home, '.:' + home), cli)
})
test('CLI discovery keeps the other providers visible through slow login, absence and retry', async () => {
  const states: Availability[][] = [[], [], [], []]
  const gate = Promise.withResolvers<void>()
  let attempts = 0
  const one = probe(
    async (announce) => {
      announce('Loading models')
      await gate.promise
      return 'catalog'
    },
    (s) => states[0].push(s),
  )
  const two = probe(
    async (announce) => {
      announce('Sign in')
    },
    (s) => states[1].push(s),
  )
  const three = probe(
    async (announce) => {
      announce('Not installed')
    },
    (s) => states[2].push(s),
  )
  const four = probe(
    async () => {
      if (!attempts++) throw Error('Temporary failure')
      return true
    },
    (s) => states[3].push(s),
  )
  await Promise.all([two, three, four])
  assert.deepEqual(
    states.map((x) => x.at(-1)),
    ['Loading models', 'Sign in', 'Not installed', 'Ready'],
  )
  gate.resolve()
  assert.equal(await one, 'catalog')
  assert.equal(states[0].at(-1), 'Ready')
  assert.equal(attempts, 2)
})
