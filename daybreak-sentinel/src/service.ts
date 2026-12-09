/**
 * The Host service of the daybreak sentinel.
 *
 * It owns provider registration, publication, subscriptions, the panel
 * snapshot, the per-session time engine, and the merged custom-event rule
 * engine. It is independent of Relentless-Sword and of its tool editing mode. The
 * delivery bus attaches to every live Agent through a global pre-step
 * listener; there is no enable flag and no per-session mode check.
 *
 * @module @elysium/daybreak-sentinel/service
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { randomUUID } from 'node:crypto'
import { SessionId } from '@deepseek-ai/dsh-session'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AbsenceDraft, AbsencePatch, AbsenceTimer, CleanupFilter, CleanupKind, CleanupPreviewEntry, CleanupResult, ContextEntry, ContextEvent, ContextEventInput,
  ContextKindRegistration, ContextSnapshot, EventParameterRegistration, EventParameterSchema, EventParameterValues,
  EventSubscriptionDraft, EventSubscriptionPatch, EventSubscriptionRecord,
  DeliveryMode, EventQueryFilter, EventQueryResult, EventQueryRow, EventRule, EventRuleDraft, EventRulePatch, GateSettings, GroupPickerSnapshot,
  GroupSnapshot, PublishReceipt, RuleSubscriptionDraft, RuleSubscriptionPatch, RuleSubscriptionRecord,
  RuleTestResult, SessionCreateResult,
  SessionInfo, SessionMessage, SessionSendResult, TimerDraft, TimerInstance, TimerPatch, TimerPreset, TimerSnapshot,
  TurnListSnapshot, ContextCancelResult, ContextDefinitionKind, ContextDefinitionSummary,
} from './types.ts'
import { ContextBus, type ContextDefaults } from './context-bus.ts'
import { DaybreakSentinelStore } from './state.ts'
import { TimeEngine } from './time-engine.ts'
import { RuleEngine } from './rules.ts'
import { ruleKind } from './rules.ts'
import { GroupService, normalizeGroupName } from './groups.ts'
import { GroupBoard, type BoardCatalogSession, type BoardEventRecord, type GroupBoardBuild } from './group-board.ts'
import type {
  GroupBoardCandidates, GroupBoardColumnPage, GroupBoardEntryDetail, GroupBoardSnapshot,
} from './group-board-types.ts'
import { SessionTools, type SessionDeliveryRequest } from './session-tools.ts'
import { TurnSubscriptions, TurnSubscriptionError, extractCompletedTurn } from './turn-subscriptions.ts'
import type {
  TurnCursor, TurnDelivery, TurnEndReason, TurnLogEvent, TurnSubscriptionDraft, TurnSubscriptionPatch,
  TurnSubscriptionRecord, TurnUnsubscribeResult,
} from './turn-subscriptions.ts'
import {
  ABSENCE_EVENT_KIND, RULE_KIND_PREFIX, SESSION_MESSAGE_KIND, SESSION_MESSAGE_SOURCE, TIMER_EVENT_KIND,
  TURN_MESSAGE_KIND, TURN_MESSAGE_SOURCE,
} from './constants.ts'
import { DaybreakSentinelError, describeError } from './errors.ts'

/** Minimal Session Controller face for resuming a cold queue target and cold reads. */
interface SessionControllerLike {
  resolveAgent?(sessionId: SessionId): Promise<
    | { readonly agent: Agent; readonly error?: undefined }
    | { readonly agent?: undefined; readonly error: { readonly message?: string; readonly code?: string } }
  >
  list?(request: { readonly cursor?: string }, signal: AbortSignal): Promise<{
    readonly items: readonly {
      readonly sessionId: string
      readonly updatedAt: number
      readonly running: boolean
      readonly blank: boolean
      readonly cwd?: string
    }[]
  }>
  events?(request: {
    readonly address: { readonly kind: 'session'; readonly sessionId: string }
    readonly maxMessages?: number
    readonly throughSeq?: number
  }, signal: AbortSignal): Promise<{
    readonly records: readonly { readonly type: 'event'; readonly event: { readonly type: string; readonly seq: number; readonly time: number; readonly data: unknown } }[]
    readonly hasMore: boolean
  }>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    daybreakSentinel: DaybreakSentinel
  }
}

/** Resolved Host configuration. */
export interface HostConfig {
  /** Absolute directory holding the state document. */
  readonly stateDir: string
  /** Traffic defaults for context kinds that do not declare their own. */
  readonly context: ContextDefaults
  /** Ceiling on events merged into one snapshot. */
  readonly maxEventsPerSnapshot: number
  /** Ceiling on bytes of one merged snapshot. */
  readonly maxSnapshotBytes: number
  /** Quiet window after the first active event, in milliseconds. */
  readonly batchMs: number
  /** Total postponement ceiling from the first active event, in milliseconds. */
  readonly maxWaitMs: number
  /** Scheduler wake interval, in milliseconds. */
  readonly tickMs: number
  /** Timer instances one session may own. */
  readonly maxTimersPerSession: number
  /** Timer presets in the shared library. */
  readonly maxPresets: number
  /** Absence watchers one session may own. */
  readonly maxAbsencesPerSession: number
  /** Custom-event rules one session may own. */
  readonly maxRulesPerSession: number
  /** Hostnames an HTTP-poll rule may reach; empty denies every URL. */
  readonly ruleHttpAllowedHosts: readonly string[]
  /** HTTP-poll request timeout. */
  readonly ruleHttpTimeoutMs: number
  /** Largest HTTP-poll response body. */
  readonly ruleHttpMaxBytes: number
}

/**
 * Turn a refusal into the wire failure a Remote caller discriminates on, and
 * rethrow anything else unchanged.
 * @param error - the caught failure.
 */
function fail(error: unknown): never {
  if (error instanceof DaybreakSentinelError) {
    throw new RemoteError(`daybreakSentinel/${error.code}`, error.message, error.details)
  }
  throw error
}

/**
 * Host-side owner of context subscriptions, queues, timers, and rules.
 *
 * Construction registers the service and starts the state document; Remote
 * callers await {@link ready} first, so a snapshot never observes a half-built
 * runtime.
 */
export class DaybreakSentinel extends TypertRemoteService {
  /** Prerequisite services of the Host row. */
  static inject = ['agents']

  /** Resolves once the document is open and the bus is attached. */
  readonly ready: Promise<void>

  private store: DaybreakSentinelStore | undefined
  private bus: ContextBus | undefined
  private engine: TimeEngine | undefined
  private rules: RuleEngine | undefined
  private groups: GroupService | undefined
  private board: GroupBoard | undefined
  private boardRevision = 0
  private readonly boardWaiters = new Set<(revision: number) => void>()
  private sessionTools: SessionTools | undefined
  /** Scoped Session Controller captured from the async injection below. */
  private sessionController: SessionControllerLike | undefined
  private turns: TurnSubscriptions | undefined
  private scheduleTimer: ReturnType<typeof setInterval> | undefined
  private pumpChain: Promise<void> = Promise.resolve()
  private closed = false

  /** @param config - state directory, delivery limits, batching, and engine limits. */
  private readonly config: HostConfig

  /**
   * @param ctx - Host context carrying `agents`.
   * @param config - state directory, delivery limits, batching, and engine limits.
   */
  constructor(ctx: Context, config: HostConfig) {
    super(ctx, 'daybreakSentinel', { namespace: 'daybreakSentinel' })
    this.config = config
    this.ready = this.start()
  }

  /**
   * Declare one publishable context kind.
   * @param registration - kind name, Chinese name, description, parameters, and delivery limits.
   * @returns a disposer that removes the declaration.
   */
  registerContextKind(registration: ContextKindRegistration): () => void {
    const dispose = this.requireBus().registerKind(registration)
    return () => { dispose() }
  }

  /**
   * Publish one context event to every subscribed session.
   * @param input - the publication.
   * @returns delivery accounting.
   */
  async publish(input: ContextEventInput): Promise<PublishReceipt> {
    try {
      await this.ready
      return await this.requireBus().publish(input, this.requireStore().settings().publishDelivery ?? 'direct')
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Read one session's context surface, recent log, and custom rules.
   * @param sessionId - the session the view renders.
   * @returns registered kinds with this session's subscription and backlog, the log, and owned rules.
   * @throws DaybreakSentinelError `SESSION_NOT_FOUND` when no live Agent owns the id.
   */
  @Remote('list')
  async list(sessionId: string): Promise<ContextSnapshot> {
    try {
      await this.ready
      // A cold known Session still has a queue, subscription state, and log;
      // reading them must not require a live Agent (the Conversation may be
      // reopened before its first turn).
      await this.requireKnownSession(sessionId)
      return this.buildSnapshot(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Subscribe or unsubscribe one context kind for one session.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @param enabled - false unsubscribes it.
   * @returns after the document write is durable.
   * @throws DaybreakSentinelError `CONTEXT_UNKNOWN` or `SESSION_NOT_FOUND`.
   */
  @Remote('setContext')
  async setContext(sessionId: string, kind: string, enabled: boolean): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      if (!this.requireBus().hasKind(kind)) {
        throw new DaybreakSentinelError('CONTEXT_UNKNOWN', `context kind ${JSON.stringify(kind)} is not registered`, {
          eventKind: kind, sessionId,
        })
      }
      await this.requireStore().setContext(sessionId, kind, enabled)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Store source-defined parameter values for one subscription.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @param params - values validated against the kind's schema.
   * @returns after the document write is durable.
   * @throws DaybreakSentinelError `PARAM_UNKNOWN` or `PARAM_INVALID`.
   */
  @Remote('setSubscriptionParams')
  async setSubscriptionParams(sessionId: string, kind: string, params: EventParameterValues): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      const resolved = this.requireBus().kind(kind)
      if (resolved === undefined) {
        throw new DaybreakSentinelError('CONTEXT_UNKNOWN', `context kind ${JSON.stringify(kind)} is not registered`, {
          eventKind: kind, sessionId,
        })
      }
      await this.requireStore().setSubscriptionParams(sessionId, kind, validateParameterValues(resolved.parameters, params, sessionId))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Store the delivery path for one external-event subscription.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @param delivery - direct or queue.
   * @returns after the document write is durable.
   */
  @Remote('setSubscriptionDelivery')
  async setSubscriptionDelivery(sessionId: string, kind: string, delivery: DeliveryMode): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      if (!this.requireBus().hasKind(kind)) {
        throw new DaybreakSentinelError('CONTEXT_UNKNOWN', `context kind ${JSON.stringify(kind)} is not registered`, {
          eventKind: kind, sessionId,
        })
      }
      if (delivery !== 'direct' && delivery !== 'queue') {
        throw new DaybreakSentinelError('PARAM_INVALID', `delivery must be direct or queue`, { sessionId, kind })
      }
      await this.requireStore().setSubscriptionDelivery(sessionId, kind, delivery)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Create one named subscription to an external context kind.
   * @param sessionId - receiving session.
   * @param draft - kind, name, params, delivery, and wake policy.
   * @returns the persisted subscription.
   */
  @Remote('contextSubscriptionCreate')
  async contextSubscriptionCreate(sessionId: string, draft: EventSubscriptionDraft): Promise<EventSubscriptionRecord> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      const resolved = this.requireBus().kind(draft.kind)
      if (resolved === undefined) {
        throw new DaybreakSentinelError('CONTEXT_UNKNOWN', `context kind ${JSON.stringify(draft.kind)} is not registered`, {
          eventKind: draft.kind, sessionId,
        })
      }
      const name = draft.name.trim()
      if (name === '') throw new DaybreakSentinelError('PARAM_INVALID', 'subscription name must be non-empty', { sessionId, kind: draft.kind })
      const now = Date.now()
      const record: EventSubscriptionRecord = {
        id: randomUUID(),
        subscriberSessionId: sessionId,
        kind: draft.kind,
        name,
        enabled: true,
        wake: draft.wake ?? true,
        delivery: draft.delivery ?? 'direct',
        params: draft.params === undefined ? {} : validateParameterValues(resolved.parameters, draft.params, sessionId),
        createdAt: now,
        updatedAt: now,
      }
      await this.requireStore().putContextSubscription(record)
      return record
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Change one named external-event subscription.
   * @param sessionId - owning session.
   * @param id - subscription identity.
   * @param patch - fields to change.
   * @returns the persisted subscription.
   */
  @Remote('contextSubscriptionUpdate')
  async contextSubscriptionUpdate(sessionId: string, id: string, patch: EventSubscriptionPatch): Promise<EventSubscriptionRecord> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      const store = this.requireStore()
      const stored = store.contextSubscriptions(sessionId).find(entry => entry.id === id)
      const legacyKind = id.startsWith('legacy:') ? id.slice('legacy:'.length)
        : id.startsWith('future:') ? id.slice('future:'.length)
          : undefined
      const current = stored ?? (legacyKind === undefined
        ? undefined
        : store.contextSubscriptionsForKind(sessionId, legacyKind).find(entry => entry.id === id))
      if (current === undefined) {
        throw new DaybreakSentinelError('RULE_UNKNOWN', `context subscription ${JSON.stringify(id)} does not exist`, { sessionId, subscriptionId: id })
      }
      const resolved = this.requireBus().kind(current.kind)
      if (resolved === undefined) {
        throw new DaybreakSentinelError('CONTEXT_UNKNOWN', `context kind ${JSON.stringify(current.kind)} is not registered`, {
          eventKind: current.kind, sessionId,
        })
      }
      const next: EventSubscriptionRecord = {
        ...current,
        ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
        ...(patch.delivery === undefined ? {} : { delivery: patch.delivery }),
        ...(patch.wake === undefined ? {} : { wake: patch.wake }),
        ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
        ...(patch.params === undefined ? {} : { params: validateParameterValues(resolved.parameters, patch.params, sessionId) }),
        updatedAt: Date.now(),
      }
      if (next.name === '') throw new DaybreakSentinelError('PARAM_INVALID', 'subscription name must be non-empty', { sessionId, id })
      await this.requireStore().putContextSubscription(next)
      return next
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Remove one named external-event subscription.
   * @param sessionId - owning session.
   * @param id - subscription identity.
   * @returns after the document write is durable.
   */
  @Remote('contextSubscriptionDelete')
  async contextSubscriptionDelete(sessionId: string, id: string): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      const store = this.requireStore()
      const current = store.contextSubscriptions(sessionId).find(entry => entry.id === id)
      if (current === undefined) {
        if (id.startsWith('legacy:')) {
          await store.setContext(sessionId, id.slice('legacy:'.length), false)
          return
        }
        if (id.startsWith('future:')) {
          await store.setContext(sessionId, id.slice('future:'.length), false)
          return
        }
        throw new DaybreakSentinelError('RULE_UNKNOWN', `context subscription ${JSON.stringify(id)} does not exist`, { sessionId, subscriptionId: id })
      }
      await store.removeContextSubscription(sessionId, id)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Pause or resume one named external-event subscription.
   * @param sessionId - owning session.
   * @param id - subscription identity.
   * @param enabled - false pauses; true resumes.
   * @returns the persisted subscription.
   */
  @Remote('contextSubscriptionPause')
  async contextSubscriptionPause(sessionId: string, id: string, enabled: boolean): Promise<EventSubscriptionRecord> {
    return await this.contextSubscriptionUpdate(sessionId, id, { enabled })
  }

  /**
   * Subscribe this session to a kind for every session observed from now on.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @param params - source-defined parameter values.
   * @returns after the document write is durable.
   */
  @Remote('subscribeFuture')
  async subscribeFuture(sessionId: string, kind: string, params?: EventParameterValues): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      const resolved = this.requireBus().kind(kind)
      if (resolved === undefined) {
        throw new DaybreakSentinelError('CONTEXT_UNKNOWN', `context kind ${JSON.stringify(kind)} is not registered`, {
          eventKind: kind, sessionId,
        })
      }
      await this.requireStore().setContext(sessionId, kind, true)
      await this.requireStore().addFutureSubscription(
        kind,
        validateParameterValues(resolved.parameters, params ?? {}, sessionId),
        Date.now(),
        this.requireGroups().groupIdOf(sessionId) ?? '@ungrouped',
      )
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Subscribe one session to a registered kind.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @returns after the document write is durable.
   */
  async subscribe(sessionId: string, kind: string): Promise<void> {
    await this.setContext(sessionId, kind, true)
  }

  /**
   * Unsubscribe one session from a registered kind.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @returns after the document write is durable.
   */
  async unsubscribe(sessionId: string, kind: string): Promise<void> {
    await this.setContext(sessionId, kind, false)
  }

  /**
   * Read one session's timer surface.
   * @param sessionId - owner session.
   * @returns timers, presets, absence watchers, and server time.
   */
  @Remote('timers')
  async timers(sessionId: string): Promise<TimerSnapshot> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return this.requireEngine().snapshot(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Create one timer.
   * @param sessionId - owner session.
   * @param draft - name, content, and one schedule.
   * @returns the stored timer.
   */
  @Remote('createTimer')
  async createTimer(sessionId: string, draft: TimerDraft, targetSession?: string): Promise<TimerInstance> {
    try {
      await this.ready
      const target = await this.targetOwner(sessionId, targetSession ?? draft.targetSession)
      await this.requireKnownSession(target)
      return await this.requireEngine().createTimer(target, draft, { createdBySessionId: sessionId })
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Change one timer.
   * @param sessionId - owner session.
   * @param id - timer identity.
   * @param patch - fields to change.
   * @returns the stored timer.
   */
  @Remote('updateTimer')
  async updateTimer(sessionId: string, id: string, patch: TimerPatch): Promise<TimerInstance> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireEngine().updateTimer(sessionId, id, patch)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Pause or resume one timer.
   * @param sessionId - owner session.
   * @param id - timer identity.
   * @param paused - true pauses.
   * @returns the stored timer.
   */
  @Remote('pauseTimer')
  async pauseTimer(sessionId: string, id: string, paused: boolean): Promise<TimerInstance> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireEngine().setTimerEnabled(sessionId, id, !paused)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Remove one timer.
   * @param sessionId - owner session.
   * @param id - timer identity.
   * @returns after the document write is durable.
   */
  @Remote('cancelTimer')
  async cancelTimer(sessionId: string, id: string): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      await this.requireEngine().cancelTimer(sessionId, id)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Create one timer preset.
   * @param sessionId - creating session.
   * @param draft - template fields.
   * @returns the stored preset.
   */
  @Remote('createTimerPreset')
  async createTimerPreset(sessionId: string, draft: TimerDraft): Promise<TimerPreset> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireEngine().createPreset(sessionId, draft, { createdBySessionId: sessionId })
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Change one timer preset. Adopted instances are unaffected.
   * @param sessionId - session changing the preset.
   * @param presetId - template identity.
   * @param patch - fields to replace.
   * @returns the stored preset.
   */
  @Remote('updateTimerPreset')
  async updateTimerPreset(sessionId: string, presetId: string, patch: TimerPatch): Promise<TimerPreset> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireEngine().updatePreset(sessionId, presetId, patch)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Adopt one preset into an independent timer.
   * @param sessionId - adopting session.
   * @param presetId - template identity.
   * @returns the stored timer.
   */
  @Remote('adoptTimerPreset')
  async adoptTimerPreset(sessionId: string, presetId: string): Promise<TimerInstance> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireEngine().adoptPreset(sessionId, presetId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Delete one timer preset.
   * @param sessionId - deleting session.
   * @param presetId - template identity.
   * @returns after the document write is durable.
   */
  @Remote('deleteTimerPreset')
  async deleteTimerPreset(sessionId: string, presetId: string): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      await this.requireEngine().deletePreset(sessionId, presetId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Create one absence watcher.
   * @param sessionId - owner session.
   * @param draft - watched kinds and quiet period.
   * @returns the stored watcher.
   */
  @Remote('createAbsence')
  async createAbsence(sessionId: string, draft: AbsenceDraft, targetSession?: string): Promise<AbsenceTimer> {
    try {
      await this.ready
      const target = await this.targetOwner(sessionId, targetSession ?? draft.targetSession)
      await this.requireKnownSession(target)
      return await this.requireEngine().createAbsence(target, draft, { createdBySessionId: sessionId })
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Change one absence watcher.
   * @param sessionId - owner session.
   * @param id - watcher identity.
   * @param patch - fields to change.
   * @returns the stored watcher.
   */
  @Remote('updateAbsence')
  async updateAbsence(sessionId: string, id: string, patch: AbsencePatch): Promise<AbsenceTimer> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireEngine().updateAbsence(sessionId, id, patch)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Remove one absence watcher.
   * @param sessionId - owner session.
   * @param id - watcher identity.
   * @returns after the document write is durable.
   */
  @Remote('cancelAbsence')
  async cancelAbsence(sessionId: string, id: string): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      await this.requireEngine().cancelAbsence(sessionId, id)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * List the custom-event rules one session owns.
   * @param sessionId - owner session.
   * @returns the stored rules.
   */
  @Remote('rules')
  async rulesFor(sessionId: string): Promise<readonly EventRule[]> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return this.requireRules().list(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Create one custom-event rule.
   * @param sessionId - owner session.
   * @param draft - declarative definition.
   * @returns the stored rule.
   */
  @Remote('createRule')
  async createRule(sessionId: string, draft: EventRuleDraft, targetSession?: string): Promise<EventRule> {
    try {
      await this.ready
      const target = await this.targetOwner(sessionId, targetSession ?? draft.targetSession)
      await this.requireKnownSession(target)
      return await this.requireRules().create(target, draft, { createdBySessionId: sessionId })
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Change one custom-event rule.
   * @param sessionId - owner session.
   * @param id - rule identity.
   * @param patch - fields to change.
   * @returns the stored rule.
   */
  @Remote('updateRule')
  async updateRule(sessionId: string, id: string, patch: EventRulePatch): Promise<EventRule> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireRules().update(sessionId, id, patch)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Evaluate one rule against a synthetic trigger without publishing.
   * @param sessionId - owner session.
   * @param id - rule identity.
   * @returns the evaluation report.
   */
  @Remote('testRule')
  async testRule(sessionId: string, id: string): Promise<RuleTestResult> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireRules().test(sessionId, id)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Pause or resume one rule.
   * @param sessionId - owner session.
   * @param id - rule identity.
   * @param paused - true pauses.
   * @returns the stored rule.
   */
  @Remote('pauseRule')
  async pauseRule(sessionId: string, id: string, paused: boolean): Promise<EventRule> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireRules().setEnabled(sessionId, id, !paused)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Resume one paused rule.
   * @param sessionId - owner session.
   * @param id - rule identity.
   * @returns the stored rule.
   */
  async resumeRule(sessionId: string, id: string): Promise<EventRule> {
    return await this.pauseRule(sessionId, id, false)
  }

  /**
   * Remove one custom-event rule.
   * @param sessionId - owner session.
   * @param id - rule identity.
   * @returns after the document write is durable.
   */
  @Remote('cancelRule')
  async cancelRule(sessionId: string, id: string): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      await this.requireRules().cancel(sessionId, id)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Accept one authenticated webhook call.
   * @param ruleId - target webhook rule.
   * @param token - shared secret supplied by the caller.
   * @param payload - request body.
   * @returns the evaluation report.
   */
  @Remote('webhook')
  async webhook(ruleId: string, token: string, payload: unknown): Promise<RuleTestResult> {
    try {
      await this.ready
      return await this.requireRules().ingestWebhook(ruleId, token, payload)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Explicitly subscribe or unsubscribe the owner to a generated rule kind. */
  @Remote('setRuleSubscribed')
  async setRuleSubscribed(sessionId: string, id: string, subscribed: boolean): Promise<EventRule> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireRules().setSubscribed(sessionId, id, subscribed)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Create one named subscription to a rule-generated event. */
  @Remote('ruleSubscriptionCreate')
  async ruleSubscriptionCreate(
    sessionId: string,
    ruleId: string,
    draft: RuleSubscriptionDraft,
  ): Promise<RuleSubscriptionRecord> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireRules().createSubscription(sessionId, ruleId, draft)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Change one named subscription to a rule-generated event. */
  @Remote('ruleSubscriptionUpdate')
  async ruleSubscriptionUpdate(
    sessionId: string,
    subscriptionId: string,
    patch: RuleSubscriptionPatch,
  ): Promise<RuleSubscriptionRecord> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.requireRules().updateSubscription(sessionId, subscriptionId, patch)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Remove one named subscription to a rule-generated event. */
  @Remote('ruleSubscriptionDelete')
  async ruleSubscriptionDelete(sessionId: string, subscriptionId: string): Promise<void> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      await this.requireRules().removeSubscription(sessionId, subscriptionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** List session groups visible to the caller. */
  @Remote('groups')
  async groupSnapshot(sessionId: string): Promise<GroupSnapshot> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      return this.enrichGroups(this.requireGroups().snapshotFor(sessionId))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** New-conversation picker data: joinable group names plus the caller's membership. */
  @Remote('groupPicker')
  async groupPicker(sessionId: string): Promise<GroupPickerSnapshot> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      return this.requireGroups().picker(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Create one global session group and join the caller. */
  @Remote('createGroup')
  async createGroup(sessionId: string, name: string): Promise<GroupSnapshot> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      await this.requireGroups().create(sessionId, name)
      return this.requireGroups().snapshotFor(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Rename one global session group. */
  @Remote('renameGroup')
  async renameGroup(sessionId: string, groupId: string, name: string): Promise<GroupSnapshot> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      await this.requireGroups().rename(sessionId, groupId, normalizeGroupName(name))
      return this.requireGroups().snapshotFor(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Delete one global session group. */
  @Remote('deleteGroup')
  async deleteGroup(sessionId: string, groupId: string): Promise<GroupSnapshot> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      await this.requireGroups().deleteGroup(sessionId, groupId)
      return this.requireGroups().snapshotFor(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Add one member to a global session group. */
  @Remote('addGroupMember')
  async addGroupMember(sessionId: string, groupId: string, targetSessionId: string): Promise<GroupSnapshot> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      await this.requireKnownSession(targetSessionId)
      await this.requireGroups().addMember(sessionId, groupId, targetSessionId)
      return this.requireGroups().snapshotFor(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Remove one member from a global session group. */
  @Remote('removeGroupMember')
  async removeGroupMember(sessionId: string, groupId: string, targetSessionId: string): Promise<GroupSnapshot> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      await this.requireGroups().removeMember(sessionId, groupId, targetSessionId)
      return this.requireGroups().snapshotFor(sessionId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Assign the caller's own session to a group it owns or may join, or clear it. */
  @Remote('assignSessionGroup')
  async assignSessionGroup(sessionId: string, groupId: string | null): Promise<void> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      await this.requireGroups().assignSelf(sessionId, groupId)
    } catch (error: unknown) {
      fail(error)
    }
  }


  /**
   * Read the read-only board of one global session group.
   * @param groupId - selected group; omitted selects the first group by creation order.
   * @returns columns, flows, revision, and server clock.
   */
  @Remote('groupBoard')
  async groupBoard(groupId?: string): Promise<GroupBoardSnapshot> {
    try {
      await this.ready
      return this.finishBoard(await this.requireBoard().snapshot(groupId, new AbortController().signal))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Candidate sessions for the add-member dialog. */
  @Remote('groupBoardCandidates')
  async groupBoardCandidates(groupId: string): Promise<GroupBoardCandidates> {
    try {
      await this.ready
      return await this.requireBoard().candidates(groupId)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Re-read one board entry and its raw detail. */
  @Remote('groupBoardEntry')
  async groupBoardEntry(groupId: string, sessionId: string, entryId: string): Promise<GroupBoardEntryDetail> {
    try {
      await this.ready
      return await this.requireBoard().entryDetail(groupId, sessionId, entryId, new AbortController().signal)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Read one older page of a single board column. */
  @Remote('groupBoardColumn')
  async groupBoardColumn(groupId: string, sessionId: string, before?: string): Promise<GroupBoardColumnPage> {
    try {
      await this.ready
      return await this.requireBoard().columnPage(groupId, sessionId, before, new AbortController().signal)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Hold one long poll until the board revision changes or about 15 seconds pass.
   * @param revision - revision the caller already rendered.
   * @returns the current revision, changed or timed out.
   */
  @Remote('groupBoardWait')
  async groupBoardWait(revision: number): Promise<number> {
    try {
      await this.ready
    } catch (error: unknown) {
      fail(error)
    }
    if (revision !== this.boardRevision) return this.boardRevision
    return await new Promise<number>((resolve) => {
      let settled = false
      const done = (next: number): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(next)
      }
      const timer = setTimeout(() => {
        this.boardWaiters.delete(done)
        done(this.boardRevision)
      }, 15_000)
      this.boardWaiters.add(done)
    })
  }

  /** Create one empty global group and return the board with it selected. */
  @Remote('boardCreateGroup')
  async boardCreateGroup(name: string): Promise<GroupBoardSnapshot> {
    try {
      await this.ready
      const group = await this.requireStore().createGroup(normalizeGroupName(name), Date.now())
      this.bumpBoardRevision()
      return this.finishBoard(await this.requireBoard().snapshot(group.id, new AbortController().signal))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Rename one global group. */
  @Remote('boardRenameGroup')
  async boardRenameGroup(groupId: string, name: string): Promise<GroupBoardSnapshot> {
    try {
      await this.ready
      await this.requireStore().renameGroup(groupId, normalizeGroupName(name), Date.now())
      this.bumpBoardRevision()
      return this.finishBoard(await this.requireBoard().snapshot(groupId, new AbortController().signal))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Delete one global group; its members become ungrouped. */
  @Remote('boardDeleteGroup')
  async boardDeleteGroup(groupId: string): Promise<GroupBoardSnapshot> {
    try {
      await this.ready
      await this.requireStore().deleteGroup(groupId)
      this.bumpBoardRevision()
      return this.finishBoard(await this.requireBoard().snapshot(undefined, new AbortController().signal))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Add one or more sessions to a group, moving each out of any previous group. */
  @Remote('boardAddMembers')
  async boardAddMembers(groupId: string, sessionIds: readonly string[]): Promise<GroupBoardSnapshot> {
    try {
      await this.ready
      await this.requireGroups().requireGroup(groupId)
      const unique = [...new Set(sessionIds)]
      for (const sessionId of unique) {
        await this.requireKnownSession(sessionId)
      }
      for (const sessionId of unique) {
        await this.requireStore().addGroupMember(groupId, sessionId, Date.now())
      }
      this.bumpBoardRevision()
      return this.finishBoard(await this.requireBoard().snapshot(groupId, new AbortController().signal))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Remove one member from a group; the session becomes ungrouped. */
  @Remote('boardRemoveMember')
  async boardRemoveMember(groupId: string, sessionId: string): Promise<GroupBoardSnapshot> {
    try {
      await this.ready
      await this.requireStore().removeGroupMember(groupId, sessionId, Date.now())
      this.bumpBoardRevision()
      return this.finishBoard(await this.requireBoard().snapshot(groupId, new AbortController().signal))
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Persistent Host settings. */
  @Remote('settings')
  async settings(): Promise<GateSettings> {
    try {
      await this.ready
      return this.requireStore().settings()
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Replace the HTTP-poll allowlist. */
  @Remote('updateSettings')
  async updateSettings(sessionId: string, httpPollAllowedHosts: readonly string[], publishDelivery?: DeliveryMode): Promise<GateSettings> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      const store = this.requireStore()
      const at = Date.now()
      if (publishDelivery !== undefined) await store.setPublishDelivery(publishDelivery, at)
      const hosts = [...new Set(httpPollAllowedHosts.map(host => host.trim().toLowerCase()).filter(host => host !== ''))]
      return await store.setHttpAllowedHosts(hosts, at)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Bulk-remove timer, preset, absence, and rule definitions matching a selector. */
  @Remote('cleanup')
  async cleanup(sessionId: string, filter: CleanupFilter): Promise<CleanupResult> {
    try {
      await this.ready
      this.requireAgent(sessionId)
      return await this.runCleanup(sessionId, filter)
    } catch (error: unknown) {
      fail(error)
    }
  }

  /**
   * Query the retained context-event log without mutating anything.
   * @param sessionId - caller session; results are limited to its session group.
   * @param filter - optional session/kind/rule/outcome/time filters and a limit.
   * @returns matching rows, the number scanned, and whether the limit truncated them.
   */
  @Remote('queryEvents')
  async queryEvents(sessionId: string, filter?: EventQueryFilter): Promise<EventQueryResult> {
    try {
      await this.ready
      await this.requireKnownSession(sessionId)
      return this.runEventQuery(sessionId, filter ?? {})
    } catch (error: unknown) {
      fail(error)
    }
  }

  /** Session tools: group members. */
  async sessionList(sessionId: string, signal: AbortSignal): Promise<readonly SessionInfo[]> {
    await this.ready
    this.requireAgent(sessionId)
    return await this.requireSessionTools().list(sessionId, signal)
  }

  /** Session tools: one history page. */
  async sessionRead(sessionId: string, targetSessionId: string, maxMessages: number, signal: AbortSignal): Promise<{
    readonly sessionId: string
    readonly title?: string
    readonly messages: readonly SessionMessage[]
    readonly hasMore: boolean
  }> {
    await this.ready
    this.requireAgent(sessionId)
    return await this.requireSessionTools().read(sessionId, targetSessionId, maxMessages, signal)
  }

  /** Session tools: queue one cross-session message. */
  async sessionSend(
    sessionId: string,
    targets: readonly string[],
    text: string,
    signal: AbortSignal,
    replyTo?: string,
    delivery: DeliveryMode = 'direct',
  ): Promise<readonly SessionSendResult[]> {
    await this.ready
    this.requireAgent(sessionId)
    return await this.requireSessionTools().send(sessionId, targets, text, signal, replyTo, delivery)
  }

  /** Session tools: create one new conversation. */
  async sessionCreate(sessionId: string, spec: Parameters<SessionTools['create']>[1], signal: AbortSignal): Promise<SessionCreateResult> {
    await this.ready
    this.requireAgent(sessionId)
    return await this.requireSessionTools().create(sessionId, spec, signal)
  }

  /** Turn subscriptions owned by one session plus watchers of its turns. */
  @Remote('turnList')
  async turnList(sessionId: string): Promise<TurnListSnapshot> {
    await this.ready
    await this.requireKnownSession(sessionId)
    try {
      const turns = this.requireTurns()
      let members: readonly SessionInfo[] = []
      try {
        members = await this.requireSessionTools().list(sessionId, new AbortController().signal)
      } catch {
        // A cold/reduced composition still shows the subscription list.
      }
      return { subscriptions: turns.list(sessionId), watchers: turns.watchers(sessionId), members }
    } catch (error: unknown) {
      this.failTurn(error)
    }
  }

  /** Add one or more same-group source sessions to the caller's turn subscription. */
  @Remote('turnSubscribe')
  async turnSubscribe(
    sessionId: string,
    sources: readonly string[],
    wake?: boolean,
    delivery?: DeliveryMode,
  ): Promise<TurnSubscriptionRecord> {
    await this.ready
    await this.requireKnownSession(sessionId)
    try {
      return await this.requireTurns().subscribe(sessionId, sources, {
        ...(wake === undefined ? {} : { wake }),
        ...(delivery === undefined ? {} : { delivery }),
      })
    } catch (error: unknown) {
      this.failTurn(error)
    }
  }

  /** Create one additional named subscription to the fixed turn-message event. */
  @Remote('turnSubscriptionCreate')
  async turnSubscriptionCreate(sessionId: string, draft: TurnSubscriptionDraft): Promise<TurnSubscriptionRecord> {
    await this.ready
    await this.requireKnownSession(sessionId)
    try {
      return await this.requireTurns().createSubscription(sessionId, draft)
    } catch (error: unknown) {
      this.failTurn(error)
    }
  }

  /** Change one named turn-message subscription. */
  @Remote('turnSubscriptionUpdate')
  async turnSubscriptionUpdate(
    sessionId: string,
    subscriptionId: string,
    patch: TurnSubscriptionPatch,
  ): Promise<TurnSubscriptionRecord> {
    await this.ready
    await this.requireKnownSession(sessionId)
    try {
      return await this.requireTurns().updateSubscription(sessionId, subscriptionId, patch)
    } catch (error: unknown) {
      this.failTurn(error)
    }
  }

  /** Remove a turn subscription, selected sources, or every subscription of the caller. */
  @Remote('turnUnsubscribe')
  async turnUnsubscribe(
    sessionId: string,
    selector: { readonly subscriptionId?: string; readonly sources?: readonly string[] },
  ): Promise<TurnUnsubscribeResult> {
    await this.ready
    await this.requireKnownSession(sessionId)
    try {
      return await this.requireTurns().unsubscribe(sessionId, selector)
    } catch (error: unknown) {
      this.failTurn(error)
    }
  }

  /** Pause or resume one owned turn subscription. */
  @Remote('turnPause')
  async turnSetEnabled(sessionId: string, subscriptionId: string, enabled: boolean): Promise<TurnSubscriptionRecord> {
    await this.ready
    await this.requireKnownSession(sessionId)
    try {
      return await this.requireTurns().setEnabled(sessionId, subscriptionId, enabled)
    } catch (error: unknown) {
      this.failTurn(error)
    }
  }

  /** Unified list of timer, absence, and rule definitions visible to one caller. */
  async contextList(sessionId: string, kind?: ContextDefinitionKind): Promise<readonly ContextDefinitionSummary[]> {
    await this.ready
    await this.requireKnownSession(sessionId)
    const store = this.requireStore()
    const requested = kind === undefined ? undefined : normalizeDefinitionKind(kind)
    const rows: ContextDefinitionSummary[] = []
    const visible = (ownerSessionId: string, createdBySessionId: string | undefined): boolean =>
      ownerSessionId === sessionId
      || (createdBySessionId === sessionId && this.requireGroups().sameGroup(sessionId, ownerSessionId))
    if (requested === undefined || requested === 'timer') {
      for (const timer of store.timers()) {
        if (!visible(timer.ownerSessionId, timer.createdBySessionId)) continue
        rows.push(timerSummary(timer))
      }
    }
    if (requested === undefined || requested === 'absence') {
      for (const absence of store.absences()) {
        if (!visible(absence.ownerSessionId, absence.createdBySessionId)) continue
        rows.push(absenceSummary(absence))
      }
    }
    if (requested === undefined || requested === 'rule') {
      for (const rule of store.rules()) {
        if (!visible(rule.ownerSessionId, rule.createdBySessionId)) continue
        rows.push(ruleSummary(rule))
      }
    }
    rows.sort((left, right) => (left.name.localeCompare(right.name)) || left.id.localeCompare(right.id))
    return rows
  }

  /** Cancel exactly one definition authorized by ownership, creation, or group ownership. */
  async contextCancel(sessionId: string, kind: ContextDefinitionKind, id: string): Promise<ContextCancelResult> {
    await this.ready
    await this.requireKnownSession(sessionId)
    const normalized = normalizeDefinitionKind(kind)
    if (typeof id !== 'string' || id.trim() === '') throw new DaybreakSentinelError('CONTEXT_UNKNOWN', 'definition id must be a non-empty string')
    const store = this.requireStore()
    const record = normalized === 'timer' ? store.timer(id)
      : normalized === 'absence' ? store.absence(id)
        : store.rule(id)
    if (record === undefined) {
      throw new DaybreakSentinelError('CONTEXT_UNKNOWN', `${normalized} ${JSON.stringify(id)} does not exist`, { id, kind: normalized })
    }
    const owner = record.ownerSessionId
    const createdBy = record.createdBySessionId
    const allowed = owner === sessionId
      || (createdBy === sessionId && this.requireGroups().sameGroup(sessionId, owner))
    if (!allowed) {
      throw new DaybreakSentinelError('TARGET_OUT_OF_GROUP', `session ${JSON.stringify(sessionId)} may not cancel ${normalized} ${JSON.stringify(id)}`, {
        sessionId, ownerSessionId: owner, kind: normalized, id,
      })
    }
    if (normalized === 'timer') await this.requireEngine().cancelTimer(owner, id)
    else if (normalized === 'absence') await this.requireEngine().cancelAbsence(owner, id)
    else await this.requireRules().cancel(owner, id)
    return { kind: normalized, id, ownerSessionId: owner }
  }

  /** Read-only event-log query used by the context_events tool. */
  async events(sessionId: string, filter: EventQueryFilter): Promise<EventQueryResult> {
    await this.ready
    await this.requireKnownSession(sessionId)
    return this.runEventQuery(sessionId, filter)
  }

  /** Open the document, compose the bus and engines, and own their teardown. */
  private async start(): Promise<void> {
    const store = await DaybreakSentinelStore.open(this.config.stateDir)
    const startedAt = Date.now()
    const futureFloor = latestFutureRuleTime(store)
    for (const agent of this.ctx.agents.list()) {
      // A live session observed after restart already existed when earlier
      // future rules were created, so it must not match them retroactively.
      store.markSessionSeen(agent.session.id, futureFloor === 0 ? startedAt : 0)
    }
    for (const sessionId of store.sessionIds()) {
      const record = store.session(sessionId)
      if (record.firstSeenAt !== undefined) continue
      // A migrated record predates this build's future-subscription feature.
      store.markSessionSeen(sessionId, 0)
    }
    if (store.settings().updatedAt === 0 && this.config.ruleHttpAllowedHosts.length > 0) {
      await store.setHttpAllowedHosts(this.config.ruleHttpAllowedHosts, Date.now())
    }
    const groups = new GroupService(store)
    this.ctx.inject(['sessionController', 'sessions', 'sessionTitle', 'workspaceRegistry', 'llm'], (scoped) => {
      this.sessionController = scoped.get('sessionController') as SessionControllerLike | undefined
      this.sessionTools = new SessionTools(scoped, store, groups, {
        deliver: async (request: SessionDeliveryRequest, delivery: DeliveryMode) => {
          await bus.deliver(request.targetSessionId, {
            kind: SESSION_MESSAGE_KIND,
            source: SESSION_MESSAGE_SOURCE,
            origin: { plugin: 'daybreak-sentinel.session', sessionId: request.envelope.senderSessionId },
            summary: `跨会话消息 ${request.envelope.messageId}`,
            params: { envelope: request.envelope, text: request.text },
            content: [{ type: 'text', text: request.text }],
            active: true,
          }, delivery)
          return { delivered: true }
        },
      })
      scoped.effect(() => () => { this.sessionTools = undefined }, 'daybreak-sentinel.session-tools')
    })
    const bus = new ContextBus({
      ctx: this.ctx,
      store,
      agentOf: (sessionId) => this.agentOf(sessionId),
      ensureAgent: async sessionId => await this.ensureAgent(sessionId),
      candidates: () => this.candidates(),
      defaults: this.config.context,
      maxEventsPerSnapshot: this.config.maxEventsPerSnapshot,
      maxSnapshotBytes: this.config.maxSnapshotBytes,
      batchMs: this.config.batchMs,
      maxWaitMs: this.config.maxWaitMs,
      onSettled: async (_outcome, event) => { await this.handleSettled(event) },
    })
    const engine = new TimeEngine({
      store,
      deliver: async (sessionId, input, delivery) => await bus.deliver(sessionId, input, delivery),
      onError: (message) => { this.ctx.logger.warn(`daybreak-sentinel: ${message}`) },
      maxTimersPerSession: this.config.maxTimersPerSession,
      maxPresets: this.config.maxPresets,
      maxAbsencesPerSession: this.config.maxAbsencesPerSession,
    })
    const rules = new RuleEngine({
      ctx: this.ctx,
      store,
      bus,
      onError: (message) => { this.ctx.logger.warn(`daybreak-sentinel: ${message}`) },
      maxRulesPerSession: this.config.maxRulesPerSession,
      httpAllowedHosts: () => store.settings().httpPollAllowedHosts,
      httpTimeoutMs: this.config.ruleHttpTimeoutMs,
      httpMaxBytes: this.config.ruleHttpMaxBytes,
    })
    const turns = new TurnSubscriptions({
      store: {
        list: () => store.turnSubscriptions(),
        put: async record => { await store.putTurnSubscription(record) },
        remove: async id => { await store.removeTurnSubscription(id) },
      },
      reader: {
        latestCursor: async sourceSessionId => await this.latestTurnCursor(sourceSessionId),
        completedTurn: async (sourceSessionId, turn, endSeq) => await this.completedTurn(sourceSessionId, turn, endSeq),
      },
      sink: {
        deliver: async delivery => await this.deliverTurn(delivery),
      },
      sameGroup: (subscriber, source) => groups.sameGroup(subscriber, source),
      groupIdOf: id => groups.groupIdOf(id),
      titleOf: async id => await this.titleOfSession(id),
      onError: (message, details) => {
        this.ctx.logger.warn(`daybreak-sentinel turns: ${message}`, details)
      },
    })
    this.store = store
    this.bus = bus
    this.engine = engine
    this.rules = rules
    this.groups = groups
    this.turns = turns
    this.board = new GroupBoard({
      groups: () => this.requireStore().groups(),
      group: id => this.requireStore().group(id),
      readEvents: async (sessionId, maxMessages, signal) => await this.readBoardEvents(sessionId, maxMessages, signal),
      sessionCreatedBy: id => this.requireStore().sessionCreatedBy(id),
      titleOf: async id => await this.titleOfSession(id),
      runningOf: id => this.agentOf(id)?.status === 'running',
      timers: () => this.requireStore().timers(),
      absences: () => this.requireStore().absences(),
      rules: () => this.requireStore().rules(),
      contextKinds: () => this.requireBus().listKinds(),
      isSubscribed: (sessionId, kind) => this.requireStore().subscription(sessionId, kind).enabled,
      queueBacklog: sessionId => this.requireStore().queue(sessionId).events.length,
      ruleSubscriptions: sessionId => this.requireRules().listSubscriptions(sessionId),
      turnSubscriptions: sessionId => this.requireTurns().list(sessionId).map(record => ({
        id: record.id,
        ...(record.name === undefined ? {} : { name: record.name }),
        enabled: record.enabled,
        ...(record.delivery === undefined ? {} : { delivery: record.delivery }),
        wake: record.wake,
        sources: record.sources.map(source => ({ sessionId: source.sessionId })),
      })),
      eventLog: sessionId => this.requireStore().events(sessionId),
      catalog: async () => await this.boardCatalog(),
    })
    const unobserveBoard = store.onChange(() => { this.bumpBoardRevision() })
    this.ctx.effect(() => unobserveBoard, 'daybreak-sentinel.board-store')
    this.ctx.effect(
      () => this.ctx.on('session/event', () => { this.bumpBoardRevision() }),
      'daybreak-sentinel.board-events',
    )
    bus.attach()
    rules.start()
    // Persisted queues outlive the process: re-arm them once the Session
    // controller is available so a buffered delivery from before the restart
    // still reaches its (possibly cold) target.
    this.ctx.inject(['sessionController'], (scoped) => {
      this.sessionController = scoped.get('sessionController') as SessionControllerLike | undefined
      if (this.closed) return
      bus.recover()
    })
    this.ctx.effect(
      () => this.ctx.on('session/event', (session, event) => {
        if (event.type !== 'turn/end') return
        if (!isRecord(event.data)) return
        const turn = event.data['turn']
        const reason = isRecord(event.data['reason']) ? event.data['reason']['kind'] : undefined
        if (typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 0) return
        const typedReason: TurnEndReason | undefined = typeof reason === 'string'
          && ['completed', 'aborted', 'error', 'blocked', 'forked'].includes(reason)
          ? reason as TurnEndReason
          : 'other'
        void turns.onTurnEnd({
          sourceSessionId: session.id,
          turn,
          seq: event.seq,
          ...(typedReason === undefined ? {} : { reason: typedReason }),
        }).catch((error: unknown) => {
          this.ctx.logger.warn(`daybreak-sentinel turns: turn/end handling failed: ${describeError(error)}`)
        })
      }),
      'daybreak-sentinel.turns',
    )
    this.ctx.effect(
      () => this.ctx.on('agent/created', ({ agent }) => {
        // A session created while the gate runs is newer than every future rule
        // that exists now, including one created in the same millisecond.
        store.markSessionSeen(agent.session.id, Math.max(Date.now(), latestFutureRuleTime(store) + 1))
      }),
      'daybreak-sentinel.sessions',
    )
    this.ctx.effect(() => () => {
      this.closed = true
      if (this.scheduleTimer !== undefined) clearInterval(this.scheduleTimer)
      this.scheduleTimer = undefined
      return this.pumpChain.then(() => {
        rules.dispose()
        this.rules = undefined
        this.engine = undefined
        bus.dispose()
        this.bus = undefined
        this.store = undefined
        this.groups = undefined
        this.board = undefined
        for (const waiter of [...this.boardWaiters]) {
          this.boardWaiters.delete(waiter)
          try { waiter(this.boardRevision) } catch { /* already settled */ }
        }
        this.turns = undefined
        this.sessionController = undefined
      }, () => {
        rules.dispose()
        this.rules = undefined
        this.engine = undefined
        bus.dispose()
        this.bus = undefined
        this.store = undefined
        this.groups = undefined
        this.board = undefined
        for (const waiter of [...this.boardWaiters]) {
          this.boardWaiters.delete(waiter)
          try { waiter(this.boardRevision) } catch { /* already settled */ }
        }
        this.turns = undefined
        this.sessionController = undefined
      })
    }, 'daybreak-sentinel.lifecycle')
    // Recovery decides which persisted timers are still due; the scheduler must
    // not tick against that pre-recovery state. Starting it afterwards keeps one
    // firing per timer even when recovery has to deliver a catch-up event.
    await engine.recover()
    if (this.closed) return
    this.scheduleTimer = setInterval(() => { this.pump() }, this.config.tickMs)
  }

  /** Queue one scheduler tick after the previous one, containing every failure. */
  private pump(): void {
    this.pumpChain = this.pumpChain.then(async () => {
      if (this.closed) return
      try {
        await this.engine?.tick()
      } catch (error: unknown) {
        this.ctx.logger.warn(`daybreak-sentinel: timer tick failed: ${describeError(error)}`)
      }
      if (this.closed) return
      try {
        await this.rules?.tick()
      } catch (error: unknown) {
        this.ctx.logger.warn(`daybreak-sentinel: rule tick failed: ${describeError(error)}`)
      }
    }, () => undefined)
  }

  /**
   * Compose one session's context snapshot.
   * @param sessionId - target session.
   * @returns registered kinds, parameter values, the log, and owned rules.
   */
  private buildSnapshot(sessionId: string): ContextSnapshot {
    const store = this.requireStore()
    const bus = this.requireBus()
    const queue = store.queue(sessionId)
    const contexts: ContextEntry[] = bus.listKinds().map((kind) => {
      const subscription = store.subscription(sessionId, kind.kind)
      const records = store.contextSubscriptionsForKind(sessionId, kind.kind)
      const enabled = records.some(record => record.enabled)
      return {
        kind: kind.kind,
        nameZh: kind.nameZh,
        description: kind.description,
        ttlMs: kind.ttlMs,
        backlog: queue.events.filter(event => event.kind === kind.kind).length,
        enabledBy: { [sessionId]: enabled },
        parameters: kind.parameters.map(parameter => wireParameter(parameter, sessionId)),
        params: records[0]?.params ?? subscription.params,
        ...(records[0]?.delivery === undefined ? {} : { delivery: records[0].delivery }),
        ...(records.length === 0 ? {} : { contextSubscriptions: records }),
        subscribed: enabled,
      }
    })
    return {
      contexts,
      events: store.events(sessionId),
      rules: this.requireRules().list(sessionId),
      ruleSubscriptions: this.requireRules().listSubscriptions(sessionId),
    }
  }

  /**
   * Resolve the live Agent behind one session.
   * @param sessionId - session identity.
   * @returns the live Agent.
   * @throws DaybreakSentinelError `SESSION_NOT_FOUND` when no Agent owns the id.
   */
  /**
   * Resolve the definition owner for a cross-session create request. A known
   * but offline group member is a valid target: its definition fires into the
   * durable queue and is delivered when that session next runs.
   */
  private async targetOwner(callerSessionId: string, targetSessionId: string | undefined): Promise<string> {
    const target = targetSessionId ?? callerSessionId
    if (target !== callerSessionId) {
      this.requireGroups().assertSameGroup(callerSessionId, target)
      await this.requireKnownSession(target)
    }
    return target
  }

  /** Read the latest closed turn boundary for one source, live or cold. */
  private async latestTurnCursor(sourceSessionId: string): Promise<TurnCursor | undefined> {
    const events = await this.readTurnEvents(sourceSessionId)
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.type !== 'turn/end' || !isRecord(event.data)) continue
      const turn = event.data['turn']
      if (typeof turn === 'number' && Number.isSafeInteger(turn) && turn >= 0) return { turn, seq: event.seq }
    }
    return undefined
  }

  /** Resolve exactly one completed source turn. */
  private async completedTurn(sourceSessionId: string, turn: number, endSeq: number): Promise<ReturnType<typeof extractCompletedTurn>> {
    const events = await this.readTurnEvents(sourceSessionId)
    return extractCompletedTurn(events, { sourceSessionId, turn, endSeq })
  }

  /** Read one Session log from a live Agent or the Host Session catalog. */
  private async readTurnEvents(sourceSessionId: string): Promise<readonly TurnLogEvent[]> {
    const agent = this.agentOf(sourceSessionId)
    if (agent !== undefined) {
      return agent.session.snapshotEvents().map(event => ({ type: event.type, seq: event.seq, data: event.data }))
    }
    const controller = this.ctx.get('sessionController') as {
      events(request: { readonly address: { readonly kind: 'session'; readonly sessionId: string }; readonly maxMessages?: number }, signal: AbortSignal): Promise<{
        readonly records: readonly { readonly type: 'event'; readonly event: { readonly type: string; readonly seq: number; readonly data: unknown } }[]
      }>
    } | undefined
    if (controller === undefined) {
      throw new DaybreakSentinelError('TURN_READ_FAILED', 'session controller is unavailable for a cold turn read', { sourceSessionId })
    }
    const page = await controller.events({
      address: { kind: 'session', sessionId: sourceSessionId },
      maxMessages: 1000,
    }, new AbortController().signal)
    return page.records
      .filter(record => record.type === 'event')
      .map(record => ({ type: record.event.type, seq: record.event.seq, data: record.event.data }))
  }

  /** Queue one completed-turn transcript message for its subscriber. */
  private async deliverTurn(delivery: TurnDelivery): Promise<{
    readonly accepted: boolean
    readonly duplicate?: boolean
  }> {
    const sourceTitle = await this.titleOfSession(delivery.sourceSessionId)
    const eventId = await this.requireBus().deliver(delivery.subscriberSessionId, {
      kind: TURN_MESSAGE_KIND,
      source: TURN_MESSAGE_SOURCE,
      origin: { plugin: 'daybreak-sentinel.turn', sessionId: delivery.sourceSessionId },
      summary: `来自会话 ${sourceTitle ?? delivery.sourceSessionId} 的 turn ${String(delivery.turn)} 消息`,
      params: {
        envelope: delivery.envelope,
        turn: delivery.turn,
        messageId: delivery.message.messageId,
        text: delivery.message.text,
      },
      content: [{ type: 'text', text: delivery.message.text }],
      active: delivery.active,
      dedupeKey: delivery.dedupeKey,
    }, delivery.delivery)
    return eventId === undefined && delivery.delivery === 'queue'
      ? { accepted: true, duplicate: true }
      : { accepted: true }
  }

  /** Convert a turn-engine refusal into the DaybreakSentinel wire vocabulary. */
  private failTurn(error: unknown): never {
    if (error instanceof TurnSubscriptionError) {
      throw new DaybreakSentinelError(error.code, error.message, error.details)
    }
    fail(error)
  }

  /** Read-only log query scoped to the caller's session group. */
  private runEventQuery(callerSessionId: string, filter: EventQueryFilter): EventQueryResult {
    const scope = this.cleanupScope(callerSessionId)
    if (filter.sessionId !== undefined && !scope.has(filter.sessionId)) {
      throw new DaybreakSentinelError('SESSION_OUT_OF_GROUP', `session ${JSON.stringify(filter.sessionId)} is outside the caller's session group`, {
        callerSessionId, targetSessionId: filter.sessionId,
      })
    }
    const sessions = filter.sessionId === undefined ? [...scope] : [filter.sessionId]
    const kind = filter.ruleId === undefined ? filter.kind : ruleKind(filter.ruleId)
    const since = filter.since === undefined ? undefined : parseQueryInstant(filter.since, 'since')
    const until = filter.until === undefined ? undefined : parseQueryInstant(filter.until, 'until')
    const limit = Math.max(1, Math.min(200, Math.trunc(filter.limit ?? 50)))
    const store = this.requireStore()
    const rows: EventQueryRow[] = []
    let scanned = 0
    for (const sid of sessions) {
      for (const entry of store.events(sid)) {
        scanned += 1
        if (kind !== undefined && entry.kind !== kind) continue
        if (filter.outcome !== undefined && entry.outcome !== filter.outcome) continue
        if (since !== undefined && entry.at < since) continue
        if (until !== undefined && entry.at > until) continue
        rows.push({
          ...entry,
          sessionId: sid,
          ...(entry.outcome === 'failed' && entry.detail !== undefined ? { failureReason: entry.detail } : {}),
        })
      }
    }
    rows.sort((left, right) => right.at - left.at)
    return { rows: rows.slice(0, limit), scanned, truncated: rows.length > limit }
  }

  /** Bulk-remove matching definitions and purge rule-generated routing. */
  private async runCleanup(callerSessionId: string, filter: CleanupFilter): Promise<CleanupResult> {
    const kinds = new Set<CleanupKind>(filter.kinds ?? ['timer', 'preset', 'absence', 'rule'])
    for (const kind of kinds) {
      if (kind !== 'timer' && kind !== 'preset' && kind !== 'absence' && kind !== 'rule') {
        throw new DaybreakSentinelError('CLEANUP_INVALID', `cleanup kind ${JSON.stringify(kind)} is invalid`, { kind })
      }
    }
    const name = filter.name?.trim().toLowerCase()
    const tag = filter.tag?.trim().toLowerCase()
    const testData = filter.testData === true
    const dryRun = filter.dryRun === true
    if (!testData && (name === undefined || name === '') && (tag === undefined || tag === '')) {
      throw new DaybreakSentinelError('CLEANUP_INVALID', 'cleanup needs name, tag, or testData=true')
    }
    const scope = this.cleanupScope(callerSessionId)
    const inScope = (ownerSessionId: string | undefined): boolean => ownerSessionId !== undefined && scope.has(ownerSessionId)
    const matches = (item: { readonly name?: string; readonly tag?: string }): boolean => {
      if (testData) {
        const itemTag = item.tag?.toLowerCase() ?? ''
        const itemName = item.name?.toLowerCase() ?? ''
        return itemTag.startsWith('test') || itemName.startsWith('test') || itemName.startsWith('测试')
      }
      if (name !== undefined && name !== '' && !(item.name?.toLowerCase().includes(name) ?? false)) return false
      if (tag !== undefined && tag !== '' && !(item.tag?.toLowerCase().includes(tag) ?? false)) return false
      return true
    }
    const store = this.requireStore()
    const matched: Record<CleanupKind, CleanupPreviewEntry[]> = {
      timer: [], preset: [], absence: [], rule: [],
    }
    if (kinds.has('timer')) {
      for (const timer of store.timers()) {
        if (!inScope(timer.ownerSessionId) || !matches(timer)) continue
        matched.timer.push(await this.previewEntry(timer.ownerSessionId, {
          id: timer.id, name: timer.name, ...(timer.tag === undefined ? {} : { tag: timer.tag }),
        }))
      }
    }
    if (kinds.has('preset')) {
      for (const preset of store.presets()) {
        if (!inScope(preset.ownerSessionId) || !matches(preset)) continue
        matched.preset.push(await this.previewEntry(preset.ownerSessionId, {
          id: preset.id, name: preset.name, ...(preset.tag === undefined ? {} : { tag: preset.tag }),
        }))
      }
    }
    if (kinds.has('absence')) {
      for (const absence of store.absences()) {
        const display = { name: absence.name ?? '', ...(absence.tag === undefined ? {} : { tag: absence.tag }) }
        if (!inScope(absence.ownerSessionId) || !matches(display)) continue
        matched.absence.push(await this.previewEntry(absence.ownerSessionId, {
          id: absence.id, name: absence.name ?? '(未命名)', ...(absence.tag === undefined ? {} : { tag: absence.tag }),
        }))
      }
    }
    if (kinds.has('rule')) {
      for (const rule of store.rules()) {
        if (!inScope(rule.ownerSessionId) || !matches(rule)) continue
        matched.rule.push(await this.previewEntry(rule.ownerSessionId, {
          id: rule.id, name: rule.name, ...(rule.tag === undefined ? {} : { tag: rule.tag }),
        }))
      }
    }
    if (dryRun) {
      return { removed: { timer: [], preset: [], absence: [], rule: [] }, dryRun: true, preview: matched }
    }
    const rules = this.requireRules()
    const removed: Record<CleanupKind, string[]> = { timer: [], preset: [], absence: [], rule: [] }
    for (const entry of matched.timer) {
      await store.purgeDirectQueue('agent.timer', 'timerId', entry.id)
      await store.removeTimer(entry.id)
      removed.timer.push(entry.id)
    }
    for (const entry of matched.preset) {
      await store.removePreset(entry.id)
      removed.preset.push(entry.id)
    }
    for (const entry of matched.absence) {
      await store.purgeDirectQueue('agent.absence', 'absenceId', entry.id)
      await store.removeAbsence(entry.id)
      removed.absence.push(entry.id)
    }
    for (const entry of matched.rule) {
      await rules.removeRule(entry.id)
      removed.rule.push(entry.id)
    }
    return { removed }
  }

  /** Add the owning session and its readable title to one cleanup preview row. */
  private async previewEntry(
    ownerSessionId: string,
    entry: { readonly id: string; readonly name: string; readonly tag?: string },
  ): Promise<CleanupPreviewEntry> {
    const ownerTitle = await this.titleOfSession(ownerSessionId)
    return {
      ...entry,
      ownerSessionId,
      ...(ownerTitle === undefined ? {} : { ownerTitle }),
    }
  }

  /** Read one session's display title without failing the caller. */
  private async titleOfSession(sessionId: string): Promise<string | undefined> {
    const agent = this.agentOf(sessionId)
    if (agent !== undefined) {
      try {
        const titles = this.ctx.get('sessionTitle') as
          | { get(session: unknown): { readonly title: string } | undefined }
          | undefined
        const title = titles?.get(agent.session)?.title
        if (typeof title === 'string' && title !== '') return title
      } catch {
        // The optional title projection is absent in reduced compositions.
      }
    }
    try {
      const controller = this.ctx.get('sessionController') as
        | {
            projections(request: { readonly sessionId: string }, signal: AbortSignal): Promise<
              | { readonly values: { readonly title?: unknown } }
              | null
            >
          }
        | undefined
      const projections = await controller?.projections({ sessionId }, new AbortController().signal)
      const title = projections?.values.title
      if (typeof title === 'string' && title !== '') return title
    } catch {
      // A cold projection read must not turn a preview into a different failure.
    }
    return undefined
  }

  /** Sessions whose definitions a cleanup run may remove: the caller and its one session group. */
  private cleanupScope(callerSessionId: string): ReadonlySet<string> {
    const scope = new Set<string>([callerSessionId])
    const groupId = this.requireGroups().groupIdOf(callerSessionId)
    if (groupId === undefined) return scope
    const group = this.requireGroups().requireGroup(groupId)
    for (const memberId of group.memberSessionIds) scope.add(memberId)
    return scope
  }

  /**
   * Route one settled queued event to the engine that owns its definition.
   * @param event - the consumed or dropped event.
   */
  private async handleSettled(event: ContextEvent): Promise<void> {
    try {
      if (event.kind === TIMER_EVENT_KIND || event.kind === ABSENCE_EVENT_KIND) {
        await this.engine?.settlePendingRetire(event)
      } else if (event.kind.startsWith(RULE_KIND_PREFIX)) {
        await this.rules?.settlePendingRetire(event)
      }
    } catch (error: unknown) {
      this.ctx.logger.warn(`daybreak-sentinel: retire after settle failed: ${describeError(error)}`)
    }
  }

  private requireAgent(sessionId: string): Agent {
    const agent = this.agentOf(sessionId)
    if (agent === undefined) {
      throw new DaybreakSentinelError('SESSION_NOT_FOUND', `session ${JSON.stringify(sessionId)} is not live`, { sessionId })
    }
    return agent
  }

  /**
   * Resolve a live Agent, loading the persisted Session through the Host
   * Session controller when it is not currently open. Direct delivery uses
   * this: a group member is never classified as an offline queue target.
   */
  private async ensureAgent(sessionId: string): Promise<Agent> {
    const live = this.agentOf(sessionId)
    if (live !== undefined) return live
    const controller = this.sessionController
    if (controller?.resolveAgent === undefined) {
      throw new DaybreakSentinelError('SESSION_NOT_FOUND', `session ${JSON.stringify(sessionId)} cannot be loaded; session-controller has no resolveAgent`, { sessionId })
    }
    let resolved: Awaited<ReturnType<NonNullable<typeof controller.resolveAgent>>>
    try {
      resolved = await controller.resolveAgent(SessionId(sessionId))
    } catch (error: unknown) {
      throw new DaybreakSentinelError('SESSION_NOT_FOUND', `session ${JSON.stringify(sessionId)} could not be loaded: ${describeError(error)}`, {
        sessionId,
      })
    }
    if (resolved.agent === undefined) {
      throw new DaybreakSentinelError('SESSION_NOT_FOUND', resolved.error.message
        ?? `session ${JSON.stringify(sessionId)} could not be loaded`, {
        sessionId, ...(resolved.error.code === undefined ? {} : { reason: resolved.error.code }),
      })
    }
    return resolved.agent
  }

  /**
   * Validate a Session identity for group management. A blank or cold Session
   * has no live Agent, so this accepts any Session the Host catalog still
   * knows; group state is not message history and must work before the first turn.
   * @param sessionId - Session the caller names.
   * @throws DaybreakSentinelError `SESSION_NOT_FOUND` or `GROUP_INVALID` for an unknown or blank id.
   */
  private async requireKnownSession(sessionId: string): Promise<void> {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      throw new DaybreakSentinelError('GROUP_INVALID', 'session id must be a non-empty string')
    }
    if (this.agentOf(sessionId) !== undefined) return
    try {
      const sessions = this.ctx.get('sessions') as { get(id: SessionId): unknown } | undefined
      if (sessions?.get(SessionId(sessionId)) !== undefined) return
    } catch {
      // The optional Host Session store is absent in reduced compositions.
    }
    try {
      const controller = this.ctx.get('sessionController') as {
        list(request: { readonly cursor?: string }, signal: AbortSignal): Promise<{
          readonly items: readonly { readonly sessionId: string }[]
        }>
      } | undefined
      if (controller !== undefined) {
        const listed = await controller.list({}, new AbortController().signal)
        if (listed.items.some(item => item.sessionId === sessionId)) return
      }
    } catch {
      // Catalog failures must not turn an otherwise valid group read into a different failure.
    }
    throw new DaybreakSentinelError('SESSION_NOT_FOUND', `session ${JSON.stringify(sessionId)} is not known`, { sessionId })
  }

  private agentOf(sessionId: string): Agent | undefined {
    return this.ctx.agents.get(SessionId(sessionId))
  }

  /** Every session a publication may target: live Agents plus persisted state. */
  private candidates(): readonly string[] {
    const ids = new Set<string>()
    for (const agent of this.ctx.agents.list()) ids.add(agent.session.id)
    for (const id of this.requireStore().sessionIds()) ids.add(id)
    return [...ids]
  }

  private requireStore(): DaybreakSentinelStore {
    if (this.store === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.store
  }

  private requireBus(): ContextBus {
    if (this.bus === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.bus
  }

  private requireEngine(): TimeEngine {
    if (this.engine === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.engine
  }

  private requireRules(): RuleEngine {
    if (this.rules === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.rules
  }

  private requireTurns(): TurnSubscriptions {
    if (this.turns === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.turns
  }

  /** Add live titles and running state to group members for the management page. */
  private enrichGroups(snapshot: GroupSnapshot): GroupSnapshot {
    let titles: { get(session: unknown): { readonly title: string } | undefined } | undefined
    try {
      titles = this.ctx.get('sessionTitle') as typeof titles
    } catch {
      titles = undefined
    }
    return {
      ...snapshot,
      groups: snapshot.groups.map(group => ({
        ...group,
        members: group.members.map((member) => {
          const live = this.ctx.agents.get(SessionId(member.sessionId))
          const title = live === undefined ? undefined : titles?.get(live.session)?.title
          return live === undefined
            ? member
            : {
              ...member,
              running: true,
              ...(title === undefined ? {} : { title }),
            }
        }),
      })),
    }
  }


  /** Add revision and server clock to one board projection. */
  private finishBoard(build: GroupBoardBuild): GroupBoardSnapshot {
    return { ...build, revision: this.boardRevision, serverNow: Date.now() }
  }

  /** Advance the board revision and release every held long poll. */
  private bumpBoardRevision(): void {
    this.boardRevision += 1
    for (const waiter of [...this.boardWaiters]) {
      this.boardWaiters.delete(waiter)
      try {
        waiter(this.boardRevision)
      } catch {
        // A released waiter is already settled; ignore it.
      }
    }
  }

  /** Optional Session Controller used for cold and live board reads. */
  private boardController(): SessionControllerLike | undefined {
    if (this.sessionController?.events !== undefined) return this.sessionController
    try {
      return this.ctx.get('sessionController') as SessionControllerLike | undefined
    } catch {
      return undefined
    }
  }

  /** Read one Session log through the Session Controller, live or cold. */
  private async readBoardEvents(sessionId: string, maxMessages: number, signal: AbortSignal, throughSeq?: number): Promise<{
    readonly records: readonly BoardEventRecord[]
    readonly hasMore: boolean
  }> {
    const controller = this.boardController()
    if (controller?.events === undefined) return { records: [], hasMore: false }
    try {
      const page = await controller.events({
        address: { kind: 'session', sessionId },
        maxMessages,
        ...(throughSeq === undefined ? {} : { throughSeq }),
      }, signal)
      return {
        records: page.records
          .filter(record => record.type === 'event')
          .map(record => ({
            seq: record.event.seq,
            time: record.event.time,
            type: record.event.type,
            data: record.event.data,
          })),
        hasMore: page.hasMore,
      }
    } catch (error: unknown) {
      this.ctx.logger.warn('daybreak-sentinel board: cannot read ' + sessionId + ': ' + describeError(error))
      return { records: [], hasMore: false }
    }
  }

  /** Known session catalog for the add-member dialog, live and cold. */
  private async boardCatalog(): Promise<readonly BoardCatalogSession[]> {
    const rows = new Map<string, BoardCatalogSession>()
    for (const agent of this.ctx.agents.list()) {
      rows.set(agent.session.id, {
        sessionId: agent.session.id,
        running: agent.status === 'running',
        blank: false,
        updatedAt: 0,
      })
    }
    for (const sessionId of this.requireStore().sessionIds()) {
      if (rows.has(sessionId)) continue
      rows.set(sessionId, { sessionId, running: false, blank: false, updatedAt: 0 })
    }
    const controller = this.boardController()
    if (controller?.list !== undefined) {
      try {
        const listed = await controller.list({}, new AbortController().signal)
        for (const item of listed.items) {
          const existing = rows.get(item.sessionId)
          rows.set(item.sessionId, {
            sessionId: item.sessionId,
            ...(existing?.title === undefined ? {} : { title: existing.title }),
            ...(item.cwd === undefined ? {} : { cwd: item.cwd }),
            running: item.running || existing?.running === true,
            blank: item.blank,
            updatedAt: item.updatedAt,
          })
        }
      } catch {
        // A missing catalog leaves live Agents and persisted sessions visible.
      }
    }
    const result: BoardCatalogSession[] = []
    for (const row of rows.values()) {
      const title = await this.titleOfSession(row.sessionId)
      const createdBySessionId = this.requireStore().sessionCreatedBy(row.sessionId)
      result.push({
        ...row,
        ...(title === undefined ? {} : { title }),
        ...(createdBySessionId === undefined ? {} : { createdBySessionId }),
      })
    }
    return result
  }

  private requireBoard(): GroupBoard {
    if (this.board === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.board
  }

  private requireGroups(): GroupService {
    if (this.groups === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.groups
  }

  private requireSessionTools(): SessionTools {
    if (this.sessionTools === undefined) throw new Error('daybreak-sentinel is not ready')
    return this.sessionTools
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeDefinitionKind(kind: string): ContextDefinitionKind {
  if (kind === 'timer' || kind === 'absence' || kind === 'rule') return kind
  throw new DaybreakSentinelError('PARAM_INVALID', `definition kind ${JSON.stringify(kind)} must be timer, absence, or rule`, { kind })
}

function scheduleSummary(schedule: TimerInstance['schedule']): string {
  switch (schedule.kind) {
    case 'once': return `一次性 ${new Date(schedule.at).toISOString()}`
    case 'after': return `延时 ${String(Math.round(schedule.afterMs / 1000))} 秒`
    case 'seconds': return `每 ${String(schedule.everySeconds)} 秒`
    case 'rrule': return `RRULE ${schedule.rrule.replaceAll('\n', ' ')}`
  }
}

function remainingFires(maxFires: number | undefined, firedCount: number | undefined): number | undefined {
  return maxFires === undefined || maxFires <= 0 ? undefined : Math.max(0, maxFires - (firedCount ?? 0))
}

function timerSummary(timer: TimerInstance): ContextDefinitionSummary {
  const remaining = remainingFires(timer.maxFires, timer.firedCount)
  return {
    id: timer.id,
    kind: 'timer',
    name: timer.name,
    enabled: timer.enabled,
    status: timer.pendingRetire !== undefined ? '等待最终事件回收' : timer.enabled ? '启用' : '暂停',
    summary: scheduleSummary(timer.schedule),
    ...(timer.nextDueAt === null ? {} : { nextDueAt: timer.nextDueAt }),
    firedCount: timer.firedCount,
    ...(remaining === undefined ? {} : { remainingFires: remaining }),
    ...(timer.tag === undefined ? {} : { tag: timer.tag }),
    ...(timer.delivery === undefined ? {} : { delivery: timer.delivery }),
    ownerSessionId: timer.ownerSessionId,
    ...(timer.createdBySessionId === undefined ? {} : { createdBySessionId: timer.createdBySessionId }),
  }
}

function absenceSummary(absence: AbsenceTimer): ContextDefinitionSummary {
  const remaining = remainingFires(absence.maxFires, absence.firedCount)
  return {
    id: absence.id,
    kind: 'absence',
    name: absence.name ?? '(未命名)',
    enabled: absence.enabled,
    status: !absence.enabled ? '暂停' : absence.fired ? '已触发，待重新武装' : '启用',
    summary: `安静 ${String(Math.round(absence.quietMs / 1000))} 秒 · ${absence.kinds.join(', ') || '全部事件'}`,
    firedCount: absence.firedCount ?? 0,
    ...(remaining === undefined ? {} : { remainingFires: remaining }),
    ...(absence.tag === undefined ? {} : { tag: absence.tag }),
    ...(absence.delivery === undefined ? {} : { delivery: absence.delivery }),
    ownerSessionId: absence.ownerSessionId,
    ...(absence.createdBySessionId === undefined ? {} : { createdBySessionId: absence.createdBySessionId }),
  }
}

function ruleSummary(rule: EventRule): ContextDefinitionSummary {
  const remaining = remainingFires(rule.maxFires, rule.fireCount)
  const trigger = rule.trigger.kind === 'time' ? 'time'
    : rule.trigger.kind === 'absence' ? 'absence'
      : rule.trigger.kind === 'internal' ? `internal ${rule.trigger.event}`
        : rule.trigger.kind
  return {
    id: rule.id,
    kind: 'rule',
    name: rule.name,
    enabled: rule.enabled,
    status: rule.pendingRetire !== undefined ? '等待最终事件回收' : rule.enabled ? '启用' : '暂停',
    summary: trigger,
    ...(rule.nextDueAt === undefined ? {} : { nextDueAt: rule.nextDueAt }),
    firedCount: rule.fireCount,
    ...(remaining === undefined ? {} : { remainingFires: remaining }),
    ...(rule.tag === undefined ? {} : { tag: rule.tag }),
    ...(rule.delivery === undefined ? {} : { delivery: rule.delivery }),
    ownerSessionId: rule.ownerSessionId,
    ...(rule.createdBySessionId === undefined ? {} : { createdBySessionId: rule.createdBySessionId }),
  }
}

/**
 * Latest creation time of the stored future-session rules.
 * @param store - gate document.
 * @returns the newest rule time, or 0 when there is none.
 */
function latestFutureRuleTime(store: DaybreakSentinelStore): number {
  return store.futureSubscriptions().reduce((latest, rule) => Math.max(latest, rule.createdAt), 0)
}

/** Parse one ISO-8601 query bound. */
function parseQueryInstant(value: string, label: string): number {
  const epoch = Date.parse(value)
  if (!Number.isFinite(epoch)) {
    throw new DaybreakSentinelError('QUERY_INVALID', `${label} must be an ISO-8601 instant`, { label })
  }
  return epoch
}

/**
 * Project one registration parameter onto its wire schema.
 * @param parameter - provider declaration.
 * @param sessionId - session whose options are resolved.
 * @returns the JSON-serializable schema.
 */
function wireParameter(parameter: EventParameterRegistration, sessionId: string): EventParameterSchema {
  const options = parameter.options ?? parameter.optionsProvider?.(sessionId) ?? []
  return {
    key: parameter.key,
    labelZh: parameter.labelZh,
    ...(parameter.labelEn === undefined ? {} : { labelEn: parameter.labelEn }),
    type: parameter.type,
    ...(parameter.multiple === undefined ? {} : { multiple: parameter.multiple }),
    ...(parameter.allowAll === undefined ? {} : { allowAll: parameter.allowAll }),
    ...(parameter.allowFuture === undefined ? {} : { allowFuture: parameter.allowFuture }),
    ...(options.length === 0 ? {} : { options: options.map(option => ({ ...option })) }),
    ...(parameter.description === undefined ? {} : { description: parameter.description }),
  }
}

/**
 * Validate one subscription parameter record against a kind's schema.
 * @param parameters - provider-declared schema.
 * @param values - caller-supplied values.
 * @returns a detached, validated record.
 * @throws DaybreakSentinelError `PARAM_UNKNOWN` or `PARAM_INVALID`.
 */
function validateParameterValues(
  parameters: readonly EventParameterRegistration[],
  values: EventParameterValues,
  sessionId: string,
): EventParameterValues {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new DaybreakSentinelError('PARAM_INVALID', 'subscription params must be an object')
  }
  const known = new Map(parameters.map(parameter => [parameter.key, parameter]))
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    const schema = known.get(key)
    if (schema === undefined) {
      throw new DaybreakSentinelError('PARAM_UNKNOWN', `context kind does not declare subscription parameter ${JSON.stringify(key)}`, { key })
    }
    out[key] = validateParameterValue(
      schema,
      value,
      schema.options ?? schema.optionsProvider?.(sessionId) ?? [],
    )
  }
  return out
}

function validateParameterValue(
  schema: EventParameterRegistration,
  value: unknown,
  options: readonly { readonly value: string }[],
): unknown {
  switch (schema.type) {
    case 'session':
    case 'source': {
      if (schema.multiple === true) {
        if (!Array.isArray(value) || value.length === 0 || value.some(entry => typeof entry !== 'string' || entry === '')) {
          throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} must be a non-empty string array`, { key: schema.key })
        }
        for (const entry of value) {
          if (entry === '*' && schema.allowAll !== true) {
            throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} does not allow all current sessions`, { key: schema.key })
          }
          if (entry === '+' && schema.allowFuture !== true) {
            throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} does not allow future sessions`, { key: schema.key })
          }
        }
        return [...value]
      }
      if (typeof value !== 'string' || value === '') {
        throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} must be a non-empty string`, { key: schema.key })
      }
      return value
    }
    case 'enum': {
      const allowed = (entry: unknown): boolean => typeof entry === 'string' && options.some(option => option.value === entry)
      if (schema.multiple === true) {
        if (!Array.isArray(value) || value.length === 0 || !value.every(allowed)) {
          throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} must be a non-empty array of declared options`, { key: schema.key })
        }
        return [...value]
      }
      if (!allowed(value)) {
        throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} must be one of the declared options`, { key: schema.key })
      }
      return value
    }
    case 'boolean':
      if (typeof value !== 'boolean') throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} must be a boolean`, { key: schema.key })
      return value
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} must be a finite number`, { key: schema.key })
      }
      return value
    case 'string':
      if (typeof value !== 'string') throw new DaybreakSentinelError('PARAM_INVALID', `${schema.key} must be a string`, { key: schema.key })
      return value
  }
}