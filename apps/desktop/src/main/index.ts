import { app, dialog } from 'electron'
import { boot } from './desktop'
import { safeError } from '../../../../packages/host/src/coordinator'
const args = process.argv.slice(2)
const option = args.indexOf('--config')
const recipe = args.indexOf('--recipe')
boot({
  fixture: args.includes('--fixture'),
  recipe: recipe < 0 ? undefined : args[recipe + 1],
  mock: args.includes('--mock'),
  config: option < 0 ? undefined : args[option + 1],
})
  .then(async (d) => {
    if (args.includes('--startup-check')) {
      await d.shutdown()
      app.exit()
    }
  })
  .catch((e) => {
    const reason = safeError(e)
    if (reason !== 'WORKSPACE_BUSY')
      dialog.showErrorBox(
        'Pointlet could not open the preview',
        reason + ' · Check the project recipe, Node, Chrome and installed dependencies.',
      )
    app.exit(1)
  })
