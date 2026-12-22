import { Icon } from './icons'
import { Chooser, Activity, Progress, names } from './chooser'
import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import type { View } from '../main/desktop'
import './ui.css'
import { Shell, type SettingsAPI } from './shell'
declare global {
  interface Window {
    pointlet: {
      settings: SettingsAPI
      send: (action: string, text?: string, key?: string) => Promise<View>
      listen: (cb: () => void) => void
    }
  }
}
const api = window.pointlet,
  activity = location.hash === '#activity',
  small = activity || location.hash === '#prompt'
if (small) document.body.classList.add('isPrompt')
const states: Record<string, string> = {
  preparing: 'Connecting to the agent…',
  running: 'Updating the selected section…',
  reconciling: 'Refreshing preview…',
  validating: 'Checking the updated preview…',
  'ready-to-review': 'Ready to review',
  accepted: 'Saved to your draft',
  undoing: 'Restoring your draft…',
  undone: 'Change undone',
  cancelled: 'Change stopped',
  cancelling: 'Stopping…',
  failed: 'Change needs attention',
  'recovery-required': 'Recovery required',
}
const errors: Record<string, string> = {
  EDIT_OVERLAP: 'These edits overlap. Revert the later change first.',
  REFRESH_FAILED: 'The preview could not reload. Check the project and try again.',
  PROVIDER_APPROVAL_REQUIRED: 'The agent paused for permission. Nothing was deployed.',
  SELECTION_INVALID: 'Could not read this area. Hold S and drag around an item, list or section.',
  CONTEXT_TOO_LARGE: 'Select a smaller area or reset browser zoom.',
  SOURCE_AMBIGUOUS: 'Select one item, a complete list or the full section.',
  COPY_SELECTION_REQUIRED:
    'Select one complete, standalone line of text. Shared or dynamic text can’t be edited here.',
  COPY_INSTRUCTION_REQUIRED:
    'Select one text item. Try “Remove this line” or type Change this text to "New wording".',
  INVALID_PROPOSAL: 'The response did not match the permitted change. No edit was applied.',
  GRID_SELECTION_REQUIRED: 'Hold S and drag around the full section, including the text and list.',
  GRID_SIZE_MISMATCH: 'Choose a grid that fits every item in the list.',
  GRID_VIEWPORT_TOO_SMALL: 'Widen the preview to at least 1001 px, then select the section again.',
  STALE_SOURCE: 'Source changed. Select again.',
  CAPTURE_UNSTABLE: 'The page moved. Select again.',
  DOCUMENT_CHANGED: 'This page changed. Select again.',
  SCOPE_EXPANSION_REQUIRED: 'Choose one instance and a local style change.',
  SHORTCUT_CONFLICT: 'Shortcut unavailable. Choose another in Pointlet.',
  WORKSPACE_BUSY: 'Another change is still active.',
  NO_SOURCE_CHANGE: 'No source changed. Try a different instruction.',
  PROVIDER_NOT_READY: 'Check your agent connection and model.',
  SCREEN_PERMISSION: 'Allow screen recording in Settings.',
  ACCESSIBILITY_PERMISSION: 'Allow Accessibility in Settings.',
  SCREEN_CHANGED: 'Window changed. Select again.',
  ONE_WINDOW: 'Select an area on one display.',
  PROJECT_NOT_FOUND: 'Project not found. Creating a preview…',
  PROJECT_SUGGESTION: 'Is this the right project?',

  INVALID_REPOSITORY: 'Choose a Git folder or a writable GitHub repository.',
  SELECTION_EXPIRED: 'Selection expired. Select again.',
  PROVIDER_RATE_LIMIT: 'Agent usage limit reached. Try again later.',
  PROVIDER_OUTCOME_UNKNOWN: 'Connection lost. Inspect the draft before retrying.',
  PREVIEW_UNAVAILABLE: 'Couldn’t render this page locally.',
  PREVIEW_HIDDEN: 'Return to your selected window.',
  PREVIEW_MOVED: 'Couldn’t match the selection.',
  DEPLOY_UNAVAILABLE: 'Check the GitHub link and push access.',
  DEPLOY_CONFLICT: 'The reviewed files changed. Select again.',
  DEPLOY_FILE_CHANGED: 'Someone updated this file on GitHub.',
  DEPLOY_FAILED: 'Check the branch on GitHub before retrying.',
  DEPLOY_SENT: 'Change applied to project',
  PREVIEW_NOT_CONNECTED: 'Open the connected product again.',
  VALIDATION_FAILED: 'Checks failed. Inspect the change or undo it.',
  UNDO_CONFLICT: 'A later edit overlaps this change. Your edits were preserved.',
  EXPORTED: 'Saved a local report in Pointlet’s reports folder.',
  CHECK_FAILED: 'Could not complete this step. Check the preview and select again.',
  CANCELLED: 'Stopped',
  CANCELLED_WITH_PARTIAL_CHANGE: 'Stopped before the edit finished.',
}
function App() {
  const [v, set] = useState<View>(),
    [text, write] = useState(''),
    [blocked, setBlocked] = useState(false),
    submitting = useRef(false),
    input = useRef<HTMLTextAreaElement>(null)
  const send = async (action: string, value?: string, key?: string) => {
    const next = await api.send(action, value, key)
    set(next)
    if ((action === 'apply' && !next.issue) || (action === 'dismiss' && next.live)) write('')
  }
  useEffect(() => {
    const read = () => void send('read')
    api.listen(read)
    read()
    window.addEventListener('keydown', (e) => {
      if (small && e.key === 'Escape') void send('dismiss')
    })
  }, [])
  useEffect(() => {
    setBlocked(false)
    if (v?.draft && small && !activity) input.current?.focus()
    if (small && v?.live && !v.draft) write('')
  }, [v?.draft, v?.draftId])
  if (!v) return small ? null : <main>Preparing Pointlet…</main>
  if (activity) return <Activity v={v} send={send} errors={errors} />
  const r = v.run,
    c = v.context,
    canSend = v.live || v.resolution?.confidence === 'verified',
    selected = v.resolution?.candidates.find((x) => x.id === v.resolution?.selectedCandidateId),
    span = selected?.targets[0],
    measured = r?.validation?.checks.find((x) => x.kind === 'visual' && x.status === 'passed')
  const issue = v.issue || (!v.draft && r?.issue) || ''
  const disabled =
    !text.trim() ||
    !canSend ||
    !v.ready ||
    v.busy ||
    (!!v.issue && ['STALE_SOURCE', 'CAPTURE_UNSTABLE', 'DOCUMENT_CHANGED'].includes(v.issue))
  const apply = () => {
    if (submitting.current) return
    if (disabled) {
      setBlocked(true)
      return
    }
    setBlocked(false)
    submitting.current = true
    void send('apply', text, v.draftId).finally(() => {
      submitting.current = false
    })
  }
  const action = (name: string, title: string, primary = false) => (
    <button
      data-action={name}
      className={primary ? 'primary' : ''}
      onClick={() => send(name, undefined, r?.req.changeRequestId)}
    >
      {title}
    </button>
  )
  const label = v.draft
    ? c?.selection.kind === 'element' &&
      c.dom[0]?.accessibleName?.length &&
      c.dom[0].accessibleName.length <= 60
      ? c.dom[0].accessibleName
      : c?.selection.label
    : r
      ? r.req.scope.mode === 'workspace' && r.state === 'ready-to-review'
        ? r.diff
          ? 'Agent finished'
          : 'Agent replied'
        : r.state === 'running' && r.previewAt
          ? 'Preview updated · Still working'
          : r.issue === 'PROVIDER_APPROVAL_REQUIRED'
            ? 'Permission needed'
            : states[r.state]
      : v.armed
        ? 'Select an element'
        : 'Change your product'
  if (small && v.bottom) return <Progress key={v.draftId} v={v} send={send} errors={errors} />
  if (small && v.bar && v.draft) {
    const reason = issue
      ? (errors[issue] ?? issue)
      : !canSend
        ? blocked
          ? 'Not sent. Hold S and redraw around one item, a full list or one section. Your text stays here.'
          : 'Select one item, a complete list or one full section. Your text stays here.'
        : !v.ready
          ? 'The agent is unavailable. Check the connection in Pointlet.'
          : ''
    const title = (c?.dom[0]?.accessibleName || c?.selection.label || 'Selection').slice(0, 60)
    const provider = v.provider
    return (
      <div className="composer" role="dialog" aria-label={'Edit ' + title}>
        <div className="bar">
          <textarea
            ref={input}
            aria-label="Change request"
            rows={1}
            maxLength={v.live ? undefined : 1800}
            value={text}
            placeholder={
              blocked && !text.trim() ? 'Type a change before sending' : 'What would you like to change?'
            }
            onChange={(e) => {
              setBlocked(false)
              write(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey) {
                e.preventDefault()
                apply()
              }
            }}
          />
          <button
            className="projectPicker"
            data-action="pick-folder"
            data-linked={!!v.folder}
            aria-label={v.folder ? 'Change project folder' : 'Choose project folder'}
            title={
              v.folder
                ? 'Change project · ' + v.folder
                : 'Choose a project folder or press Enter for a preview'
            }
            onClick={() =>
              void send('pick-folder', undefined, v.draftId).finally(() => input.current?.focus())
            }
          >
            <Icon name="Projects" size={20} />
          </button>
          <Chooser v={v} send={send} focus={() => input.current?.focus()} />
          <kbd aria-hidden="true" className="enterHint">
            ↵
          </kbd>
        </div>
        {reason && (
          <div className="barMessage" role="alert">
            {blocked && canSend ? 'Not sent. ' : ''}
            {reason}
          </div>
        )}
      </div>
    )
  }
  const panel = (
    <section className="panel">
      <header>
        <b>
          <span className="mark">◎</span> {v.project}
        </b>
        <div>
          {small && (
            <button className="link" data-action="conversation" onClick={() => send('conversation')}>
              Conversation
            </button>
          )}
          {small && (
            <button className="dismiss" aria-label="Close" onClick={() => send('dismiss')}>
              ×
            </button>
          )}
        </div>
      </header>
      <div className="target">
        {v.previewImage && <img src={v.previewImage} alt="Selection" />}
        {v.after && r?.state !== 'undone' && <img src={v.after} alt="Updated preview" />}
        <div>
          <h2 aria-live="polite">{label}</h2>
          <small>
            {v.draft
              ? v.live
                ? 'Codex will use the selected area and project folder'
                : canSend
                  ? v.gapOnly
                    ? 'Only this element’s CSS gap'
                    : 'Only this instance'
                  : 'Inspection only'
              : v.provider}
          </small>
          {v.draft && span && (
            <div>
              <small title={span.path}>
                {span.path.split('/').at(-1)} · line {span.startLineOneBased}
              </small>
            </div>
          )}
        </div>
      </div>
      {!v.draft && measured && (r?.state === 'ready-to-review' || r?.state === 'accepted') && (
        <strong className="measurement">{measured.summary}</strong>
      )}
      {issue && (
        <p className="issue" role="alert">
          {issue === 'VALIDATION_FAILED' &&
          r?.afterView?.image &&
          r.afterView.image === r.beforeView?.image
            ? 'The source changed, but this area looks the same. Undo and try a different change.'
            : (errors[issue] ?? issue)}
        </p>
      )}
      {v.draft ? (
        <>
          {!canSend && <p>{v.resolution?.reasons[0]}</p>}
          {canSend && (
            <textarea
              ref={input}
              aria-label="Change request"
              placeholder={v.gapOnly ? 'Increase gap to 12px' : 'What would you like to change?'}
              maxLength={v.live ? undefined : 1800}
              value={text}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.metaKey) {
                  e.preventDefault()
                  apply()
                }
              }}
            />
          )}
          <div className="actions">
            <small className="data">{v.provider}</small>
            {action('select', 'Reselect')}
            {canSend && (
              <button data-action="apply" className="primary" disabled={disabled} onClick={apply}>
                Apply <kbd>⌘↵</kbd>
              </button>
            )}
          </div>
          {canSend && (
            <small>
              Apply sends this crop and selected context to{' '}
              {v.provider.startsWith('Mock') ? 'the local simulation' : v.provider}.
            </small>
          )}
        </>
      ) : (
        <>
          {r && <p>{r.req.instruction}</p>}
          {v.visual ? (
            <p>Preview only. Link the project to deploy.</p>
          ) : (
            v.reference && (
              <p>
                {v.localAvailable
                  ? 'The local preview opens after an edit.'
                  : 'Changes stay in the local draft. This website won’t update.'}
              </p>
            )
          )}
          {r?.agentMessage && <p className="reply">{r.agentMessage}</p>}
          {r?.sentPrompt && (
            <details>
              <summary>Request to agent</summary>
              <pre>{r.sentPrompt}</pre>
            </details>
          )}
          <div className="actions">
            {v.busy ? (
              r?.state !== 'undoing' && action('cancel', 'Stop')
            ) : (
              <>
                {!v.live &&
                  !!(r?.owned || r?.agentPaths?.length) &&
                  r?.diff &&
                  r.state !== 'undone' &&
                  action('undo', 'Undo')}
                {v.canRetry && r?.state === 'ready-to-review'
                  ? action('retry', 'Retry')
                  : action('adjust', 'Select again')}
                {r?.state === 'ready-to-review' &&
                  r.diff &&
                  (r.req.scope.mode !== 'workspace'
                    ? action('keep', 'Keep change', true)
                    : v.deployable && action('deploy', 'Deploy', true))}
              </>
            )}
          </div>
        </>
      )}
      {c && (
        <details>
          <summary>Details, {v.resolution?.confidence}</summary>
          <p>Session {v.session}</p>
          {v.previewImage && <img className="large" src={v.previewImage} alt="Selected region" />}
          {v.after && <img className="large" src={v.after} alt="Result before Undo" />}
          {!v.previewImage && <p>Image no longer retained</p>}
          <pre>
            {JSON.stringify(
              {
                resolution: v.resolution,
                selection: c.selection,
                capture: c.capture,
                owners: c.owners,
                dom: c.dom,
                styles: c.styles,
                budget: c.budget,
                checks: r?.validation,
                checkpoint: r?.checkpoint?.checkpointId,
              },
              null,
              2,
            )}
          </pre>
        </details>
      )}
    </section>
  )
  if (small) return panel
  return (
    <Shell v={v} send={send} errors={errors}>
      {panel}
      <h2>Change history</h2>
      {v.history.length === 0 && (
        <p>Press {v.shortcut} over the connected preview. Click a card or drag across an area.</p>
      )}
      {v.history.map((item) => (
        <section className="history" key={item.id}>
          <h3>
            {item.issue === 'PROVIDER_APPROVAL_REQUIRED' ? 'Permission needed' : states[item.state]}
          </h3>
          {item.model && (
            <small>
              {item.provider === 'claude' ? 'Claude Code, ' : ''}
              {item.model}
              {item.tier ? ', ' + item.tier : ''}
              {item.effort && ', ' + item.effort + ' effort'}
            </small>
          )}
          <p>{item.instruction}</p>
          {item.response && <p>{item.response}</p>}
          {item.sentPrompt && (
            <details>
              <summary>Request to agent</summary>
              <pre>{item.sentPrompt}</pre>
            </details>
          )}
          {item.checks?.checks.map((x) => (
            <p key={x.name}>
              {x.name}, {x.status}, {x.summary}
            </p>
          ))}
          {item.issue && <p>{errors[item.issue] ?? item.issue}</p>}
          <details>
            <summary>Source diff and checkpoint</summary>
            <small>{item.checkpoint}</small>
            <pre>
              {item.diff
                ?.replace(/\n$/, '')
                .split('\n')
                .map((line, i) => (
                  <span
                    key={i}
                    className={
                      'diffLine ' +
                      (line.startsWith('+')
                        ? 'diffAdded'
                        : line.startsWith('-')
                          ? 'diffRemoved'
                          : line.startsWith('@@')
                            ? 'diffHunk'
                            : '')
                    }
                  >
                    {line || <br />}
                  </span>
                ))}
            </pre>
            {item.undo && <pre>{JSON.stringify(item.undo, null, 2)}</pre>}
          </details>
        </section>
      ))}
    </Shell>
  )
}
createRoot(document.querySelector('#app')!).render(<App />)
