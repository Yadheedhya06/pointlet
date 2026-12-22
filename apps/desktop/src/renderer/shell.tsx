import { names, Logo } from './chooser'
import { useEffect, useState, useRef, type ReactNode } from 'react'
import type { View } from '../main/desktop'
import type { Preferences } from '../main/preferences'
import { Icon, Mark } from './icons'
import './shell.css'

type Tool = { name: string; plan: string; icon: string }
type Task = keyof Preferences['custom']
type Data = { prefs: Preferences; rules: Record<Task, string> }
type Lookup = Awaited<
  ReturnType<import('../../../../packages/workspaces/src/siteProject').SiteProjects['lookup']>
>
type Inventory = Awaited<
  ReturnType<typeof import('../../../../packages/agents/src/inventory').inventory>
>
export interface SettingsAPI {
  (op: 'screenshot-folder'): Promise<string>
  (op: 'inventory'): Promise<Inventory>
  (op: 'unlink', input: string): Promise<boolean>
  (op: 'lookup', input: string): Promise<Lookup>
  (op: 'connect', input: string): Promise<boolean>
  (op: 'read' | 'save', input?: Preferences): Promise<Data>
  (op: 'tools' | 'refresh'): Promise<Tool[]>
}
const menu = ['Home', 'Projects', 'Skills', 'Plugins', 'Upgrade', 'Settings'] as const
type Page = (typeof menu)[number] | 'Profile' | 'Conversation'
const tasks: Record<Task, string> = {
  layout: 'Layout and spacing',
  typography: 'Typography',
  responsive: 'Responsive design',
  visual: 'Color and contrast',
}
const hotkeys = ['Control+Shift+Space', 'Command+Shift+P', 'Alt+Shift+P', 'Control+Shift+E']
type Props = {
  v: View
  send: (action: string, value?: string) => Promise<void>
  errors: Record<string, string>
  children: ReactNode
}
function ToolLogo({ name }: { name: string }) {
  const provider = Object.entries(names).find(([, label]) => label === name)?.[0] as
    keyof typeof names | undefined
  return provider ? <Logo provider={provider} /> : <>{name.slice(0, 1)}</>
}
function Gesture() {
  return (
    <span className="gesture">
      <kbd>S</kbd>
      <span>+</span>
      <kbd>
        <Icon name="mouse" size={15} />
        Left click
      </kbd>
    </span>
  )
}
function Dot({ active }: { active: boolean }) {
  return <i aria-hidden="true" className={active ? 'dot active' : 'dot'} />
}
function FindSite({ v }: { v: View }) {
  const [url, input] = useState('')
  const [results, set] = useState<Lookup>()
  const [pending, wait] = useState(false)
  const [notice, tell] = useState('')
  const busy = pending || v.busy || v.switching
  async function search() {
    wait(true)
    set(undefined)
    tell('')
    try {
      const matches = await window.pointlet.settings('lookup', url)
      set(matches)
      if (!matches.matches.length)
        tell('No matching folder found. Check the address and whether the server is running.')
    } catch {
      tell('Enter a website address or localhost with a port.')
    } finally {
      wait(false)
    }
  }
  async function connect(key: string) {
    wait(true)
    tell('')
    try {
      await window.pointlet.settings('connect', key)
      set(undefined)
      input('')
    } catch {
      set(undefined)
      tell(
        'Couldn’t open this project. Check the website and your repository access, then search again.',
      )
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <h2>Find website</h2>
      <div className="group">
        <form
          className="row website"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy) void search()
          }}
        >
          <input
            aria-label="Website address"
            className="stretch"
            placeholder="Website address or localhost:3000"
            disabled={busy}
            value={url}
            onChange={(e) => {
              input(e.target.value)
              set(undefined)
              tell('')
            }}
          />
          <button className="primary" disabled={busy || !url.trim()}>
            {pending ? 'Working…' : 'Find project'}
          </button>
        </form>
        {results?.matches.map((m) => (
          <div className="row website" key={m.key}>
            <div className="stretch">
              <b>{m.repo || m.reason}</b>
              <small>
                {m.folder || 'GitHub'}, {m.reason}
              </small>
            </div>
            <button disabled={busy || v.draft} onClick={() => void connect(m.key)}>
              {m.download
                ? 'Clone and open'
                : m.reason === 'Connected preview'
                  ? 'Open preview'
                  : 'Use folder'}
            </button>
          </div>
        ))}
      </div>
      <p className="hint" role="status">
        {notice ||
          (v.draft
            ? 'Dismiss the current selection before switching projects.'
            : results?.matches.length
              ? 'Choose the matching project. Changes stay in its isolated draft.'
              : 'Local addresses use the running server. Public sites use local project files and your connected GitHub repositories.')}
        {results?.github === 'unavailable' ? ' GitHub was unavailable.' : ''}
      </p>
      {v.reference && !!v.primaryUrl && (
        <button
          className="plain"
          disabled={busy || v.draft}
          onClick={async () => {
            const r = await window.pointlet.settings('lookup', v.primaryUrl)
            await connect(r.matches[0].key)
          }}
        >
          Return to local preview
        </button>
      )}
    </>
  )
}
function LocalList({ kind }: { kind: 'skills' | 'plugins' }) {
  const [data, load] = useState<Inventory>(),
    [query, search] = useState(''),
    [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void window.pointlet.settings('inventory').then(
      (result) => {
        if (active) load(result)
      },
      () => {
        if (active) setFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [kind])
  const items = data?.[kind].filter((x) =>
    [x.name, x.source, x.provider].join(' ').toLowerCase().includes(query.toLowerCase().trim()),
  )
  return (
    <>
      <h2>
        UI &amp; UX {kind}
        {items ? ' · ' + items.length : ''}
      </h2>
      <input
        className="extensionSearch"
        aria-label={'Search ' + kind}
        placeholder={'Search ' + kind + ' or providers'}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="group extensionList">
        {items?.map((x, i) => (
          <div key={x.provider + x.name + i} className="row">
            <span className="stretch">
              {x.name}
              <small>
                {x.source}
                {!x.active ? ', Cached' : ''}
              </small>
            </span>
            <span className="muted">{x.provider}</span>
          </div>
        ))}
        {!items?.length && (
          <div className="row">
            {failed
              ? 'Couldn’t read local installations.'
              : data
                ? data[kind].length
                  ? 'No matches'
                  : 'No local UI or UX ' + kind + ' found.'
                : 'Reading local installations…'}
          </div>
        )}
      </div>
      <p className="hint">
        Matched on your Mac using names, descriptions and tags. Provider permissions still apply.
      </p>
    </>
  )
}
export function Shell({ v, send, errors, children }: Props) {
  const [page, go] = useState<Page>('Home')
  const [data, setData] = useState<Data>()
  const [tools, setTools] = useState<Tool[]>([])
  const [scanning, scan] = useState(false)
  const [task, pick] = useState<Task>('layout')
  const [notice, setNotice] = useState('')
  const [noticeTone, setNoticeTone] = useState<'ok' | 'warn' | 'danger'>('warn')
  function tell(message: string, tone: 'ok' | 'warn' | 'danger' = 'warn') {
    setNotice(message)
    setNoticeTone(tone)
  }
  const [saving, saveBusy] = useState(false)
  const scroller = useRef<HTMLElement>(null)
  const settings = window.pointlet.settings
  async function refresh(manual = false) {
    scan(true)
    try {
      setTools(await settings(manual ? 'refresh' : 'tools'))
    } catch {
      tell('Couldn’t check installed tools. Reopen Pointlet and try again.', 'danger')
    } finally {
      scan(false)
    }
  }
  useEffect(() => {
    if (!v.route.serial) return
    go(v.route.page)
    void settings('read').then(setData, () =>
      tell('Couldn’t load settings. Reopen Pointlet to retry.', 'danger'),
    )
    if (v.live && v.route.page === 'Home') void refresh()
  }, [v.route.serial])
  useEffect(() => {
    if (v.live && page === 'Home' && !tools.length && v.route.page === 'Conversation') void refresh()
    scroller.current?.scrollTo(0, 0)
    tell('')
  }, [page])
  async function save(prefs: Preferences) {
    saveBusy(true)
    try {
      setData(await settings('save', prefs))
      tell('Saved on this Mac.', 'ok')
    } catch {
      tell('Couldn’t save. Check your text and wait for any active edit to finish.', 'danger')
    } finally {
      saveBusy(false)
    }
  }
  const current = page === 'Conversation' ? 'Projects' : page
  const profileName = data?.prefs.name ?? ''
  const link = (where: (typeof menu)[number]) => (
    <button
      key={where}
      data-page={where}
      aria-current={current === where ? 'page' : undefined}
      onClick={() => go(where)}
    >
      <Icon name={where} />
      {where}
    </button>
  )
  const gesture = (
    <button className="row" onClick={() => go('Settings')}>
      <Icon name="keyboard" />
      <span className="stretch">Shortcut</span>
      <Gesture />
      <Icon name="next" size={15} />
    </button>
  )
  const account = (
    <button type="button" className="row" onClick={() => go('Upgrade')}>
      <Icon name="account" />
      <span className="stretch">Account tier</span>Basic
      <Icon name="next" size={15} />
    </button>
  )
  const project = (
    <div className="row projectRow">
      <button
        className="projectTitle stretch"
        onClick={() => go(page === 'Projects' ? 'Conversation' : 'Projects')}
      >
        <span className="folder">
          <Icon name="Projects" size={23} />
        </span>
        <span>
          <b>{v.project}</b>
          <small>
            {v.connected ? v.preview.replace(/^https?:\/\//, '').replace(/\/$/, '') : 'Preview closed'}
          </small>
        </span>
      </button>
      {!v.review && (
        <button data-action="open" onClick={() => send('open')}>
          Open preview
        </button>
      )}
    </div>
  )
  const editorDisabled = saving || v.busy
  const status = v.paused
    ? 'Shortcuts paused'
    : v.conflict
      ? 'Shortcut unavailable'
      : !v.connected && !v.background
        ? 'Preview closed'
        : !v.ready
          ? 'Agent unavailable'
          : v.busy
            ? 'Editing preview'
            : 'Running in background'
  const agents = v.live
    ? [
        ...Object.entries(names)
          .filter(([id]) => v.availability[id as keyof typeof names] !== 'Not installed')
          .map(([id, name]) => ({
            name,
            plan: id === 'codex' ? v.plan : (tools.find((t) => t.name === name)?.plan ?? ''),
            icon: tools.find((t) => t.name === name)?.icon,
            status: v.availability[id as keyof typeof names],
          })),
        ...tools
          .filter((t) => !Object.values(names).includes(t.name))
          .map((t) => ({ ...t, status: 'Detected' })),
      ]
    : [{ name: 'Local simulation', plan: '', icon: '', status: 'In use' }]
  const issue = ['EXPORTED', 'SHORTCUT_CONFLICT', 'PREVIEW_NOT_CONNECTED'].includes(v.issue)
    ? errors[v.issue]
    : ''
  return (
    <main id="session" data-id={v.session} className="shell">
      <aside>
        <div className="brand">
          <Mark />
          pointlet
        </div>
        <nav aria-label="Pointlet">{menu.slice(0, -1).map(link)}</nav>
        <nav aria-label="Preferences">{link('Settings')}</nav>
        <div className="background" role="status">
          <Dot active={!v.paused && !v.conflict && v.ready && (v.background || v.connected)} />
          {status}
        </div>
      </aside>
      <article ref={scroller}>
        <div className="toolbar">
          {page === 'Conversation' && (
            <button className="plain" aria-label="Back to projects" onClick={() => go('Projects')}>
              <Icon name="back" />
            </button>
          )}
          <h1>{page}</h1>
          <button
            className="avatar"
            aria-label="Profile"
            title={profileName || 'Local profile'}
            onClick={() => go('Profile')}
          >
            {profileName ? (
              Array.from(profileName)[0].toLocaleUpperCase()
            ) : (
              <Icon name="person" size={20} />
            )}
          </button>
        </div>
        <div className="content">
          {!data && !notice && (page === 'Profile' || page === 'Skills') && (
            <div className="group" aria-label="Loading settings">
              <div className="skeleton" />
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          )}
          {page === 'Home' && (
            <>
              <p className="homeInstruction">
                Hold <Gesture /> and drag in any window to select.
              </p>
              <div className="group">
                {account}
                {gesture}
                <button
                  className="row"
                  data-action="screenshot-folder"
                  title={v.screenshotFolder}
                  onClick={() =>
                    void settings('screenshot-folder').catch(() =>
                      tell('Choose a folder you can save to.'),
                    )
                  }
                >
                  <Icon name="capture" />
                  <span className="stretch">Screenshots</span>
                  <span className="shotPath">
                    <bdi>{v.screenshotFolder.replace(/^\/Users\/[^/]+\//, '~/')}</bdi>
                  </span>
                  <Icon name="next" size={15} />
                </button>
              </div>
              {v.hasProject && (
                <>
                  <h2>Connected project</h2>
                  <div className="group">{project}</div>
                </>
              )}
              <div className="groupHeading">
                <h2>AI tools on this Mac</h2>
                {v.live && (
                  <button
                    className="plain"
                    aria-label="Refresh AI tools"
                    title="Refresh AI tools"
                    aria-busy={scanning}
                    disabled={scanning || v.busy}
                    onClick={() => refresh(true)}
                  >
                    <Icon name="refresh" size={16} />
                  </button>
                )}
              </div>
              <div className="group" aria-live="polite">
                {agents.map((tool, i) => (
                  <div className="row tool" key={tool.name}>
                    {tool.icon ? (
                      <img src={tool.icon} alt="" />
                    ) : (
                      <span className="toolFallback">
                        <ToolLogo name={tool.name} />
                      </span>
                    )}
                    <b className="stretch">{tool.name}</b>
                    <span className="plan">{tool.plan || (!i && !v.live ? 'No account used' : '')}</span>
                    <span className="connection" data-status={tool.status}>
                      {tool.name === v.provider.split(' · ')[0] && v.ready ? (
                        <>
                          <Dot active={true} />
                          In use
                        </>
                      ) : tool.status === 'Ready' ? (
                        'Available'
                      ) : (
                        tool.status
                      )}
                    </span>
                  </div>
                ))}
              </div>
              <p className="hint">
                {scanning
                  ? 'Checking local tools…'
                  : !v.live
                    ? 'Edits run locally with a simulated response.'
                    : !v.ready
                      ? 'Check your agent sign-in, then refresh AI tools.'
                      : 'Your editor receives the selection and available page views when you submit.'}
              </p>
            </>
          )}
          {page === 'Projects' && (
            <>
              {v.hasProject && (
                <div className="group">
                  {project}
                  <button className="row" onClick={() => go('Conversation')}>
                    <Icon name="history" />
                    <span className="stretch">Conversation and history</span>
                    {v.history.length}
                    <Icon name="next" size={15} />
                  </button>
                </div>
              )}
              <h2>Connected sources</h2>
              <div className="group">
                <div className="row">
                  <span className="stretch">GitHub</span>
                  {v.github ? '@' + v.github : 'Not connected'}
                </div>
                {v.projects.map((m) => (
                  <div className="row projectLink" key={m.key}>
                    <span className="stretch">
                      {m.key}
                      <small>
                        {m.localPath + (m.appRoot === '.' ? '' : '/' + m.appRoot)}
                        {m.repo ? ', ' + m.repo : ''}
                      </small>
                    </span>
                    <button
                      disabled={v.busy}
                      onClick={() =>
                        void settings('unlink', m.key).catch(() =>
                          tell('Couldn’t unlink this project.', 'danger'),
                        )
                      }
                    >
                      Unlink
                    </button>
                  </div>
                ))}
              </div>
              <FindSite v={v} />
              {v.hasProject && (
                <>
                  <h2>Local workspace</h2>
                  <div className="group">
                    <div className="row">
                      Source
                      <span className="value">
                        {v.reference
                          ? 'Website reference'
                          : v.framework === 'custom'
                            ? 'Static site'
                            : 'React and Vite'}
                      </span>
                    </div>
                    <div className="row">
                      Base revision<code className="value">{v.base?.slice(0, 8) ?? 'Unavailable'}</code>
                    </div>
                    <details className="rowDetail">
                      <summary>Isolated working folder</summary>
                      <p className="data">{v.workspace}</p>
                    </details>
                  </div>
                  <p className="hint">
                    {v.excluded ? 'Uncommitted edits in the original project were excluded. ' : ''}Keep
                    or click away to compare edits on the page. Open Changes to review, deploy or discard
                    each one. Reloading the page clears its previews.
                  </p>
                </>
              )}
            </>
          )}
          {page === 'Conversation' && children}
          {page === 'Settings' && (
            <>
              <div className="group">
                <div className="row">
                  <span className="stretch">Select on screen</span>
                  <Gesture />
                </div>
                <label className="row">
                  Global shortcut
                  <select
                    aria-label="Global shortcut"
                    value={v.shortcut}
                    disabled={v.paused}
                    onChange={(e) => send('shortcut', e.target.value)}
                  >
                    {!v.shortcut && <option value="">Choose shortcut</option>}
                    {hotkeys.map((k) => (
                      <option key={k} value={k}>
                        {k.split('+').join(' + ')}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="row">
                  <span className="stretch">Selection shortcuts</span>
                  <button data-action="toggle" onClick={() => send('toggle')}>
                    {v.paused ? 'Resume shortcuts' : 'Pause shortcuts'}
                  </button>
                </div>
              </div>
              <p className="hint">
                Hold S and click or drag across one window. Press Enter to send. Click outside the bar or
                press Escape to dismiss. Outside the connected preview, Pointlet captures the selected
                pixels as shown. Avoid selecting private information.
              </p>
              {v.live && (
                <div className="group">
                  <div className="row">
                    <span className="stretch">Screen capture and Accessibility</span>
                    {v.permissions.screen && v.permissions.accessibility ? (
                      <span className="enabled">
                        <Dot active={true} /> Enabled
                      </span>
                    ) : (
                      <button onClick={() => void send('permissions')}>Open Settings</button>
                    )}
                  </div>
                </div>
              )}
              <h2>Keyboard access</h2>
              <div className="group">
                <button
                  className="row"
                  data-action="keyboard"
                  disabled={v.busy || v.paused}
                  onClick={() => send('keyboard')}
                >
                  <Icon name="keyboard" />
                  Select with keyboard
                  <span className="value">
                    <Icon name="next" size={16} />
                  </span>
                </button>
              </div>
              <h2>Diagnostics</h2>
              <div className="group">
                <div className="row">
                  <span className="stretch">Local report</span>
                  <button data-action="export" onClick={() => send('export')}>
                    Export redacted report
                  </button>
                </div>
              </div>
              <p className="hint">
                Close this window to keep Pointlet in the menu bar. Choose Quit Pointlet there to stop
                it.
              </p>
            </>
          )}
          {page === 'Profile' && data && (
            <>
              <form
                className="group"
                onSubmit={(e) => {
                  e.preventDefault()
                  void save({ ...data.prefs, name: String(new FormData(e.currentTarget).get('name')) })
                }}
              >
                <label className="row">
                  Display name
                  <input
                    name="name"
                    aria-label="Display name"
                    defaultValue={profileName}
                    maxLength={40}
                    placeholder="Local profile"
                  />
                </label>
                {account}
                <div className="row">
                  <span className="stretch">This profile stays on your Mac.</span>
                  <button className="primary" disabled={editorDisabled} type="submit">
                    Save profile
                  </button>
                </div>
              </form>
            </>
          )}
          {page === 'Skills' && data && (
            <>
              <LocalList kind="skills" />
              <h2>Pointlet skills</h2>
              <p className="lead">Choose a skill to see its instructions or add your own.</p>
              <div className="group">
                {(Object.keys(tasks) as Task[]).map((key) => (
                  <button
                    key={key}
                    className="row"
                    aria-pressed={key === task}
                    onClick={() => {
                      pick(key)
                      tell('')
                    }}
                  >
                    <span className="stretch">{tasks[key]}</span>
                    <span className="muted">{data.prefs.custom[key] ? 'Customized' : 'Built in'}</span>
                    {task === key ? <Icon name="check" size={15} /> : <Icon name="next" size={15} />}
                  </button>
                ))}
              </div>
              <h2>{tasks[task]}</h2>
              <p>{data.rules[task]}</p>
              <form
                className="skillForm"
                key={task}
                onSubmit={(e) => {
                  e.preventDefault()
                  const custom = { ...data.prefs.custom }
                  const text = String(new FormData(e.currentTarget).get('guidance')).trim()
                  if (text) custom[task] = text
                  else delete custom[task]
                  void save({ ...data.prefs, custom })
                }}
              >
                <label>
                  Your instructions
                  <textarea
                    aria-label="Your instructions"
                    name="guidance"
                    maxLength={500}
                    defaultValue={data.prefs.custom[task] ?? ''}
                    placeholder="Add a design preference for this skill"
                  />
                </label>
                <div className="formButtons">
                  <small>
                    Your editor receives your preferences with each request. Clear the field and save to
                    remove.
                  </small>
                  <button className="primary" type="submit" disabled={editorDisabled}>
                    Save
                  </button>
                </div>
              </form>
            </>
          )}
          {page === 'Plugins' && (
            <>
              <LocalList kind="plugins" />
              <h2>Pointlet integrations</h2>
              <div className="group">
                <div className="row">
                  <Icon name="browser" />
                  <span className="stretch">Chrome preview</span>
                  {v.connected ? 'Connected' : 'On demand'}
                </div>
                <div className="row">
                  <Icon name="code" />
                  <span className="stretch">
                    {v.reference
                      ? 'Website reference'
                      : v.framework === 'custom'
                        ? 'Static site'
                        : 'React and Vite'}{' '}
                    source mapping
                  </span>
                  Built in
                </div>
                <div className="row">
                  <Icon name="Skills" />
                  <span className="stretch">
                    {v.live ? v.provider.split(' · ')[0] : 'Local simulation'}
                  </span>
                  {v.ready ? v.model || 'Ready' : 'Unavailable'}
                </div>
              </div>
              <p className="hint">
                These integrations run with the connected project. Other tools detected on your Mac have
                no access to your selections.
              </p>
              <button onClick={() => go('Projects')}>View project</button>
            </>
          )}
          {page === 'Upgrade' && (
            <>
              <div className="group">
                <div className="row">
                  <Icon name="account" />
                  <b className="stretch">Basic</b>Current tier
                </div>
              </div>
              <h2>Included on this Mac</h2>
              <div className="group">
                {[
                  'Background selection and capture',
                  'Isolated project preview',
                  'Full-screen screenshots with the Pointlet watermark',
                  'Custom UI skills',
                  'Change history and preview versions',
                ].map((title) => (
                  <div className="row" key={title}>
                    <Icon name="check" size={16} />
                    {title}
                  </div>
                ))}
              </div>
              <p className="hint">
                An upgrade to save screenshots without the watermark is planned. Basic is the only tier
                available today.
              </p>
            </>
          )}
          {(notice || issue) && (
            <p
              role="status"
              className="notice"
              data-tone={notice ? noticeTone : v.issue === 'EXPORTED' ? 'ok' : 'warn'}
            >
              {notice || issue}
            </p>
          )}
        </div>
      </article>
    </main>
  )
}
