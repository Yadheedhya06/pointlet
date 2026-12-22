import type {
  ProviderAdapter,
  ProviderReadiness,
  ProviderSessionInput,
  ProviderTurn,
  ProviderEvent,
  ProviderCapabilities,
  ProviderBinding,
} from '../../contracts/src'
import type { Written } from '../../storage/src/eventStore'
import { statSync } from 'node:fs'
import { id, problem, relative, digest } from '../../contracts/src/schemas'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { gridRequest } from '../../source/src/sectionGrid'
export const baseCaps: ProviderCapabilities = {
  text: true,
  imageInput: 'bytes',
  resume: false,
  fork: false,
  historyImport: false,
  liveAttach: false,
  cancellation: true,
  structuredEvents: true,
  modelList: false,
  approvalDecisions: [],
  reasoningControl: false,
  usageReporting: false,
  workspaceIsolation: 'unavailable',
}
export class Mock implements ProviderAdapter {
  readonly writesWorkspace: boolean = false
  mode: 'ok' | 'empty' | 'disconnect' | 'auth' | 'rate' | 'outside' | 'cancel' = 'ok'
  calls = 0
  simulatedWrite?: Written
  private root = ''
  private writtenSignal = Promise.withResolvers<void>()
  private stop = Promise.withResolvers<void>()
  get written() {
    return this.writtenSignal.promise
  }
  async discover(): Promise<ProviderReadiness> {
    return {
      provider: 'mock',
      installed: true,
      executablePath: null,
      version: '1',
      auth: 'not-applicable',
      localUseEligibility: 'eligible',
      commercialUseEligibility: 'not-reviewed',
      capabilities: baseCaps,
      detailCode: 'SIMULATED',
    }
  }
  async openSession(s: ProviderSessionInput): Promise<ProviderBinding> {
    this.simulatedWrite = undefined
    this.root = s.workspaceRoot
    this.stop = Promise.withResolvers()
    return {
      provider: 'mock',
      providerSessionId: id(),
      instanceId: 'mock',
      modelId: null,
      runtimeVersion: '1',
      accountFingerprint: null,
      capabilitySnapshot: baseCaps,
    }
  }
  async *runTurn(turn: ProviderTurn): AsyncIterable<ProviderEvent> {
    this.calls++
    const { attemptId } = turn
    yield { type: 'started', attemptId, providerTurnId: id() }
    if (this.mode === 'disconnect' || this.mode === 'auth' || this.mode === 'rate') {
      yield {
        type: 'failed',
        attemptId,
        error: problem(
          this.mode === 'auth'
            ? 'PROVIDER_NOT_READY'
            : this.mode === 'rate'
              ? 'PROVIDER_RATE_LIMIT'
              : 'PROVIDER_DISCONNECTED',
          'Simulation stopped',
        ),
      }
      return
    }
    if (this.mode === 'outside' || this.mode === 'cancel') {
      writeFileSync(join(this.root, 'simulated-backend.txt'), 'partial', { flag: 'wx' })
      this.simulatedWrite = {
        path: relative('simulated-backend.txt'),
        hash: digest('partial'),
        mode: statSync(join(this.root, 'simulated-backend.txt')).mode & 0o777,
      }
      if (this.mode === 'cancel') {
        this.writtenSignal.resolve()
        await this.stop.promise
        yield { type: 'cancelled', attemptId }
        return
      }
    } else if (this.mode === 'ok') {
      const allowed = JSON.parse(turn.contextPacket).permitted?.properties
      if (allowed?.length === 1 && ['removeText', 'replaceText'].includes(allowed[0])) {
        yield {
          type: 'text',
          attemptId,
          text: JSON.stringify({ property: allowed[0], value: 'selected' }),
        }
        yield { type: 'completed', attemptId }
        return
      }
      const px = turn.instruction.match(/\b(gap|padding|radius|font size)\b.*?\b(\d{1,2}px)\b/i)
      const color = turn.instruction.match(/background(?: colou?r)? to (#[a-f0-9]{6})\b/i)
      const grid = gridRequest(turn.instruction)
      const proposal = grid
        ? { property: 'sectionGrid', value: grid.value }
        : color
          ? { property: 'backgroundColor', value: color[1] }
          : px
            ? {
                property: px[1]
                  .toLowerCase()
                  .replace('radius', 'borderRadius')
                  .replace('font size', 'fontSize'),
                value: px[2],
              }
            : { property: 'variant', value: 'compact' }
      yield { type: 'text', attemptId, text: JSON.stringify(proposal) }
    }
    yield { type: 'completed', attemptId }
    yield { type: 'completed', attemptId }
  }
  async interrupt() {
    this.stop.resolve()
  }
  async resolveApproval() {
    throw Error('Unsupported approval')
  }
  async closeSession() {
    this.stop.resolve()
  }
}
