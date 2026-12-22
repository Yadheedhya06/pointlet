import { viteAdapter } from '../../instrumentation/src/viteAdapter'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { realpathSync } from 'node:fs'
const [root, appRoot, workspaceId, previewId, preferred] = process.argv.slice(2)
const { createServer } = await import(
  pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js')).href
)
let generation = 1
const server = await createServer({
  root: appRoot,
  envDir: false,
  logLevel: 'error',
  server: {
    host: '127.0.0.1',
    port: Number(preferred),
    strictPort: false,
    open: false,
    fs: { strict: true, allow: [root] },
  },
  plugins: [
    viteAdapter(root),
    {
      name: 'pointlet-preview',
      apply: 'serve',
      enforce: 'pre',
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            attrs: { name: 'pointlet', content: JSON.stringify({ workspaceId, previewId, generation }) },
            injectTo: 'head-prepend',
          },
        ]
      },
    },
  ],
})
if (realpathSync(server.config.root) !== appRoot) throw Error('WORKSPACE_MISMATCH')
await server.listen()
const port = server.httpServer.address().port
const report = () => process.send?.({ port, generation })
server.watcher.on('all', (type: string, file: string) => {
  if (
    ['change', 'add', 'unlink'].includes(type) &&
    !file.includes('.pointlet-') &&
    file.startsWith(root + '/') &&
    !/\/(node_modules|dist|\.git)\//.test(file)
  ) {
    generation++
    report()
  }
})
report()
process.on('message', (msg) => {
  if (msg !== 'refresh') return
  server.moduleGraph.invalidateAll()
  generation++
  process.send?.({ port, generation, refreshed: true })
})
const stop = async () => {
  await server.close()
  process.exit()
}
process.once('disconnect', stop)
process.once('SIGTERM', stop)
