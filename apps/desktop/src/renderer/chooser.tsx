import { Icon } from './icons'
import grok from './brands/grok.svg'
import { useState, useEffect } from 'react'
import type { View } from '../main/desktop'
import type { Choice, ModelOption } from '../../../../packages/agents/src/catalog'
import openai from './brands/openai.svg'
import claude from './brands/claude-color.svg'
import gemini from './brands/gemini-color.svg'

import { names } from '../../../../packages/contracts/src/providers'
export { names }
import antigravity from './brands/antigravity-color.svg'
import kiro from './brands/kiro-color.svg'
import pi from './brands/pi.svg'
import opencode from './brands/opencode.svg'
import copilot from './brands/githubcopilot.svg'
import muse from './brands/muse-color.svg'
const effortName = (s: string) => (s === 'xhigh' ? 'Extra High' : s.charAt(0).toUpperCase() + s.slice(1))
export function Logo({ provider }: { provider: Choice['provider'] }) {
  if (provider === 'acp' || provider === 'fx')
    return <span className="providerLogo">{provider === 'acp' ? 'ACP' : 'fx'}</span>
  return (
    <img
      className={'providerLogo ' + provider}
      src={
        { codex: openai, claude, gemini, grok, antigravity, kiro, pi, opencode, copilot, muse }[provider]
      }
      alt=""
    />
  )
}
type Props = { v: View; send: (action: string, text?: string, key?: string) => Promise<void> }
export function Chooser({ v, send, focus }: Props & { focus: () => void }) {
  const [tab, setTab] = useState<'model' | 'effort'>('model')
  const [search, filter] = useState('')
  const [provider, pick] = useState<Choice['provider']>()
  const current = v.choice
  const model = v.catalog.find((m) => m.provider === current?.provider && m.model === current?.model)
  useEffect(() => {
    if (!v.picker) {
      filter('')
      setTab('model')
      pick(current?.provider)
    }
  }, [v.picker, current?.provider])
  if (!v.live)
    return (
      <button type="button" className="model" aria-label={v.provider} disabled>
        ◎
      </button>
    )
  const title =
    !current || !model
      ? 'Check AI tools'
      : names[current.provider] +
        ' · ' +
        model.name +
        (current.effort ? ' · ' + effortName(current.effort) : '') +
        (current.tier
          ? ' · ' + (model.tiers.find((t) => t.id === current.tier)?.name ?? current.tier)
          : '')
  const choose = async (item: Choice) => {
    await send('choose', JSON.stringify(item), v.draftId)
    focus()
  }
  const select = (m: ModelOption) =>
    m === model && current
      ? choose(current)
      : choose({
          provider: m.provider,
          model: m.model,
          effort: m.efforts.includes('high')
            ? 'high'
            : m.efforts.includes(m.defaultEffort)
              ? m.defaultEffort
              : (m.efforts[0] ?? ''),
          tier: '',
        })
  const visible = v.catalog.filter((m) =>
    search.trim()
      ? [m.name, m.model, ...(m.aliases ?? []), names[m.provider]]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase().trim())
      : m.provider === (provider ?? current?.provider ?? 'codex'),
  )
  return (
    <>
      <button
        type="button"
        title={title}
        aria-label={'Choose model and effort. ' + title}
        aria-expanded={v.picker}
        className="model"
        onClick={() =>
          void send('picker', v.picker ? 'close' : 'open', v.draftId).then(() => {
            if (v.picker) focus()
          })
        }
      >
        <Logo provider={current?.provider ?? 'codex'} />
      </button>
      {v.picker && (
        <aside className="choose" aria-label="AI settings">
          <div className="chooseRail">
            <button aria-pressed={tab === 'model'} onClick={() => setTab('model')}>
              Model
            </button>
            <button
              className="refreshModels"
              disabled={v.checking}
              onClick={() => void send('picker', 'refresh', v.draftId)}
            >
              {v.checking ? 'Checking…' : 'Refresh'}
            </button>
            <button disabled={!model} aria-pressed={tab === 'effort'} onClick={() => setTab('effort')}>
              Effort
            </button>
          </div>
          <div className="chooseBody">
            {tab === 'model' ? (
              <>
                <input
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  value={search}
                  onChange={(e) => filter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && visible.length) {
                      e.preventDefault()
                      void select(visible[0])
                    }
                  }}
                  aria-label="Search models"
                  placeholder="Search models"
                />
                <div className="providerTabs">
                  {(Object.keys(names) as Choice['provider'][])
                    .filter((p) => v.availability[p] !== 'Not installed')
                    .map((p) => (
                      <button
                        key={p}
                        aria-pressed={!search && p === (provider ?? current?.provider ?? 'codex')}
                        onClick={() => {
                          pick(p)
                          filter('')
                        }}
                      >
                        <Logo provider={p} />
                        {names[p]}
                      </button>
                    ))}
                </div>
                <div className="options" key={provider}>
                  {v.checking && (
                    <div aria-hidden="true">
                      <div className="skeleton" />
                      <div className="skeleton" />
                      <div className="skeleton" />
                    </div>
                  )}
                  {!visible.length && (
                    <p>
                      {search
                        ? 'No matching models'
                        : v.availability[provider ?? current?.provider ?? 'codex'] === 'Ready'
                          ? 'No matching models'
                          : v.availability[provider ?? current?.provider ?? 'codex'] +
                            ', ' +
                            names[provider ?? current?.provider ?? 'codex']}
                    </p>
                  )}
                  {visible.map((m) => (
                    <button
                      key={m.provider + m.model}
                      title={m.model}
                      aria-pressed={m === model}
                      onClick={() => void select(m)}
                    >
                      <span>
                        {m.name}
                        {search && <small>{names[m.provider]}</small>}
                      </span>
                      <span className="modelHint">
                        {m.recommended ? 'Recommended' : m.legacy ? 'Earlier' : ''}
                        {m === model && <b>✓</b>}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              model &&
              current && (
                <div className="options effort">
                  <small>Reasoning, {model.name}</small>
                  {model.efforts.length ? (
                    model.efforts.map((e) => (
                      <button
                        key={e}
                        aria-pressed={current.effort === e}
                        onClick={() => void choose({ ...current, effort: e })}
                      >
                        {model.effortLabels?.[e] ?? effortName(e)}
                        {current.effort === e && <b>✓</b>}
                      </button>
                    ))
                  ) : (
                    <p>Managed by {names[current.provider]}</p>
                  )}
                  {!!model.tiers.length && (
                    <>
                      <small>Service tier</small>
                      {[{ id: '', name: 'Standard' }, ...model.tiers].map((t) => (
                        <button
                          key={t.id}
                          aria-pressed={current.tier === t.id}
                          onClick={() => void choose({ ...current, tier: t.id })}
                        >
                          {t.name}
                          {t.id && <small>Higher usage</small>}
                          {current.tier === t.id && <b>✓</b>}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )
            )}
          </div>
        </aside>
      )}
    </>
  )
}
export function Progress({ v, send, errors }: Props & { errors: Record<string, string> }) {
  const [adding, add] = useState(false),
    [repo, write] = useState('')
  const r = v.run
  const code = v.issue || (!v.busy && r?.issue) || ''
  const status =
    v.search ||
    (v.busy && v.visual && r?.state !== 'cancelling' && r?.state !== 'undoing'
      ? 'No project linked, creating preview…'
      : v.busy
        ? r?.state === 'undoing'
          ? 'Restoring changes…'
          : r?.state === 'cancelling'
            ? 'Stopping…'
            : r?.state === 'reconciling'
              ? 'Refreshing preview…'
              : r?.state === 'running'
                ? r.previewAt
                  ? 'Preview updated · Still working…'
                  : 'Editing ' + v.project.replace(/ · .*/, '') + '…'
                : 'Connecting to ' + (v.choice ? names[v.choice.provider] : 'the agent') + '…'
        : code
          ? errors[code] || 'Couldn’t finish. View details.'
          : r?.state === 'cancelled'
            ? 'Stopped'
            : r?.state === 'undone'
              ? 'Change undone'
              : r?.state === 'accepted'
                ? 'Saved to your draft'
                : r?.diff
                  ? v.hasPreview
                    ? 'Preview updated'
                    : 'Local draft updated'
                  : 'Agent replied')
  const action = (value: string, label: string) => (
    <button
      data-action={value}
      disabled={!!v.changing}
      onClick={() => void send(value, undefined, r?.req.changeRequestId)}
    >
      {label}
    </button>
  )
  const mayUndo =
    !v.live &&
    code !== 'DEPLOY_SENT' &&
    r?.diff &&
    r.state !== 'undone' &&
    (r.owned || r.agentPaths?.length)
  if (v.review)
    return (
      <div className="progressBox reviewBox">
        <div className="progressLine">
          <button
            className="captureButton"
            title="Save the entire display, including other visible windows"
            aria-label="Take screenshot"
            data-action="screenshot"
            disabled={v.takingShot || !!v.changing}
            aria-busy={v.takingShot}
            onClick={() => void send('screenshot', undefined, r?.req.changeRequestId)}
          >
            <Icon name="capture" size={18} />
            {v.takingShot ? 'Saving…' : 'Screenshot'}
          </button>
          {action('retry', 'Retry')}
          {v.previous && action('previous', 'Previous version')}
          {action('keep', 'Keep')}
          <button
            data-action="deploy"
            disabled={!!v.changing}
            aria-disabled={!v.deployable}
            data-busy={v.changing === 'deploy'}
            title={
              v.deployable ? 'Apply to ' + v.destination : 'Project not found. Link a folder to deploy.'
            }
            onClick={() => {
              if (v.deployable) void send('deploy', undefined, r?.req.changeRequestId)
            }}
          >
            {v.changing === 'deploy' ? 'Deploying…' : 'Deploy'}
          </button>
          <button
            disabled={!!v.changing}
            className="closeNote"
            aria-label="Discard change"
            title="Discard this change and its retries"
            data-action="discard"
            onClick={() => void send('discard', undefined, r?.req.changeRequestId)}
          >
            ×
          </button>
        </div>
      </div>
    )
  return (
    <div
      className={
        'progressBox' +
        (v.busy ? ' working' : '') +
        (code === 'DEPLOY_SENT' || r?.state === 'accepted' || r?.state === 'undone'
          ? ' success'
          : code
            ? ' warning'
            : '')
      }
    >
      <div className="progressLine">
        {v.choice && <Logo provider={v.choice.provider} />}
        <strong role="status" title={status}>
          {status}
        </strong>
        {v.search
          ? !v.finalizing && action('cancel-search', 'Stop')
          : v.busy
            ? r?.state !== 'undoing' && action('cancel', 'Stop')
            : !v.canLink &&
              code !== 'DEPLOY_SENT' && (
                <>
                  {code.endsWith('_PERMISSION')
                    ? action('permissions', 'Settings')
                    : r && action('conversation', 'Details')}
                  {code === 'PREVIEW_MOVED' && v.reviewUrl && action('preview', 'Open preview')}
                  {!!mayUndo && action('undo', 'Undo')}
                  {r?.state === 'ready-to-review' && v.canRetry && !code && action('retry', 'Retry')}
                  {r?.state === 'ready-to-review' &&
                    !!r.diff &&
                    !code &&
                    (v.canRetry && v.deployable
                      ? action('deploy', 'Deploy')
                      : r.req.scope.mode !== 'workspace' && action('keep', 'Keep'))}
                </>
              )}
        {!v.busy && (
          <button className="closeNote" aria-label="Dismiss" onClick={() => void send('dismiss')}>
            ×
          </button>
        )}
      </div>
      {v.canLink &&
        (adding ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (repo.trim()) void send('github', repo, v.draftId)
            }}
          >
            <input
              autoFocus
              placeholder="github.com/owner/project"
              aria-label="GitHub repository"
              value={repo}
              onChange={(e) => write(e.target.value)}
            />
            <button type="button" onClick={() => add(false)}>
              Back
            </button>
            <button type="submit" disabled={!repo.trim()}>
              Link & edit
            </button>
          </form>
        ) : (
          <div className="linkRow">
            {v.suggestion && (
              <button
                className="suggestion"
                title={v.suggestedPath || v.suggestion}
                onClick={() => void send('suggestion', undefined, v.draftId)}
              >
                Use {v.suggestion}
              </button>
            )}
            <button onClick={() => void send('folder', undefined, v.draftId)}>Folder…</button>
            <button onClick={() => add(true)}>GitHub…</button>
            <button onClick={() => void send('visual', undefined, v.draftId)}>Preview only</button>
          </div>
        ))}
      {v.busy && (
        <div className="track" role="progressbar" aria-label={status}>
          <i />
        </div>
      )}
    </div>
  )
}

export function Activity({ v, send, errors }: Props & { errors: Record<string, string> }) {
  const { running, kept, items, serial } = v.activity
  const first = items.find((x) => x.running) ?? items.find((x) => x.error) ?? items.at(-1)
  const change = (mode: string) => void send('activity', mode)
  if (v.canLink)
    return (
      <Progress
        key={v.suggestionId}
        v={{
          ...v,
          review: false,
          busy: false,
          run: undefined,
          issue: 'PROJECT_SUGGESTION',
          draftId: v.suggestionId,
        }}
        send={send}
        errors={errors}
      />
    )
  if (!first) return null
  const info = first.error ? (errors[first.error] ?? 'Couldn’t finish. Check details.') : first.status
  const title = running ? (running > 1 ? running + ' requests · ' : '') + info : info
  const open = () => change('list')
  if (v.activityMode === 'compact')
    return (
      <button
        className="orb"
        data-error={!!first.error && !running}
        key={serial}
        aria-label={'View changes · ' + title}
        onPointerEnter={() => change('wide')}
        onClick={open}
        aria-haspopup="dialog"
      >
        {!!running && <span className="orbit" />}
        {running > 1 || (running > 0 && kept) ? (
          <strong>{running}</strong>
        ) : first.error && !kept ? (
          '!'
        ) : (
          <Logo provider={first.provider} />
        )}
        {kept && <i aria-label="Undeployed previews" />}
      </button>
    )
  if (v.activityMode === 'wide')
    return (
      <div className="progressBox activityBar" onPointerLeave={() => change('compact')}>
        <div className="progressLine">
          <Logo provider={first.provider} />
          <button className="activityTitle" onClick={open}>
            <strong title={title}>{title}</strong>
          </button>
          {first.running && <button onClick={() => void send('stop', undefined, first.id)}>Stop</button>}
          <button onClick={open} aria-label="View all changes">
            Changes
          </button>
        </div>
        {!!running && (
          <div className="track" role="progressbar" aria-label={title}>
            <i />
          </div>
        )}
      </div>
    )
  return (
    <section className="progressBox editList" role="dialog" aria-label="Changes">
      <header>
        <b>Changes</b>
        {!!running && <small>{running} in progress</small>}
        <button className="closeNote" aria-label="Collapse changes" onClick={() => change('compact')}>
          ×
        </button>
      </header>
      <div className="editRows">
        {items.map((item) => {
          const action = (name: string, label: string, tooltip?: string) => (
            <button
              data-action={name}
              disabled={item.changing}
              title={tooltip}
              onClick={() => void send(name, undefined, item.id)}
            >
              {label}
            </button>
          )
          return (
            <article key={item.id}>
              <div className="editLabel">
                <Logo provider={item.provider} />
                <strong title={item.text}>{item.text}</strong>
                {item.running
                  ? action('stop', 'Stop')
                  : action('discard', item.preview ? 'Discard' : 'Dismiss')}
              </div>
              <small title={item.site}>{item.site.replace(/^https?:\/\//, '')}</small>
              <div className="editButtons">
                <span role="status" title={item.error ? errors[item.error] : item.status}>
                  {item.error
                    ? (errors[item.error] ?? 'Couldn’t finish')
                    : item.changing
                      ? 'Updating…'
                      : item.status}
                </span>
                {!item.running && item.preview && (
                  <>
                    {item.error && item.url && action('preview', 'Open preview')}
                    {action('inspect', 'Review')}
                    {item.previous && !item.error && action('previous', 'Previous version')}
                    {!item.previous && !item.error && action('retry', 'Retry')}
                    {item.deployable &&
                      action('deploy', 'Deploy', 'Apply only this change to ' + item.destination)}
                  </>
                )}
                {!item.running && !item.preview && action('conversation', 'Details')}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
