import { chromium, type BrowserContextOptions } from 'playwright'

// An empty user-data path gives each launch a fresh temporary profile.
// Put Chrome, its context AND the first tab under the same startup timeout.
// Retry only startup. No requests or editor turns can be replayed here.
export async function offscreen(options: BrowserContextOptions, scrollbars = false) {
  for (let attempt = 0; ; attempt++) {
    const context = await chromium
      .launchPersistentContext('', {
        ...options,
        channel: 'chrome',
        headless: true,
        chromiumSandbox: true,
        timeout: 8000,
        serviceWorkers: 'block',
        acceptDownloads: false,
        reducedMotion: 'reduce',
        ignoreDefaultArgs: scrollbars ? ['--hide-scrollbars'] : undefined,
      })
      .catch((e) => {
        if (attempt) throw e
      })
    if (!context) continue
    const page = context.pages()[0]
    if (page && !page.isClosed() && page.url() === 'about:blank') return { context, page }
    await context.close()
    if (attempt) throw Error('PREVIEW_UNAVAILABLE')
  }
}
