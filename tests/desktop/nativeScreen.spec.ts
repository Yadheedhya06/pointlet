// Opt-in Mac check. Generates S-drag only if the synthetic window is frontmost.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { decodeScreen } from '../../apps/desktop/src/main/screen'
import { git } from '../../packages/workspaces/src/workspaceService'
import { localAgent } from '../../packages/workspaces/src/projectLinks'
const root = mkdtempSync(join(realpathSync(tmpdir()), 'pointlet-app-'))
const helper = resolve('dist/PointletCapture')
const gesture = join(root, 'Gesture')
const contents = join(root, 'Fixture.app/Contents')
const bin = join(contents, 'MacOS/Fixture')
const bundle = 'test.pointlet.nativefixture'
const info =
  '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>' +
  bundle +
  '</string><key>CFBundleExecutable</key><string>Fixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>'
const signal = AbortSignal.timeout(28000)
try {
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  writeFileSync(join(contents, 'Info.plist'), info)
  writeFileSync(join(root, 'Info.plist'), info)
  git(root, 'init', '-q')
  execFileSync('swiftc', ['tests/desktop/NativeFixture.swift', '-o', bin])
  execFileSync('swiftc', ['tests/desktop/NativeGesture.swift', '-o', gesture])
  const bridge = spawn(helper, [], { signal })
  let fixture: ReturnType<typeof spawn> | undefined
  try {
    let passed = false
    for await (const line of createInterface({ input: bridge.stdout })) {
      const r = JSON.parse(line)
      if (r.type === 'status') {
        assert(
          r.accessibility && r.screen,
          'Enable macOS Accessibility and Screen Recording for the launching app.',
        )
        fixture = spawn(bin, [], { signal })
        const coordinates = await new Promise<string>((resolve) => {
          fixture?.stdout?.once('data', (raw) => resolve(String(raw)))
          fixture?.once('exit', () => resolve(''))
        })
        assert.match(coordinates, /^-?\d+( -?\d+){3}\s*$/)
        execFileSync(gesture, [String(fixture.pid), ...coordinates.trim().split(' ')])
        fixture.once('exit', (code) => {
          if (code) console.error('fixture exited', code)
          bridge.stdin.end()
        })
      }
      if (r.type === 'error') throw Error(r.code)
      if (r.type !== 'selection' || r.bundle !== bundle) continue
      const draft = decodeScreen(r)
      assert(!draft.capture.target.browser)
      assert.equal(draft.capture.screenRegion.width, 345)
      const ocr = JSON.parse(
        execFileSync(helper, ['--recognize'], { input: draft.bytes, encoding: 'utf8' }),
      )
      assert(ocr.tokens.some((word: string) => /pointlet|sample/i.test(word)))
      const result = await localAgent(draft.capture.target, '', root, signal, [root])
      assert.equal(result.match?.localPath, root)
      console.log('PASS native Mac selection, selected text, bundle mapping', r.widthPx, r.heightPx)
      passed = true
      break
    }
    assert(passed, 'The fixture lost focus or the S-drag was missed')
  } finally {
    bridge.stdin.end()
    fixture?.kill()
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
