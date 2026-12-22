import { nativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'

// getFileIcon(.app) can return the same generic application icon for every bundle.
// Use only a small embedded PNG from a locally installed application.
export async function iconFor(app?: string) {
  if (!app) return ''
  try {
    const dir = join(app, 'Contents')
    const { stdout } = await promisify(execFile)(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleIconFile', 'raw', '-o', '-', join(dir, 'Info.plist')],
      { timeout: 1500, maxBuffer: 1024 },
    )
    const name = stdout.trim().replace(/\.icns$/i, '')
    if (!/^[a-z0-9 _-]+$/i.test(name)) return ''
    const path = join(dir, 'Resources', name + '.icns')
    const stat = await lstat(path)
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return ''
    const data = await readFile(path)
    if (data.toString('ascii', 0, 4) !== 'icns') return ''
    for (let i = 8; i + 8 <= data.length;) {
      const size = data.readUInt32BE(i + 4)
      if (size < 8 || size > data.length - i) break
      if (
        size >= 32 &&
        size <= 128 * 1024 &&
        data.toString('ascii', i + 9, i + 12) === 'PNG' &&
        [64, 128].includes(data.readUInt32BE(i + 24)) &&
        data.readUInt32BE(i + 28) === data.readUInt32BE(i + 24)
      ) {
        const icon = nativeImage.createFromBuffer(data.subarray(i + 8, i + size))
        if (!icon.isEmpty()) return icon.resize({ width: 64 }).toDataURL()
      }
      i += size
    }
  } catch {}
  return ''
}
