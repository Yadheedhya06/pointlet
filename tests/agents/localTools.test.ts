import test from 'node:test'
import assert from 'node:assert/strict'
import { claudePlan, codexPlan } from '../../packages/agents/src/localTools'

test('discovery can expose only known plan names, never identity, raw output or a stale signed-out plan', () => {
  assert.equal(codexPlan('pro'), 'ChatGPT Pro')
  for (const value of ['unknown', '__proto__', 'toString', 'personal@example.org', undefined])
    assert.equal(codexPlan(value), '')
  assert.equal(
    claudePlan('{"loggedIn":true,"subscriptionType":"max","email":"example","accessToken":"private"}'),
    'Claude Max',
  )
  for (const x of [
    '',
    'null',
    '[]',
    '{"loggedIn":false,"subscriptionType":"max"}',
    '{"loggedIn":true,"subscriptionType":"unknown"}',
    '{"loggedIn":"yes","subscriptionType":"max"}',
    '{"loggedIn":true,"subscriptionType":"constructor"}',
  ])
    assert.equal(claudePlan(x), '')
})
