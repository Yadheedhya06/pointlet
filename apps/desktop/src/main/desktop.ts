import { Edits, type Job, type ProjectPick, type Destination } from './edits'
import { submittedPage } from '../../../../packages/browser/src/pageContext'
import { showActivity } from './promptWindow'
import { visualDraft } from '../../../../packages/workspaces/src/visualDraft'
import { backendOnly, webCandidates, wrongProject } from '../../../../packages/workspaces/src/webSource'
import { Screenshots, Notice } from './screenshots'
import { editors, names } from '../../../../packages/contracts/src/providers'
import { additional, type Additional } from '../../../../packages/agents/src/providers'
import { labels } from '../../../../packages/agents/src/modelLabels'
import { restoreDraft } from '../../../../packages/host/src/editSelection'
import { Snapshots } from '../../../../packages/workspaces/src/checkpoints'
import { DraftViews, type Review } from './review'
import { showReview } from './promptWindow'
import type { Project } from '../../../../packages/workspaces/src/siteProject'
import {
  probe,
  readiness,
  type Editor,
  type Availability,
} from '../../../../packages/agents/src/providerCheck'
import {
  Gemini,
  geminiInfo,
  readOptions,
  type GeminiInfo,
} from '../../../../packages/agents/src/geminiAdapter'
import { dialog, shell } from 'electron'
import { suggestProject } from '../../../../packages/agents/src/projectRank'
import { basename } from 'node:path'
import { recognize, ScreenBridge, type NativeDraft } from './screen'
import {
  githubAccount,
  ProjectLinks,
  locate,
  localAgent,
  localMatch,
  verifiedRepo,
} from '../../../../packages/workspaces/src/projectLinks'
import { website, repoName, type Match } from '../../../../packages/workspaces/src/website'
import {
  Claude,
  rankWithClaude,
  claudeInfo,
  type ClaudeInfo,
} from '../../../../packages/agents/src/claudeAdapter'
import { defaultChoice, resolveChoice, type Choice } from '../../../../packages/agents/src/catalog'
import { inventory } from '../../../../packages/agents/src/inventory'
import { showProgress } from './promptWindow'
import { app, globalShortcut, Menu, Tray, screen, ipcMain, nativeImage, powerMonitor } from 'electron'
import { join } from 'node:path'
import { realpathSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { PNG } from 'pngjs'
import { background, prepare } from '../../../../packages/workspaces/src/projectProfile'
import { SiteProjects } from '../../../../packages/workspaces/src/siteProject'
import { startPreview } from '../../../../packages/workspaces/src/previewSupervisor'
import { Chrome } from '../../../../packages/browser/src/controlledChrome'
import { Capture } from '../../../../packages/context/src/captureService'
import { application, installedTools } from '../../../../packages/agents/src/localTools'
import { loadPreferences, savePreferences } from './preferences'
import { rules } from '../../../../packages/skills/src/router'
import { Mock } from '../../../../packages/agents/src/mockAdapter'
import { Codex } from '../../../../packages/agents/src/codexAdapter'
import { Store } from '../../../../packages/storage/src/eventStore'
import { Coordinator, safeError } from '../../../../packages/host/src/coordinator'
import { Validator } from '../../../../packages/validation/src/runner'
import type { ImageAttachment, SelectionRecord } from '../../../../packages/contracts/src'
import { iconFor } from './appIcon'
import { Shortcut } from './shortcut'
import { lazyWindow, showNear } from './promptWindow'
const action = z.strictObject({
  name: z.enum([
    'read',
    'activity',
    'inspect',
    'previous',
    'discard',
    'stop',
    'picker',
    'choose',
    'folder',
    'pick-folder',
    'screenshot',
    'visual',
    'github',
    'permissions',
    'cancel-search',
    'suggestion',
    'conversation',
    'dismiss',
    'select',
    'keyboard',
    'open',
    'apply',
    'deploy',
    'retry',
    'preview',
    'model',
    'keep',
    'undo',
    'cancel',
    'adjust',
    'shortcut',
    'toggle',
    'export',
  ]),
  text: z.string().optional(),
  key: z.string().uuid().optional(),
})
function icon() {
  const png = new PNG({ width: 36, height: 36 })
  for (let y = 0; y < 36; y++)
    for (let x = 0; x < 36; x++) {
      const r = Math.hypot(x - 17.5, y - 17.5)
      if (
        (r > 11 && r <= 14.5) ||
        r < 5 ||
        (Math.min(Math.abs(x - 17.5), Math.abs(y - 17.5)) < 1.6 && r >= 9)
      )
        png.data[(y * 36 + x) * 4 + 3] = 255
    }
  const i = nativeImage.createFromBuffer(PNG.sync.write(png), { scaleFactor: 2 })
  i.setTemplateImage(true)
  return i
}
export type Desktop = Awaited<ReturnType<typeof boot>>
export async function boot(
  opts: {
    fixture?: boolean
    recipe?: string
    home?: string
    mock?: boolean
    smoke?: boolean
    config?: string
  } = {},
) {
  app.setName('Pointlet')
  const home = opts.home ?? join(app.getPath('appData'), 'Pointlet')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  app.setPath('userData', home)
  if (!app.requestSingleInstanceLock()) throw Error('WORKSPACE_BUSY')
  await app.whenReady()
  app.dock?.hide()
  const tray = new Tray(icon())
  tray.setToolTip('Pointlet')
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Preparing Pointlet…', enabled: false }]))
  app.on('window-all-closed', () => {})
  const screenshots = new Screenshots(home, opts.home ? join(home, 'Pictures') : app.getPath('pictures'))
  const notice = new Notice()
  let picking = false,
    takingShot = false
  let pickedFolder: Match | undefined,
    knownFolder = ''
  const activityWindow = lazyWindow(
    true,
    () => edits.any,
    () => {
      if (activityMode === 'list') setActivity('compact')
    },
    () => setActivity('compact'),
    'activity',
  )
  let activityMode: 'compact' | 'wide' | 'list' = 'compact'
  let activityPoint: Electron.Point | undefined
  function setActivity(mode: typeof activityMode) {
    if (closed || !edits.any) return
    activityMode = mode
    publish()
  }
  const settingsWindow = lazyWindow(false, () => !!opts.smoke)
  const editWindow = lazyWindow(
    true,
    () => !!opts.smoke || state.draft || state.bottom,
    () => {
      if (state.draft && state.bar && !submitting && !picking) void dismissDraft()
    },
    () => {
      if (closed) return
      if (state.draft) void dismissDraft()
      else if (review) keepReview(review)
      else state.bottom = false
    },
  )
  let traySignature = ''
  const idle = opts.fixture || opts.mock || opts.smoke || opts.config ? undefined : background(home)
  let { w, profile, excluded } = idle ?? (await prepare(home, opts.config))
  const preview = idle?.preview ?? (await startPreview(w, profile))
  const projects = new SiteProjects(home, { w, profile, excluded, preview })
  let switching = false
  let browser = new Chrome(w, preview, join(home, 'browser-profiles', w.workspaceId))
  const db = new Store(join(home, 'history.db'))
  // Recover interrupted selection cleanup only inside Pointlet worktrees.
  const conflicts = new Set<string>()
  if (!opts.mock && !opts.smoke)
    for (const r of db.pendingDrafts()) {
      const key = r.req.workspaceId
      if (!z.uuid().safeParse(key).success) continue
      const base = join(home, 'workspaces', key)
      if (!existsSync(base)) continue
      try {
        if (realpathSync(base) !== base || !existsSync(join(base, '.git')))
          throw Error('WORKSPACE_MISMATCH')
        restoreDraft(new Snapshots(base, join(home, 'checkpoints'), base, true), r)
        db.discarded(r)
      } catch {
        conflicts.add(key)
      }
    }
  let session = await db.create(w.projectId, w.workspaceId)
  let cap = new Capture(browser)
  let adapter =
    opts.mock || profile.agent.provider === 'mock'
      ? new Mock()
      : new Codex(cap.store, w.appRoot, profile.agent.model)
  let route = { page: 'Home' as 'Home' | 'Projects' | 'Conversation', serial: 0 }
  const state = { armed: false, issue: '', draft: false, bar: false, picker: false, bottom: false }
  const links = new ProjectLinks(home)
  links.pruneBackends()
  let active: Coordinator | undefined
  let screenDraft: NativeDraft | undefined
  const views = new DraftViews(opts.recipe)
  let review: Review | undefined, again: Review | undefined
  let submitting = false,
    account = '',
    choice: Choice | undefined,
    claude: ClaudeInfo | undefined
  const other: Partial<Record<Additional, GeminiInfo>> = {}
  let probeId = 0,
    checking: Promise<void> | undefined,
    lastCheck = Date.now()
  const availability = Object.fromEntries(editors.map((id) => [id, 'Checking'])) as Record<
    Editor,
    Availability
  >
  const usable = () => (choice ? availability[choice.provider] === 'Ready' : ready)
  const catalog = () => [
    ...(adapter instanceof Codex ? adapter.catalog : []),
    ...(claude?.catalog ?? []),
    ...additional.flatMap((id) => other[id]?.catalog ?? []),
  ]
  const editorFile = join(home, 'editor.json')
  const native = new ScreenBridge(
    (d) => void selectedScreen(d),
    (code) => {
      if (!closed && !busy() && !state.draft) {
        state.issue = code
        bottom()
      }
    },
    () => {
      if (state.draft) void dismissDraft()
      else if (review?.rect) discardFrame(review)
    },
    publish,
  )
  const current = () => review?.owner ?? edits.current ?? active ?? co
  const busy = () => !!(co.busy || submitting)
  const draftId = () => screenDraft?.capture.captureId ?? co.ctx?.contextId
  function selectChoice(c: Choice) {
    const validated = resolveChoice(catalog(), c)
    if (adapter instanceof Codex) {
      if (validated.provider === 'codex') {
        adapter.configure(validated)
        profile.agent.model = validated.model
      } else void adapter.cool()
    }
    choice = validated
  }
  function initialChoice() {
    if (!(adapter instanceof Codex)) return
    try {
      selectChoice(JSON.parse(readFileSync(editorFile, 'utf8')))
      return
    } catch {}
    choice = undefined
    const selected = adapter.selected
    const item = catalog().find((m) => m.provider === 'codex' && m.model === selected) ?? catalog()[0]
    if (item) selectChoice(defaultChoice(item))
  }
  let anchor: Electron.Point | undefined,
    blocked = false
  let closed = false,
    selecting = false,
    ready = false
  const shortcut = new Shortcut(() => void arm())
  let co = new Coordinator(
    db,
    session,
    cap,
    profile,
    adapter,
    home,
    new Validator(cap, profile),
    publish,
  )
  let prefs = loadPreferences(home)
  co.guidance.custom = prefs.custom
  const file = join(home, 'shortcut.txt')
  const saved = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  const key = Shortcut.valid(saved) ? saved : 'Control+Shift+Space'
  const image = (a?: ImageAttachment) => {
    if (a)
      try {
        return 'data:image/png;base64,' + cap.store.local(a.attachmentId).toString('base64')
      } catch {}
    return null
  }
  const edits: Edits = new Edits({
    native,
    views,
    writer,
    resolve: resolveProject,
    saved: async (r) => {
      if (r.link && r.draft) await links.save(r.draft.capture.target, r.link.match, r.link.manual)
    },
    mismatch: (owner, draft) =>
      links.forget(
        draft.capture.target,
        owner.profile.repository.localPath,
        owner.profile.frontend.appRoot,
      ),
    mayShow: () =>
      !closed && !state.draft && !screenDraft && !selecting && !submitting && !takingShot && !picking,
    changed: publish,
    focus: focusReview,
    blur: dropReview,
    notify: (code) => {
      if (closed || state.draft || review) return
      if (edits.any && code === 'DEPLOY_SENT') {
        if (activityPoint) void notice.show(activityPoint, 'Change applied to project')
        return
      }
      state.issue = code
      bottom()
      if (code === 'DEPLOY_SENT') {
        const timer = setTimeout(() => {
          if (state.issue === 'DEPLOY_SENT' && !review && !state.draft) {
            state.bottom = false
            state.issue = ''
            editWindow.current?.hide()
            publish()
          }
        }, 1800)
        timer.unref()
      }
    },
  })
  native.expired = (token) => {
    if (screenDraft && (!token || screenDraft.token === token)) void dismissDraft()
    edits.invalidate(token)
  }
  native.unframe = (token) => {
    if (review?.draft?.token === token) keepReview(review)
  }
  function view(includeHistory = true) {
    const pending = edits.pending
    const owner = current(),
      r = review?.run ?? owner.latest,
      ctx = screenDraft ? undefined : state.draft ? co.ctx : r?.context
    const picked = choice
    const label = names[picked?.provider ?? 'codex']
    return {
      background: !browser.preview.url,
      folder: pickedFolder?.localPath
        ? join(pickedFolder.localPath, pickedFolder.appRoot)
        : screenDraft
          ? knownFolder
          : join(co.profile.repository.localPath, co.profile.frontend.appRoot),
      screenshotFolder: screenshots.folder,
      takingShot,
      activity: edits.activity,
      activityMode,
      reviewId: review?.run?.req.changeRequestId,
      changing: edits.find(review?.run?.req.changeRequestId)?.changing,
      previous: !!review && (edits.find(review.run?.req.changeRequestId)?.versions.length ?? 0) > 1,
      visual: !!review?.visual,
      deployable: !!review?.rect && !review.visual && !!review.url && !!review.run?.diff,
      destination: review?.repo || review?.owner.profile.repository.localPath,
      hasProject: !!(active && !review?.visual) || !!browser.preview.url,
      project: screenDraft?.capture.target.app ?? owner.profile.name,
      github: account,
      permissions: native.permissions,
      projects: includeHistory ? links.entries : [],
      choice: picked,
      catalog: catalog(),
      draftId: state.draft ? draftId() : (pending?.id ?? draftId()),
      suggestionId: pending?.id,
      picker: state.picker,
      checking: !!checking || !!scanning,
      bottom: state.bottom || (!state.draft && edits.any),
      search: '',
      canLink: !!pending,
      suggestion: pending?.suggestion
        ? pending.suggestion.localPath
          ? basename(pending.suggestion.localPath) +
            (pending.suggestion.appRoot === '.' ? '' : '/' + pending.suggestion.appRoot)
          : pending.suggestion.repo
        : null,
      suggestedPath: pending?.suggestion?.localPath
        ? join(pending.suggestion.localPath, pending.suggestion.appRoot)
        : null,
      screenSelection: !!screenDraft,
      hasPreview: !!review?.url || (!!browser.preview.url && !active && !r?.reference),
      review: !!review?.rect && !state.issue && !busy() && !state.draft && state.bottom,
      canRetry:
        !!review && review.owner === owner && review.run === r && (!!review.draft || !!r?.context),
      reviewUrl: review?.url,
      finalizing: false,
      route,
      framework: profile.frontend.framework,
      live: adapter instanceof Codex,
      plan: adapter instanceof Codex ? adapter.plan : '',
      connected:
        !!review?.url ||
        (!!browser.page &&
          !browser.page.isClosed() &&
          browser.page.url().startsWith(browser.preview.current.origin + '/')),
      session: owner.selection?.id ?? owner.session.sessionId,
      shortcut: shortcut.key,
      paused: shortcut.paused,
      conflict: shortcut.conflict,
      ready: usable(),
      availability,
      excluded,
      provider:
        adapter instanceof Codex
          ? label + ' · ' + (picked?.model || adapter.selected || 'Unavailable')
          : 'Mock · simulation',
      preview: review?.url ?? browser.preview.url,
      reference: !!browser.preview.reference,
      localAvailable: !!browser.preview.local,
      primaryUrl: preview.url,
      switching,
      workspace: owner.cap.b.w.root,
      base: owner.cap.b.w.headOid,
      armed: state.armed,
      draft: state.draft,
      gapOnly: adapter instanceof Mock && state.draft && co.resolver.target?.cssProperty === 'gap',
      bar: state.bar && state.draft,
      models: adapter instanceof Codex ? adapter.models : [],
      model: picked?.model ?? (adapter instanceof Codex ? adapter.selected : ''),
      effort: picked?.effort ?? (adapter instanceof Codex ? adapter.effort : undefined),
      issue: state.issue,
      busy: busy() || (!state.draft && !review && edits.busy),
      context: ctx,
      resolution: screenDraft ? undefined : state.draft ? co.resolution : r?.req.resolution,
      previewImage: !includeHistory && (state.bar || state.bottom) ? null : image(ctx?.capture.image),
      after: !state.draft ? image(r?.afterCapture?.image) : null,
      run:
        r &&
        !state.draft &&
        !submitting &&
        (!state.issue ||
          !state.bottom ||
          ![
            'SCREEN_PERMISSION',
            'ACCESSIBILITY_PERMISSION',
            'PROJECT_NOT_FOUND',
            'SCREEN_CHANGED',
            'ONE_WINDOW',
            'SELECTION_EXPIRED',
            'CANCELLED',
          ].includes(state.issue))
          ? {
              state: r.state,
              issue: r.issue,
              previewAt: r.previewAt,
              req: {
                scope: { mode: r.req.scope.mode },
                instruction: r.req.instruction,
                changeRequestId: r.req.changeRequestId,
              },
              agentMessage: r.agentMessage,
              sentPrompt: r.sentPrompt,
              validation: r.validation,
              checkpoint: r.checkpoint
                ? { checkpointId: r.checkpoint.checkpointId, status: r.checkpoint.status }
                : undefined,
              owned: r.owned,
              agentPaths: r.agentPaths,
              diff: r.diff,
              beforeView: r.beforeView,
              afterView: r.afterView,
            }
          : undefined,
      history: !includeHistory
        ? []
        : db.historyDetails(owner.session.sessionId).map((x) => ({
            id: x.req.changeRequestId,
            instruction: x.req.instruction,
            model: x.binding?.modelId,
            effort: x.binding?.reasoningEffort,
            provider: x.binding?.provider,
            tier: x.binding?.serviceTier,
            response: x.agentMessage,
            sentPrompt: x.sentPrompt,
            state: x.state,
            diff: x.diff,
            checks: x.validation,
            undo: x.undoValidation,
            checkpoint: x.checkpoint?.checkpointId,
            issue: x.issue,
          })),
    }
  }
  function dropReview(prior: Review) {
    if (review !== prior) return
    review = undefined
    state.bottom = false
    notice.close()
    editWindow.current?.hide()
    if (!prior.draft) void prior.owner.cap.b.outline(null)
    publish()
  }
  function keepReview(prior: Review) {
    if (review !== prior) return
    if (prior.draft?.token) native.keep(prior.draft.token)
    dropReview(prior)
  }
  function discardFrame(prior: Review) {
    if (review !== prior) return
    dropReview(prior)
    const job = edits.find(prior.run?.req.changeRequestId)
    if (job) void edits.change(job, 'discard')
  }
  function focusReview(next: Review) {
    if (closed || !next.rect) return
    if (review && review !== next) dropReview(review)
    active = next.owner
    review = next
    state.issue = ''
    state.bottom = true
    shell.beep()
    showReview(editWindow.get(), next.rect)
    if (!next.draft)
      void next.owner.cap.b.handle
        .evaluate((b) => b.frameClosed())
        .catch(() => {})
        .then(() => keepReview(next))
    publish()
  }
  function publish() {
    if (closed) return
    const lock = switching || busy() || shortcut.paused || !!screenDraft
    native.protect(review?.rect ? review.run?.req.changeRequestId : state.draft ? draftId() : undefined)
    native.pause(switching || shortcut.paused)
    if (edits.any) {
      const activity = activityWindow.get()
      showActivity(
        activity,
        activityPoint ?? screen.getCursorScreenPoint(),
        edits.pending ? 'choice' : activityMode,
        edits.activity.items.length,
      )
    } else {
      activityMode = 'compact'
      activityWindow.current?.hide()
    }
    if (lock !== blocked) {
      blocked = lock
      void browser.pauseGestures(lock)
    }
    const prompt = editWindow.current
    if (state.bottom && prompt?.isVisible() && review?.rect && !state.issue && !busy()) {
      if (prompt.getBounds().height !== 54) showReview(prompt, review.rect)
    } else if (state.bottom && prompt?.isVisible() && anchor) {
      if (prompt.getBounds().height !== 60) showProgress(prompt, anchor)
    }
    if (state.bar && state.draft && anchor && prompt?.isVisible()) {
      const height = state.picker
        ? 428
        : state.draft
          ? state.issue ||
            (!(adapter instanceof Codex) && co.resolution?.confidence !== 'verified') ||
            !usable()
            ? 104
            : 56
          : 352
      if (prompt.getBounds().height !== height)
        showNear(prompt, anchor, state.draft ? height : undefined)
    }
    const status =
      busy() || edits.busy
        ? 'Updating product'
        : state.armed
          ? 'Select an element'
          : shortcut.paused
            ? 'Shortcut paused'
            : shortcut.conflict ||
                (state.issue && !['DEPLOY_SENT', 'PROJECT_SUGGESTION'].includes(state.issue))
              ? 'Needs attention'
              : usable()
                ? 'Ready'
                : 'Agent unavailable'
    const signature = JSON.stringify([
      status,
      shortcut.key,
      shortcut.paused,
      profile.name,
      !!current().latest || state.draft,
      switching,
      busy(),
      native.permissions.screen,
      native.permissions.accessibility,
    ])
    if (signature !== traySignature) {
      traySignature = signature
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: 'Pointlet · ' + status, enabled: false },
          ...(browser.preview.url ? [{ label: profile.name, enabled: false }] : []),
          { type: 'separator' },
          { label: 'Hold S and left-click or drag', enabled: false },
          ...(!opts.smoke && adapter instanceof Codex
            ? [
                {
                  label: 'Recheck screen permissions',
                  enabled: !busy() && !state.draft && !edits.any,
                  click: () => {
                    native.start()
                    state.issue = ''
                    publish()
                  },
                },
              ]
            : []),
          {
            label:
              native.permissions.accessibility && native.permissions.screen
                ? 'Screen selection enabled'
                : 'Enable screen selection…',
            enabled: !(native.permissions.accessibility && native.permissions.screen),
            click: () => void permissions(),
          },
          {
            label: 'Change UI   ' + shortcut.key,
            enabled: !co.busy && !shortcut.paused,
            click: () => void arm(),
          },
          ...(browser.preview.url
            ? [
                {
                  label: 'Select with keyboard',
                  enabled: !busy() && !shortcut.paused,
                  click: () => void arm(true),
                },
                { label: 'Open product', click: () => void open() },
              ]
            : []),
          ...(review?.url && !review.rect
            ? [
                {
                  label: 'Open current preview',
                  enabled: !busy(),
                  click: () =>
                    void openLastDraft().catch(() => {
                      state.issue = 'PREVIEW_UNAVAILABLE'
                      bottom()
                    }),
                },
              ]
            : []),
          { label: 'Find website…', enabled: !co.busy && !switching, click: () => showMain('Projects') },
          { label: 'Open Pointlet', click: () => showMain() },
          {
            label: 'View change',
            enabled: !!current().latest || state.draft,
            click: () => {
              if (state.draft) editWindow.get().show()
              else showMain('Conversation')
            },
          },
          { type: 'separator' },
          { label: shortcut.paused ? 'Resume shortcut' : 'Pause shortcut', click: toggle },
          { label: 'Quit Pointlet', click: () => app.quit() },
        ]),
      )
    }
    for (const win of [settingsWindow.current, prompt, activityWindow.current])
      if (win?.isVisible()) win.webContents.send('updated')
  }
  async function permissions() {
    const area = native.permissions.accessibility ? 'Privacy_ScreenCapture' : 'Privacy_Accessibility'
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?' + area)
  }
  async function dismissDraft() {
    if (submitting) return
    notice.close()
    state.draft = false
    state.bar = false
    state.picker = false
    if (screenDraft?.token && !again) native.release(screenDraft.token)
    screenDraft = undefined
    again = undefined
    native.clear()
    editWindow.current?.hide()
    if (adapter instanceof Codex) void adapter.cool()
    cap.store.clear()
    await browser.outline(null).catch(() => {})
    publish()
  }
  function bottom() {
    state.bar = false
    state.draft = false
    state.picker = false
    state.bottom = true
    anchor ??= screen.getCursorScreenPoint()
    const win = editWindow.get()
    showProgress(win, anchor)
    publish()
  }
  let selectionSerial = 0
  async function selectedScreen(draft: NativeDraft, prior?: Review) {
    const serial = ++selectionSerial
    if (closed || switching || picking || shortcut.paused || busy() || selecting) {
      if (draft.token) native.release(draft.token)
      return
    }
    if (review) keepReview(review)
    if (screenDraft?.token && !again && screenDraft !== draft) native.release(screenDraft.token)
    again = prior
    active = undefined
    state.draft = false
    state.issue = ''
    state.bottom = false
    state.picker = false
    if (!prior) editWindow.current?.hide()
    const r = draft.capture.screenRegion
    anchor = { x: Math.round(r.x + r.width), y: Math.round(r.y + r.height) }
    notice.close()
    pickedFolder = undefined
    knownFolder = prior && !prior.visual ? prior.owner.profile.repository.localPath : ''
    screenDraft = draft
    if (!prior) {
      const origin = draft.capture.target
      const lookup =
        origin.browser && origin.url && website(origin.url).local
          ? locate(
              origin,
              links,
              projects.primary.profile.repository.localPath,
              home,
              AbortSignal.timeout(2500),
              false,
            ).then((x) => x.match)
          : links.lookup(origin, AbortSignal.timeout(2500))
      void lookup
        .then((match) => {
          if (screenDraft === draft && !pickedFolder && match?.localPath) {
            knownFolder = join(match.localPath, match.appRoot)
            publish()
          }
        })
        .catch(() => {})
    }
    await editWindow.load()
    if (closed || screenDraft !== draft || serial !== selectionSerial) return
    state.draft = true
    state.bar = true
    if (!prior && browser.page && choice?.provider === 'codex' && adapter instanceof Codex)
      adapter.warm()
    showNear(editWindow.get(), anchor, 56)
    publish()
  }
  function writer(target: Coordinator, pick: Choice) {
    resolveChoice(catalog(), pick)
    if (conflicts.has(target.cap.b.w.workspaceId)) throw Error('UNDO_CONFLICT')
    if (pick.provider !== 'codex' && pick.provider !== 'claude') {
      const info = other[pick.provider]
      if (!info) throw Error('PROVIDER_NOT_READY')
      return new Gemini(target.cap.store, target.cap.b.w.appRoot, info, pick)
    }
    if (pick.provider === 'claude' && claude)
      return new Claude(target.cap.store, target.cap.b.w.appRoot, claude, pick)
    if (pick.provider !== 'codex') throw Error('PROVIDER_NOT_READY')
    if (!(adapter instanceof Codex)) throw Error('PROVIDER_NOT_READY')
    return adapter.inWorkspace(target.cap.store, target.cap.b.w.appRoot, pick)
  }
  async function coordinatorFor(project: Project, checkpointHome = home) {
    const isolated =
      project.w.workspaceId === w.workspaceId
        ? browser
        : new Chrome(project.w, project.preview, join(home, 'browser-profiles', project.w.workspaceId))
    const capture = new Capture(isolated)
    const a = new Codex(capture.store, project.w.appRoot, choice?.model ?? null)
    const target = new Coordinator(
      db,
      await db.create(project.w.projectId, project.w.workspaceId),
      capture,
      project.profile,
      a,
      checkpointHome,
      new Validator(capture, project.profile),
      publish,
    )
    target.guidance.custom = prefs.custom

    return target
  }
  async function openLastDraft() {
    if (busy() || state.draft || selecting || switching) throw Error('WORKSPACE_BUSY')
    if (review?.url && !review.rect && review.run?.state === 'ready-to-review' && review.run.diff) {
      await views.open(review)
      return review.url
    }
    throw Error('PREVIEW_UNAVAILABLE')
  }
  async function resolveProject(
    job: Job,
    suggest: (m: Match) => Promise<ProjectPick>,
    previewOnly: boolean,
  ): Promise<Destination> {
    const { draft, choice: pick } = job.input
    if (!draft)
      return { owner: await coordinatorFor({ w, profile, preview: browser.preview, excluded }) }
    const signal = job.controller.signal
    const o = draft.capture.target
    let manual = job.input.manual,
      repo: string | undefined
    const withoutProject = async () => {
      signal.throwIfAborted()
      const space = visualDraft(home)
      try {
        return { owner: await coordinatorFor(space.project, space.dir), dispose: space.dispose }
      } catch (e) {
        space.dispose()
        throw e
      }
    }
    if (previewOnly) return withoutProject()
    try {
      let match = manual
      if (!match) {
        const result = await locate(
          o,
          links,
          projects.primary.profile.repository.localPath,
          home,
          signal,
          true,
          () => recognize(draft.bytes, signal),
        )
        match = result.match
        if (!match && result.suggestions.length) {
          const selected = adapter,
            info = claude
          const rank =
            pick.provider === 'claude' && info
              ? (prompt: string, s: AbortSignal) => rankWithClaude(info, prompt, s)
              : pick.provider === 'codex' && selected instanceof Codex
                ? selected.rankProject.bind(selected)
                : undefined
          job.status = 'Comparing projects…'
          publish()
          const suggestion = await suggestProject(
            o,
            o.browser ? webCandidates(result.suggestions) : result.suggestions,
            signal,
            rank,
          )
          if (suggestion) {
            shell.beep()
            const reply = await suggest(suggestion)
            if (reply.visual) return withoutProject()
            manual = reply.manual
            repo = reply.repo
            match = manual ?? (repo ? await verifiedRepo(repo, signal) : undefined)
          }
        }
      }
      signal.throwIfAborted()
      if (!match) return withoutProject()
      if (o.browser && match.localPath && backendOnly(join(match.localPath, match.appRoot))) {
        links.forget(o, match.localPath, match.appRoot)
        return withoutProject()
      }
      job.status = match.localPath ? 'Opening project…' : 'Preparing GitHub project…'
      publish()
      if (match.localPath && manual) match.repo = await repoName(match.localPath)
      const site = website(o.url || 'https://pointlet.invalid')
      // A manual binding is explicit. It does not depend on a stale listener.
      const project = await projects.openMatch(
        match,
        manual || repo ? website('https://pointlet.invalid') : site,
        signal,
      )
      signal.throwIfAborted()
      if (o.browser && backendOnly(project.w.appRoot)) {
        links.forget(o, project.profile.repository.localPath, project.profile.frontend.appRoot)
        return withoutProject()
      }
      const target = await coordinatorFor(project)
      signal.throwIfAborted()
      if (match.reason === 'GitHub manifest') {
        const proof = await localAgent(o, project.profile.repository.localPath, home, signal, [
          project.profile.repository.localPath,
        ])
        if (proof.match?.appRoot !== match.appRoot) throw Error('PROJECT_NOT_FOUND')
      }
      signal.throwIfAborted()
      return {
        owner: target,
        link:
          match.reason === 'Saved project'
            ? undefined
            : {
                match: {
                  ...match,
                  localPath: project.profile.repository.localPath,
                  appRoot: project.profile.frontend.appRoot,
                },
                manual: !!manual || !!repo,
              },
      }
    } catch (e) {
      signal.throwIfAborted()
      if (manual || repo || safeError(e) === 'SELECTION_EXPIRED') throw e
      return withoutProject()
    }
  }
  function showMain(page: 'Home' | 'Projects' | 'Conversation' = 'Home') {
    route = { page, serial: route.serial + 1 }
    const main = settingsWindow.get()
    if (main.isMinimized()) main.restore()
    main.show()
    publish()
  }
  async function launchPreview() {
    await browser.launch(w, browser.preview.url)
    if (!opts.smoke) await native.ignoreChrome(browser).catch(() => {})
    watchClose(browser)
  }
  function watchClose(target: Chrome) {
    target.onLeave = () => {
      if (browser !== target || closed) return
      if (state.draft && !screenDraft) void dismissDraft()
      edits.invalidate(undefined, true)
    }
    target.page.once('close', () => {
      if (!closed && browser === target) {
        edits.invalidate(undefined, true)
        if (screenDraft || edits.any) return
        state.issue = 'PREVIEW_NOT_CONNECTED'
        if (adapter instanceof Codex) void adapter.cool()
        state.draft = false
        publish()
      }
    })
  }
  async function open() {
    try {
      if (!browser.preview.url) {
        showMain('Projects')
        return
      }
      if (browser.page.isClosed()) await launchPreview()
      else if (new URL(browser.page.url()).origin !== browser.preview.current.origin) {
        await browser.page.goto(browser.preview.url)
        await browser.connect()
      }
      await browser.page.bringToFront()
      if (state.issue === 'PREVIEW_NOT_CONNECTED') {
        state.issue = ''
        publish()
      }
    } catch {
      state.issue = 'PREVIEW_NOT_CONNECTED'
      publish()
    }
  }
  function toggle() {
    if (shortcut.paused) shortcut.set(shortcut.key || key)
    else {
      shortcut.pause()
      if (review?.rect) keepReview(review)
      if (state.draft) void dismissDraft()
      void browser.cancelSelection()
    }
    publish()
  }
  async function arm(keyboard = false, gesture?: Promise<SelectionRecord>, retry?: Review) {
    if (gesture) void gesture.catch(() => {})
    if (closed || switching || picking || shortcut.paused || (gesture && busy())) return
    if (selecting) {
      await browser.cancelSelection()
      return
    }
    if (busy()) {
      bottom()
      return
    }
    if (adapter instanceof Codex) void adapter.cool()
    if (screenDraft?.token && !again) native.release(screenDraft.token)
    if (review) keepReview(review)
    review = undefined
    again = undefined
    native.clear()
    screenDraft = undefined
    pickedFolder = undefined
    active = undefined
    state.bottom = false
    state.picker = false
    selecting = true
    state.issue = ''
    state.draft = false
    state.bar = false
    anchor = gesture ? screen.getCursorScreenPoint() : undefined
    editWindow.current?.hide()
    try {
      if (!gesture) {
        if (!browser.preview.url) {
          settingsWindow.current?.hide()
          native.arm()
          return
        }
        if (browser.page.isClosed()) await launchPreview()
        await browser.page.bringToFront()
        await browser.begin(keyboard)
        state.armed = true
        publish()
      }
      let s = await (gesture ?? browser.result())
      if (closed || (gesture && shortcut.paused)) return
      // Overlap renderer startup with capture and source resolution.
      const prompt = editWindow.get()
      const loading = editWindow.load()
      const at = anchor ?? screen.getCursorScreenPoint(),
        display = screen.getDisplayNearestPoint(at)
      s.triggerAnchor = { space: 'electron-screen-dip', ...at, displayId: String(display.id) }
      state.armed = false
      cap.store.clear()
      const ctx = await cap.extract(s, await cap.capture(s))
      await co.stage(ctx)
      await loading
      state.draft = true
      again = retry
      if (!retry && usable() && choice?.provider === 'codex' && adapter instanceof Codex) adapter.warm()
      state.bar = adapter instanceof Codex || !!gesture || s.kind === 'region'
      anchor = at
      if (state.bar) {
        await browser.outline(s.bounds)
        if (retry)
          void browser.handle
            .evaluate((b) => b.frameClosed())
            .catch(() => {})
            .then(() => {
              if (!closed && !submitting && state.draft && again === retry && co.ctx === ctx)
                void dismissDraft()
            })
      }
      publish()
      showNear(
        prompt,
        at,
        state.bar
          ? (adapter instanceof Codex || co.resolution?.confidence === 'verified') && usable()
            ? 56
            : 104
          : undefined,
      )
    } catch (e) {
      if (!(e instanceof Error && e.message === 'Selection cancelled')) {
        if (opts.smoke) console.error('Selection error', e)
        const code = safeError(e)
        state.issue = code === 'CHECK_FAILED' ? 'SELECTION_INVALID' : code
        console.warn('Selection stopped', state.issue)
        showNear(editWindow.get(), anchor ?? screen.getCursorScreenPoint())
      }
    } finally {
      selecting = false
      state.armed = false
      publish()
    }
  }
  function additionalProviders() {
    if (checking) return checking
    lastCheck = Date.now()
    const id = ++probeId
    const update = (name: Editor) => (status: Availability) => {
      if (closed || id !== probeId) return
      if (
        availability[name] === status ||
        (availability[name] === 'Ready' && ['Checking', 'Loading models'].includes(status))
      )
        return
      availability[name] = status
      publish()
    }
    function changed() {
      if (closed || id !== probeId) return
      if ((!state.draft && !busy() && !edits.any) || !choice) initialChoice()
      if (usable() && state.issue === 'PROVIDER_NOT_READY') state.issue = ''
      publish()
    }
    checking = Promise.all([
      probe(claudeInfo, update('claude')).then((info) => {
        claude = info
        changed()
      }),
      ...additional.map((key) =>
        probe((fn) => geminiInfo(fn, key), update(key)).then((info) => {
          if (id !== probeId || closed) return
          other[key] = info
          changed()
        }),
      ),
    ])
      .then(() => {})
      .finally(() => {
        checking = undefined
        publish()
      })
    return checking
  }
  async function inspectTools(recheck: boolean) {
    if (!(adapter instanceof Codex)) return []
    async function checkAgent() {
      if (!recheck || co.busy) return
      // Discover separately so a racing submission keeps its original model and session.
      const probe = new Codex(cap.store, w.appRoot, adapter instanceof Codex ? adapter.requested : null)
      const status = await probe.discover()
      if (
        closed ||
        switching ||
        co.busy ||
        probe.root !== w.appRoot ||
        probe.requested !== (adapter instanceof Codex ? adapter.requested : null)
      )
        return
      ready = status.localUseEligibility === 'eligible'
      availability.codex = readiness(status)
      if (adapter instanceof Codex) {
        const prev = adapter
        const saved = choice
        if (saved?.provider === 'codex' && ready)
          try {
            probe.configure(saved)
          } catch {}
        adapter = probe
        if (co.adapter === prev) co.adapter = adapter
        void prev.cool()
      }
      if ((!state.draft && !busy() && !edits.any) || !choice) initialChoice()
      if (usable() && state.issue === 'PROVIDER_NOT_READY') state.issue = ''
      publish()
    }
    const [others] = await Promise.all([
      installedTools(),
      checkAgent(),
      recheck ? additionalProviders() : undefined,
    ])
    const found = [
      { name: 'Codex', app: application('Codex') ?? application('ChatGPT'), plan: '' },
      ...others,
    ]
    return Promise.all(
      found.map(async (item) => ({ name: item.name, plan: item.plan, icon: await iconFor(item.app) })),
    )
  }
  let scanning: ReturnType<typeof inspectTools> | undefined
  function refreshCatalog(force = false) {
    if (
      closed ||
      busy() ||
      scanning ||
      checking ||
      !(adapter instanceof Codex) ||
      (!force && Date.now() - lastCheck < 300000)
    )
      return
    void labels.refresh(home)
    scanning = inspectTools(true)
      .catch(() => [])
      .finally(() => {
        scanning = undefined
        publish()
      })
    publish()
  }
  const scheduled = setInterval(() => refreshCatalog(), 3600000)
  scheduled.unref()
  const resume = () => refreshCatalog()
  powerMonitor.on('resume', resume)
  ipcMain.handle('settings', async (event, op: unknown, input: unknown) => {
    const main = settingsWindow.current
    if (
      !main ||
      event.sender !== main.webContents ||
      event.senderFrame !== main.webContents.mainFrame ||
      !main.isVisible()
    )
      throw Error('Unsupported caller')
    if (op === 'screenshot-folder') {
      const result = await dialog.showOpenDialog(main, {
        defaultPath: screenshots.folder,
        properties: ['openDirectory', 'createDirectory'],
        buttonLabel: 'Save screenshots here',
      })
      if (!result.canceled) {
        screenshots.choose(result.filePaths[0])
        publish()
      }
      return screenshots.folder
    }
    if (op === 'inventory') return inventory(opts.home, profile.repository.localPath)
    if (op === 'unlink') {
      if (busy()) throw Error('WORKSPACE_BUSY')
      links.remove(z.string().min(1).parse(input))
      publish()
      return true
    }
    if (op === 'lookup') return projects.lookup(z.string().min(1).max(2048).parse(input))
    if (op === 'connect') {
      if (busy() || selecting || state.draft || switching) throw Error('WORKSPACE_BUSY')
      switching = true
      publish()
      let next: Chrome | undefined
      try {
        if (edits.any) throw Error('WORKSPACE_BUSY')
        const project = await projects.open(z.uuid().parse(input))
        const navigate = async (target: Chrome) => {
          if (project.requestedUrl && target.page.url() !== project.requestedUrl) {
            await target.page.goto(project.requestedUrl)
            await target.connect()
          }
        }
        if (browser.preview === project.preview) {
          await open()
          await navigate(browser)
          main.hide()
          return true
        }
        const previewDir = project.preview.reference
          ? 'reference-' + project.preview.current.previewId
          : project.w.workspaceId
        next = new Chrome(project.w, project.preview, join(home, 'browser-profiles', previewDir))
        const capture = new Capture(next)
        const provider = opts.mock
          ? new Mock()
          : new Codex(capture.store, project.w.appRoot, project.profile.agent.model)
        const [status] = await Promise.all([
          provider.discover(),
          next.launch(project.w, project.preview.url),
        ])
        await navigate(next)
        if (closed || state.draft || co.busy) throw Error('WORKSPACE_BUSY')
        const conversation = await db.create(project.w.projectId, project.w.workspaceId)
        const coordinator = new Coordinator(
          db,
          conversation,
          capture,
          project.profile,
          provider,
          home,
          new Validator(capture, project.profile),
          publish,
        )
        const previous = browser
        cap.store.clear()
        editWindow.current?.hide()
        state.issue = ''
        state.bar = false
        w = project.w
        profile = project.profile
        excluded = project.excluded
        browser = next
        next = undefined
        session = conversation
        co = coordinator
        co.guidance.custom = prefs.custom
        cap = capture
        adapter = provider
        active = undefined
        native.clear()
        review = again = undefined
        initialChoice()
        if (!opts.smoke) await native.ignoreChrome(browser).catch(() => {})
        ready = status.localUseEligibility === 'eligible'
        availability.codex = readiness(status)
        watchClose(browser)
        browser.onGesture((s) => arm(false, s))
        await previous.close().catch(() => {})
        main.hide()
        await browser.page.bringToFront()
        return true
      } finally {
        await next?.close().catch(() => {})
        switching = false
        publish()
      }
    }
    if (op === 'tools' || op === 'refresh') {
      scanning ??= inspectTools(op === 'refresh').finally(() => {
        scanning = undefined
      })
      return scanning
    }
    if (op === 'save') {
      if (busy()) throw Error('WORKSPACE_BUSY')
      prefs = savePreferences(home, input)
      co.guidance.custom = prefs.custom
    } else if (op !== 'read') throw Error('Unsupported operation')
    return { prefs, rules }
  })
  ipcMain.handle('pointlet', async (event, input: unknown) => {
    const main = settingsWindow.current
    const win = [main, editWindow.current, activityWindow.current].find(
      (x) => x?.webContents === event.sender,
    )
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw Error('Unsupported caller')
    const cmd = action.parse(input)
    if (cmd.name === 'read') return view(win === main)
    if (submitting && cmd.name === 'apply') return view(win === main)
    try {
      if (!['conversation', 'activity'].includes(cmd.name)) state.issue = ''
      if (
        cmd.name === 'discard' ||
        cmd.name === 'dismiss' ||
        cmd.name === 'undo' ||
        cmd.name === 'deploy'
      )
        notice.close()
      switch (cmd.name) {
        case 'activity':
          if (win !== activityWindow.current) break
          setActivity(cmd.text === 'list' ? 'list' : cmd.text === 'wide' ? 'wide' : 'compact')
          break
        case 'conversation':
          if (cmd.key) active = edits.find(cmd.key)?.owner ?? active
          showMain('Conversation')
          break
        case 'dismiss':
          if (win === main) {
            win.hide()
            break
          }
          if (win === activityWindow.current) {
            if (edits.pending) edits.stop(edits.pending)
            setActivity('compact')
            break
          }
          if (state.draft) await dismissDraft()
          else if (review) keepReview(review)
          else {
            state.bottom = false
            win.hide()
          }
          break
        case 'permissions':
          await permissions()
          break
        case 'picker':
          if (!state.draft || cmd.key !== draftId()) throw Error('STALE_SOURCE')
          state.picker = cmd.text !== 'close'
          if (state.picker) refreshCatalog(cmd.text === 'refresh')
          break
        case 'choose': {
          if (!state.draft || busy() || cmd.key !== draftId()) throw Error('STALE_SOURCE')
          let picked = resolveChoice(catalog(), JSON.parse(cmd.text ?? ''))
          const provider = picked.provider
          if (provider !== 'claude' && provider !== 'codex') {
            const info = other[provider]
            const row = info?.catalog.find((x) => x.model === picked.model)
            if (info && row?.needsOptions) {
              const model = await readOptions(info, picked)
              if (!state.draft || busy() || cmd.key !== draftId() || info !== other[provider])
                throw Error('STALE_SOURCE')
              Object.assign(row, model)
              picked = defaultChoice(row)
            }
          }
          selectChoice(picked)
          writeFileSync(editorFile, JSON.stringify(choice), { mode: 0o600 })
          state.picker = false
          break
        }
        case 'pick-folder': {
          if (!state.draft || busy() || picking || cmd.key !== draftId()) break
          picking = true
          try {
            const result = await dialog.showOpenDialog(win, {
              properties: ['openDirectory'],
              buttonLabel: 'Use project folder',
            })
            if (!result.canceled && state.draft && cmd.key === draftId()) {
              const m = localMatch(result.filePaths[0])
              const dir = join(m.localPath!, m.appRoot)
              pickedFolder =
                !screenDraft &&
                (dir === co.cap.b.w.appRoot ||
                  dir === join(co.profile.repository.localPath, co.profile.frontend.appRoot))
                  ? undefined
                  : m
            }
          } catch {
            state.issue = 'INVALID_REPOSITORY'
          } finally {
            picking = false
            if (state.draft && cmd.key === draftId()) win.focus()
          }
          break
        }
        case 'visual':
        case 'suggestion':
        case 'folder':
        case 'github': {
          const pending = edits.pending
          if (!pending?.answer || pending.id !== cmd.key) break
          const m = pending.suggestion
          if (cmd.name === 'visual') pending.answer({ visual: true })
          else if (cmd.name === 'suggestion' && m) {
            if (m.localPath) {
              const match = localMatch(join(m.localPath, m.appRoot))
              if (
                match.localPath !== m.localPath ||
                match.appRoot !== m.appRoot ||
                (await repoName(match.localPath)) !== m.repo
              )
                throw Error('STALE_SOURCE')
              pending.answer({ manual: match })
            } else if (m.repo) pending.answer({ repo: m.repo })
          } else if (cmd.name === 'folder') {
            const result = await dialog.showOpenDialog(win, {
              properties: ['openDirectory'],
              buttonLabel: 'Use project folder',
            })
            if (!result.canceled) pending.answer({ manual: localMatch(result.filePaths[0]) })
          } else if (cmd.text?.trim()) pending.answer({ repo: cmd.text.trim() })
          break
        }
        case 'open':
          if (review?.rect) break
          if (review?.url && active) await views.open(review)
          else await open()
          break
        case 'adjust':
          if (busy()) break
          if (active || !browser.preview.url || adapter instanceof Codex) {
            settingsWindow.current?.hide()
            editWindow.current?.hide()
            state.bottom = false
            native.clear()
            if (review) keepReview(review)
            review = again = undefined
            active = undefined
            if (!browser.preview.url && !shortcut.paused) native.arm()
            break
          }
        case 'select':
        case 'keyboard':
          void arm(cmd.name === 'keyboard')
          break
        case 'toggle':
          toggle()
          break
        case 'shortcut':
          if (shortcut.paused) throw Error('SHORTCUT_CONFLICT')
          if (shortcut.set(cmd.text ?? '')) writeFileSync(file, shortcut.key, { mode: 0o600 })
          else state.issue = 'SHORTCUT_CONFLICT'
          break
        case 'model': {
          if (!(adapter instanceof Codex) || !state.draft || co.busy || cmd.key !== co.ctx?.contextId)
            throw Error('STALE_SOURCE')
          adapter.pick(cmd.text ?? '')
          profile.agent.model = adapter.selected
          break
        }
        case 'apply': {
          if (!state.draft || busy() || cmd.key !== draftId() || !cmd.text?.trim() || !usable())
            throw Error('STALE_SOURCE')
          if (picking) break
          if (!screenDraft && pickedFolder && co.ctx && adapter instanceof Codex) {
            const context = co.ctx
            submitting = true
            try {
              await browser.outline(null)
              screenDraft = await native.bindPreview(
                screen,
                browser,
                context,
                cap.store.local(context.capture.image.attachmentId),
              )
              cap.store.clear()
            } finally {
              submitting = false
            }
          }
          if (adapter instanceof Codex) {
            if (!choice) throw Error('PROVIDER_NOT_READY')
            const retry = again
            if (
              pickedFolder &&
              retry &&
              join(pickedFolder.localPath!, pickedFolder.appRoot) !==
                join(retry.owner.profile.repository.localPath, retry.owner.profile.frontend.appRoot)
            ) {
              // A folder switch starts a distinct edit of the original capture.
              // Give it an independent native token, so discarding one cannot unbind the other.
              if (screenDraft?.token) {
                const token = native.duplicate(screenDraft.token)
                screenDraft = { ...screenDraft, token }
              }
              again = undefined
            }
            const base = { text: cmd.text, choice, manual: pickedFolder, retry: again }
            const draft = screenDraft
            activityPoint = anchor
            activityMode = 'compact'
            if (draft) {
              native.hide()
              edits.enqueue({ ...base, draft })
            } else {
              const ctx = co.ctx,
                resolution = co.resolution
              if (!ctx || !resolution) throw Error('STALE_SOURCE')
              submitting = true
              try {
                await browser.outline(null)
                await browser.check(ctx.selection, false)
                const bytes = cap.store.local(ctx.capture.image.attachmentId)
                const evidence = submittedPage(
                  browser.page,
                  browser.handle.evaluate((bridge) => bridge.describe()),
                )
                edits.enqueue({
                  ...base,
                  managed: { ctx, resolution, bytes, url: website(browser.page.url()).url, evidence },
                })
              } finally {
                submitting = false
              }
            }
            if (activityPoint && edits.activity.items.length > 1)
              native.fly(activityPoint, screen.getDisplayNearestPoint(activityPoint).workArea)
            screenDraft = undefined
            again = undefined
            state.draft = state.bar = state.bottom = state.picker = false
            editWindow.current?.hide()
            cap.store.clear()
            break
          }
          submitting = true
          if (state.bar) bottom()
          try {
            const request = await co.request(cmd.text)
            await browser.outline(null)
            await co.submit(request)
            state.draft = false
          } finally {
            submitting = false
          }
          break
        }
        case 'screenshot':
        case 'inspect':
        case 'stop':
        case 'discard':
        case 'previous':
        case 'preview':
        case 'retry':
        case 'deploy': {
          const job = edits.find(cmd.key)
          if (!job || takingShot) break
          const prior = job.versions.at(-1)
          if (
            win === editWindow.current &&
            cmd.key === prior?.run?.req.changeRequestId &&
            prior !== review
          )
            break
          if (cmd.name === 'stop') {
            edits.stop(job)
            break
          }
          if (cmd.name === 'discard' || cmd.name === 'deploy' || cmd.name === 'previous') {
            await edits.change(job, cmd.name)
            break
          }
          if (!prior || job.changing || job.running || state.draft) break
          const r = prior.run!
          if (cmd.name === 'inspect') {
            setActivity('compact')
            await edits.inspect(job)
            break
          }
          if (cmd.name === 'screenshot') {
            if (!prior.rect || review !== prior) break
            takingShot = true
            publish()
            const position = prior.rect
            try {
              const file = await screenshots.save(prior, native, () => !closed && review === prior)
              if (!closed && review === prior) void notice.show(position, 'Screenshot saved', file)
            } catch (e) {
              if (!closed && review === prior)
                void notice.show(
                  position,
                  safeError(e) === 'SCREEN_CHANGED'
                    ? 'Page moved. Select again.'
                    : 'Can’t save. Choose a folder in Home.',
                )
            } finally {
              takingShot = false
            }
            break
          }
          if (cmd.name === 'preview') {
            await views.open(prior)
            break
          }
          setActivity('compact')
          if (prior.draft) await selectedScreen(prior.draft, prior)
          else if (r.context && prior.owner.cap.b === browser) {
            if (review) keepReview(review)
            await browser.page.bringToFront()
            await arm(false, browser.reselect(r.context.selection), prior)
          }
          break
        }
        case 'keep':
        case 'undo':
        case 'cancel': {
          if (adapter instanceof Codex) {
            const job = edits.find(cmd.key)
            if (cmd.name === 'cancel' && job) edits.stop(job)
            if (cmd.name === 'keep' && review && review.run?.req.changeRequestId === cmd.key)
              keepReview(review)
            break
          }
          if (!co.latest || co.latest.req.changeRequestId !== cmd.key) throw Error('STALE_SOURCE')
          await co[cmd.name](co.latest.req.changeRequestId)
          break
        }
        case 'export': {
          const path = join(home, 'reports')
          mkdirSync(path, { recursive: true, mode: 0o700 })
          const r = co.latest
          writeFileSync(
            join(path, Date.now() + '.json'),
            JSON.stringify(
              {
                schema: 1,
                workspace: w.workspaceId,
                base: w.headOid,
                session: session.sessionId,
                request: r?.req.changeRequestId,
                attempt: r?.attempt,
                checkpoint: r?.checkpoint?.checkpointId,
                status: r?.state,
                checks: r?.validation,
                undo: r?.undoValidation,
                capability: co.resolution?.confidence,
              },
              null,
              2,
            ),
            { mode: 0o600 },
          )
          state.issue = 'EXPORTED'
          break
        }
      }
    } catch (e) {
      state.issue = safeError(e)
    }
    publish()
    return view(win === main)
  })
  const shutdown = async () => {
    if (closed) return
    closed = true
    clearInterval(scheduled)
    powerMonitor.off('resume', resume)
    globalShortcut.unregisterAll()
    native.close()
    notice.close()
    await edits.close()
    if (co.busy && co.latest) await co.cancel(co.latest.req.changeRequestId).catch(() => {})
    if (adapter instanceof Codex) await adapter.cool()
    await co.done.catch(() => {})
    await views.close()
    await browser.close().catch(() => {})
    await preview.close()
    activityWindow.close()
    settingsWindow.close()
    editWindow.close()
    db.close()
    tray.destroy()
  }
  app.on('before-quit', (e) => {
    e.preventDefault()
    void shutdown().finally(() => app.exit())
  })
  app.on('second-instance', () => showMain())
  powerMonitor.on('suspend', () => {
    void browser.cancelSelection()
    browser.epoch++
    if (state.draft) void dismissDraft()
    else if (review?.rect) {
      native.clear()
      discardFrame(review)
    }
    edits.invalidate()
    publish()
  })
  if (opts.smoke) await Promise.all([settingsWindow.load(), editWindow.load()])
  if (!opts.smoke && adapter instanceof Codex) {
    labels.load(home)
    void labels.refresh(home)
    void additionalProviders()
  }
  const [info] = await Promise.all([adapter.discover(), idle ? undefined : launchPreview()])
  browser.onGesture((s) => arm(false, s))
  initialChoice()
  if (!opts.smoke && adapter instanceof Codex) {
    if (!idle) await native.ignoreChrome(browser).catch(() => {})
    native.start()
    void githubAccount().then((login) => {
      account = login
      publish()
    })
  }
  ready = info.localUseEligibility === 'eligible'
  availability.codex = readiness(info)
  if (!usable()) state.issue = 'PROVIDER_NOT_READY'
  if (!shortcut.set(key)) {
    state.issue = 'SHORTCUT_CONFLICT'
  }
  publish()
  console.log(
    'Pointlet',
    profile.name,
    shortcut.key,
    adapter instanceof Codex ? adapter.selected : 'mock',
    'hidden',
    !settingsWindow.current?.isVisible(),
  )
  return {
    view,
    get co() {
      return co
    },
    get cap() {
      return cap
    },
    get browser() {
      return browser
    },
    shortcut,
    get activity() {
      return activityWindow.get()
    },
    get prompt() {
      return editWindow.get()
    },
    get main() {
      return settingsWindow.get()
    },
    showMain,
    openLastDraft,
    shutdown,
    get issue() {
      return state.issue
    },
    get armed() {
      return state.armed
    },
  }
}
export type View = ReturnType<Desktop['view']>
