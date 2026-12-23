import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, statSync } from 'node:fs'
const src = 'apps/desktop/src/'
const bundle = (entry, out, platform = 'node') =>
  build({
    entryPoints: [entry],
    outfile: 'dist/' + out,
    platform,
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
    bundle: true,
    packages: platform === 'node' ? 'external' : 'bundle',
    target: 'es2023',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
await bundle('packages/workspaces/src/staticServer.ts', 'static-server.cjs')
await build({
  entryPoints: ['packages/bridge/src/selection.ts'],
  bundle: true,
  outfile: 'dist/bridge.js',
  globalName: 'bridge',
  format: 'iife',
  target: 'es2023',
  minify: true,
})
await bundle(src + 'main/index.ts', 'main.cjs')
await bundle(src + 'preload/index.ts', 'preload.cjs')
await bundle(src + 'renderer/index.tsx', 'ui.js', 'browser')
copyFileSync(src + 'renderer/index.html', 'dist/index.html')
for (const file of ['tray.png', 'tray@2x.png']) copyFileSync(src + 'main/' + file, 'dist/' + file)
if (existsSync('tests/desktop/promptLifecycle.spec.ts'))
  await bundle('tests/desktop/promptLifecycle.spec.ts', 'smoke.cjs')
if (existsSync('tests/desktop/background.spec.ts'))
  await bundle('tests/desktop/background.spec.ts', 'background-test.cjs')

if (process.platform === 'darwin') {
  const source = 'apps/desktop/native/PointletCapture.swift'
  const out = 'dist/PointletCapture'
  if (!existsSync(out) || statSync(source).mtimeMs > statSync(out).mtimeMs)
    execFileSync(
      'swiftc',
      [
        '-target',
        (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macos14.0',
        '-O',
        source,
        '-o',
        out,
      ],
      { stdio: 'inherit' },
    )
}
if (existsSync('tests/desktop/designer.spec.ts'))
  await bundle('tests/desktop/designer.spec.ts', 'designer.cjs')
