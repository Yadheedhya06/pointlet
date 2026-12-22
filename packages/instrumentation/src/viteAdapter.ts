import { relative } from 'node:path'
import { instrument } from './sourceManifest'
import { read } from '../../workspaces/src/pathPolicy'
export function viteAdapter(root: string) {
  return {
    name: 'pointlet-jsx',
    apply: 'serve',
    enforce: 'pre',
    transform(code: string, file: string) {
      if (
        !file.startsWith(root + '/') ||
        !/\.[jt]sx$/.test(file) ||
        /\/(node_modules|dist|\.git)\//.test(file)
      )
        return
      const path = relative(root, file)
      if (code !== read(root, path).toString()) return
      const out = instrument(path, code)
      return { code: out.code, map: out.map }
    },
  }
}
