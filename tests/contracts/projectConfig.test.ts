import test from 'node:test'
import assert from 'node:assert/strict'
import example from '../../examples/pointlet.project.example.json'
import { parseProjectConfig } from '../../packages/contracts/src/schemas'
test('acceptsExampleProjectConfig', () => assert.deepEqual(parseProjectConfig(example), example))
for (const [name, value] of Object.entries({
  rejectsUnknownSchemaVersion: { schemaVersion: 2 },
  rejectsSecretValuesField: { frontend: { ...example.frontend, secrets: { key: 'no' } } },
  rejectsCommandStringInsteadOfArgv: { frontend: { ...example.frontend, start: 'npm start' } },
  rejectsForeignRoute: { frontend: { ...example.frontend, route: '//external.test' } },
  rejectsTraversal: { frontend: { ...example.frontend, appRoot: '../other' } },
}))
  test(name, () => assert.throws(() => parseProjectConfig({ ...example, ...value })))
