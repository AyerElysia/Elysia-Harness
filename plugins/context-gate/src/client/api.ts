/**
 * Browser-side Remote adapter for the context gate. A plugin outside the
 * vendored harness has no generated `ctx.remote` namespace, so this module
 * speaks the same `/api` channel the generated wrappers use.
 *
 * Every call is bound to one session id: each Conversation view has exactly
 * one scope, and the Host answers only for that session. A malformed Host
 * payload becomes a clear error state instead of a render crash.
 *
 * @module @elysia/context-gate/client/api
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {
  AbsenceDraft, AbsencePatch, AbsenceTimer, ContextEntry, ContextOrigin, ContextSnapshot, EventLogEntry,
  EventOutcome, EventParameterValues, EventRule, EventRuleDraft, EventRulePatch, RuleSubscriptionDraft,
  RuleSubscriptionPatch, RuleSubscriptionRecord, RuleTestResult, TimerDraft,
  TimerInstance, TimerPatch, TimerPreset, TimerSchedule, TimerSnapshot, CleanupFilter, CleanupResult, GateSettings, DeliveryMode,
  GroupPickerSnapshot, GroupSnapshot, SessionGroup, TurnListSnapshot,
} from '../types.ts'
import type {
  TurnSubscriptionDraft, TurnSubscriptionPatch, TurnSubscriptionRecord, TurnUnsubscribeResult,
} from '../turn-subscriptions.ts'

/** One refused Remote call, carrying the Host's stable code. */
export class ContextGateRemoteError extends Error {
  /**
   * @param code - `contextGate/<CODE>` as the Host answered.
   * @param message - Host-provided explanation.
   */
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'ContextGateRemoteError'
  }
}

/** Every context operation the views perform. */
export interface ContextGateApi {
  /** Read the session's context kinds, recent injection log, and owned rules. */
  list(signal: AbortSignal): Promise<ContextSnapshot>
  /** Subscribe or unsubscribe one context kind for this session. */
  setContext(kind: string, enabled: boolean, signal: AbortSignal): Promise<void>
  /** Persist source-defined parameter values. */
  setSubscriptionParams(kind: string, params: EventParameterValues, signal: AbortSignal): Promise<void>
  /** Persist the delivery path for one context subscription. */
  setSubscriptionDelivery(kind: string, delivery: DeliveryMode, signal: AbortSignal): Promise<void>
  /** Subscribe this session and every future session. */
  subscribeFuture(kind: string, params: EventParameterValues, signal: AbortSignal): Promise<void>
  /** Read the persistent Host settings. */
  settings(signal: AbortSignal): Promise<GateSettings>
  /** Read the timer surface. */
  timers(signal: AbortSignal): Promise<TimerSnapshot>
  /** Create one timer. */
  createTimer(draft: TimerDraft, signal: AbortSignal, targetSession?: string): Promise<TimerInstance>
  /** Change one timer. */
  updateTimer(id: string, patch: TimerPatch, signal: AbortSignal): Promise<TimerInstance>
  /** Pause or resume one timer. */
  pauseTimer(id: string, paused: boolean, signal: AbortSignal): Promise<TimerInstance>
  /** Remove one timer. */
  cancelTimer(id: string, signal: AbortSignal): Promise<void>
  /** Create one timer preset. */
  createTimerPreset(draft: TimerDraft, signal: AbortSignal): Promise<TimerPreset>
  /** Change one timer preset. */
  updateTimerPreset(presetId: string, patch: TimerPatch, signal: AbortSignal): Promise<TimerPreset>
  /** Adopt one timer preset. */
  adoptTimerPreset(presetId: string, signal: AbortSignal): Promise<TimerInstance>
  /** Delete one timer preset. */
  deleteTimerPreset(presetId: string, signal: AbortSignal): Promise<void>
  /** Create one absence watcher. */
  createAbsence(draft: AbsenceDraft, signal: AbortSignal, targetSession?: string): Promise<AbsenceTimer>
  /** Change one absence watcher. */
  updateAbsence(id: string, patch: AbsencePatch, signal: AbortSignal): Promise<AbsenceTimer>
  /** Remove one absence watcher. */
  cancelAbsence(id: string, signal: AbortSignal): Promise<void>
  /** Create one custom-event rule. */
  createRule(draft: EventRuleDraft, signal: AbortSignal, targetSession?: string): Promise<EventRule>
  /** Change one custom-event rule. */
  updateRule(id: string, patch: EventRulePatch, signal: AbortSignal): Promise<EventRule>
  /** Evaluate one rule without publishing. */
  testRule(id: string, signal: AbortSignal): Promise<RuleTestResult>
  /** Pause or resume one rule. */
  pauseRule(id: string, paused: boolean, signal: AbortSignal): Promise<EventRule>
  /** Remove one rule. */
  cancelRule(id: string, signal: AbortSignal): Promise<void>
  /** Explicitly subscribe or unsubscribe the owner to a generated rule kind. */
  setRuleSubscribed(id: string, subscribed: boolean, signal: AbortSignal): Promise<EventRule>
  /** Persist the HTTP-poll allowlist. */
  updateSettings(hosts: readonly string[], publishDelivery: DeliveryMode | undefined, signal: AbortSignal): Promise<GateSettings>
  /** Bulk-remove definitions. */
  cleanup(filter: CleanupFilter, signal: AbortSignal): Promise<CleanupResult>
  /** Read turn subscriptions and same-group candidate members. */
  turnList(signal: AbortSignal): Promise<TurnListSnapshot>
  /** Add same-group sources to the caller's turn subscription. */
  turnSubscribe(sources: readonly string[], wake: boolean, delivery: DeliveryMode, signal: AbortSignal): Promise<TurnSubscriptionRecord>
  /** Create one additional named turn-message subscription. */
  turnSubscriptionCreate(draft: TurnSubscriptionDraft, signal: AbortSignal): Promise<TurnSubscriptionRecord>
  /** Change one named turn-message subscription. */
  turnSubscriptionUpdate(id: string, patch: TurnSubscriptionPatch, signal: AbortSignal): Promise<TurnSubscriptionRecord>
  /** Create one named subscription to a rule-generated event. */
  ruleSubscriptionCreate(ruleId: string, draft: RuleSubscriptionDraft, signal: AbortSignal): Promise<RuleSubscriptionRecord>
  /** Change one named subscription to a rule-generated event. */
  ruleSubscriptionUpdate(id: string, patch: RuleSubscriptionPatch, signal: AbortSignal): Promise<RuleSubscriptionRecord>
  /** Remove one named subscription to a rule-generated event. */
  ruleSubscriptionDelete(id: string, signal: AbortSignal): Promise<void>
  /** Remove a turn subscription or selected sources. */
  turnUnsubscribe(selector: {
    readonly subscriptionId?: string
    readonly sources?: readonly string[]
  }, signal: AbortSignal): Promise<TurnUnsubscribeResult>
  /** Pause or resume one turn subscription. */
  turnPause(subscriptionId: string, enabled: boolean, signal: AbortSignal): Promise<TurnSubscriptionRecord>
}

/** Group-management operations; the page and hero picker use these without a conversation view. */
export interface GroupApi {
  /** Read groups the active session owns or belongs to. */
  groups(sessionId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Read joinable group names and the active session's membership. */
  picker(sessionId: string, signal?: AbortSignal): Promise<GroupPickerSnapshot>
  /** Create a group owned by the active session. */
  create(sessionId: string, name: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Rename a group owned by the active session. */
  rename(sessionId: string, groupId: string, name: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Delete a group owned by the active session. */
  remove(sessionId: string, groupId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Add a member to a group owned by the active session. */
  addMember(sessionId: string, groupId: string, targetSessionId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Remove a member from a group owned by the active session. */
  removeMember(sessionId: string, groupId: string, targetSessionId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Move the active session into a group it owns, or clear it. */
  assign(sessionId: string, groupId: string | null, signal?: AbortSignal): Promise<void>
}

/** Endpoint names the Host's Remote service publishes. */
const ENDPOINTS = {
  list: 'contextGate/list',
  setContext: 'contextGate/setContext',
  setSubscriptionParams: 'contextGate/setSubscriptionParams',
  setSubscriptionDelivery: 'contextGate/setSubscriptionDelivery',
  subscribeFuture: 'contextGate/subscribeFuture',
  timers: 'contextGate/timers',
  createTimer: 'contextGate/createTimer',
  updateTimer: 'contextGate/updateTimer',
  pauseTimer: 'contextGate/pauseTimer',
  cancelTimer: 'contextGate/cancelTimer',
  createTimerPreset: 'contextGate/createTimerPreset',
  updateTimerPreset: 'contextGate/updateTimerPreset',
  adoptTimerPreset: 'contextGate/adoptTimerPreset',
  deleteTimerPreset: 'contextGate/deleteTimerPreset',
  createAbsence: 'contextGate/createAbsence',
  updateAbsence: 'contextGate/updateAbsence',
  cancelAbsence: 'contextGate/cancelAbsence',
  createRule: 'contextGate/createRule',
  updateRule: 'contextGate/updateRule',
  testRule: 'contextGate/testRule',
  pauseRule: 'contextGate/pauseRule',
  cancelRule: 'contextGate/cancelRule',
  setRuleSubscribed: 'contextGate/setRuleSubscribed',
  settings: 'contextGate/settings',
  updateSettings: 'contextGate/updateSettings',
  cleanup: 'contextGate/cleanup',
  turnList: 'contextGate/turnList',
  turnSubscribe: 'contextGate/turnSubscribe',
  turnSubscriptionCreate: 'contextGate/turnSubscriptionCreate',
  turnSubscriptionUpdate: 'contextGate/turnSubscriptionUpdate',
  turnUnsubscribe: 'contextGate/turnUnsubscribe',
  turnPause: 'contextGate/turnPause',
  ruleSubscriptionCreate: 'contextGate/ruleSubscriptionCreate',
  ruleSubscriptionUpdate: 'contextGate/ruleSubscriptionUpdate',
  ruleSubscriptionDelete: 'contextGate/ruleSubscriptionDelete',
  groups: 'contextGate/groups',
  groupPicker: 'contextGate/groupPicker',
  createGroup: 'contextGate/createGroup',
  renameGroup: 'contextGate/renameGroup',
  deleteGroup: 'contextGate/deleteGroup',
  addGroupMember: 'contextGate/addGroupMember',
  removeGroupMember: 'contextGate/removeGroupMember',
  assignSessionGroup: 'contextGate/assignSessionGroup',
} as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isBooleanRecord(value: unknown): value is Readonly<Record<string, boolean>> {
  return isRecord(value) && Object.values(value).every(entry => typeof entry === 'boolean')
}

const EVENT_OUTCOMES: readonly EventOutcome[] = ['published', 'delivered', 'consumed', 'failed', 'dropped']

function isContextEntry(value: unknown): value is ContextEntry {
  return isRecord(value)
    && typeof value['kind'] === 'string'
    && typeof value['nameZh'] === 'string'
    && typeof value['description'] === 'string'
    && isFiniteNumber(value['ttlMs'])
    && isFiniteNumber(value['backlog'])
    && isBooleanRecord(value['enabledBy'])
    && (value['parameters'] === undefined || Array.isArray(value['parameters']))
    && (value['params'] === undefined || isRecord(value['params']))
    && (value['delivery'] === undefined || value['delivery'] === 'direct' || value['delivery'] === 'queue')
}

function isOrigin(value: unknown): value is ContextOrigin {
  return isRecord(value)
    && typeof value['plugin'] === 'string'
    && isOptionalString(value['instance'])
    && isOptionalString(value['sessionId'])
    && isOptionalString(value['channel'])
    && isOptionalString(value['conversation'])
}

function isEventEntry(value: unknown): value is EventLogEntry {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['kind'] === 'string'
    && EVENT_OUTCOMES.includes(value['outcome'] as EventOutcome)
    && isFiniteNumber(value['at'])
    && isOptionalString(value['eventId'])
    && isOptionalString(value['source'])
    && isOptionalString(value['summary'])
    && isOptionalString(value['causationId'])
    && (value['origin'] === undefined || isOrigin(value['origin']))
    && isOptionalString(value['detail'])
}

function isRule(value: unknown): value is EventRule {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['ownerSessionId'] === 'string'
    && typeof value['name'] === 'string'
    && isRecord(value['trigger'])
    && Array.isArray(value['where'])
    && typeof value['contentTemplate'] === 'string'
    && typeof value['enabled'] === 'boolean'
    && isFiniteNumber(value['fireCount'])
}

function isTurnSubscription(value: unknown): value is TurnSubscriptionRecord {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && (value['name'] === undefined || typeof value['name'] === 'string')
    && typeof value['subscriberSessionId'] === 'string'
    && typeof value['groupId'] === 'string'
    && Array.isArray(value['sources'])
    && typeof value['enabled'] === 'boolean'
    && typeof value['wake'] === 'boolean'
    && (value['delivery'] === undefined || value['delivery'] === 'direct' || value['delivery'] === 'queue')
    && isFiniteNumber(value['createdAt'])
    && isFiniteNumber(value['updatedAt'])
}

function isRuleSubscription(value: unknown): value is RuleSubscriptionRecord {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['subscriberSessionId'] === 'string'
    && typeof value['ruleId'] === 'string'
    && typeof value['kind'] === 'string'
    && typeof value['name'] === 'string'
    && typeof value['enabled'] === 'boolean'
    && (value['delivery'] === 'direct' || value['delivery'] === 'queue')
    && typeof value['wake'] === 'boolean'
    && isFiniteNumber(value['createdAt'])
    && isFiniteNumber(value['updatedAt'])
}

function isSnapshot(value: unknown): value is ContextSnapshot {
  return isRecord(value)
    && Array.isArray(value['contexts']) && value['contexts'].every(isContextEntry)
    && Array.isArray(value['events']) && value['events'].every(isEventEntry)
    && (value['rules'] === undefined || (Array.isArray(value['rules']) && value['rules'].every(isRule)))
    && (value['ruleSubscriptions'] === undefined
      || (Array.isArray(value['ruleSubscriptions']) && value['ruleSubscriptions'].every(isRuleSubscription)))
}

function isSchedule(value: unknown): value is TimerSchedule {
  if (!isRecord(value)) return false
  switch (value['kind']) {
    case 'once': return isFiniteNumber(value['at'])
    case 'after': return isFiniteNumber(value['afterMs'])
    case 'seconds': return isFiniteNumber(value['everySeconds'])
    case 'rrule': return typeof value['rrule'] === 'string' && isOptionalString(value['timeZone'])
    default: return false
  }
}

function isTimer(value: unknown): value is TimerInstance {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['ownerSessionId'] === 'string'
    && typeof value['name'] === 'string'
    && typeof value['content'] === 'string'
    && isSchedule(value['schedule'])
    && typeof value['wake'] === 'boolean'
    && typeof value['enabled'] === 'boolean'
    && (value['nextDueAt'] === null || isFiniteNumber(value['nextDueAt']))
    && isFiniteNumber(value['firedCount'])
}

function isPreset(value: unknown): value is TimerPreset {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['name'] === 'string'
    && typeof value['content'] === 'string'
    && isSchedule(value['schedule'])
    && typeof value['wake'] === 'boolean'
}

function isAbsence(value: unknown): value is AbsenceTimer {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['ownerSessionId'] === 'string'
    && Array.isArray(value['kinds']) && value['kinds'].every(kind => typeof kind === 'string')
    && isFiniteNumber(value['quietMs'])
    && isFiniteNumber(value['lastSeenAt'])
    && typeof value['fired'] === 'boolean'
    && typeof value['enabled'] === 'boolean'
}

function isSettings(value: unknown): value is GateSettings {
  return isRecord(value)
    && (value['publishDelivery'] === undefined || value['publishDelivery'] === 'direct' || value['publishDelivery'] === 'queue')
    && Array.isArray(value['httpPollAllowedHosts'])
    && value['httpPollAllowedHosts'].every(host => typeof host === 'string')
    && isFiniteNumber(value['updatedAt'])
}

function isTimerSnapshot(value: unknown): value is TimerSnapshot {
  return isRecord(value)
    && Array.isArray(value['timers']) && value['timers'].every(isTimer)
    && Array.isArray(value['presets']) && value['presets'].every(isPreset)
    && Array.isArray(value['absences']) && value['absences'].every(isAbsence)
    && isFiniteNumber(value['now'])
    && isSettings(value['settings'])
}

function isGroup(value: unknown): value is SessionGroup & { readonly members: readonly unknown[] } {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['name'] === 'string'
    && typeof value['ownerSessionId'] === 'string'
    && Array.isArray(value['memberSessionIds'])
    && Array.isArray(value['members'])
}

function isGroupSnapshot(value: unknown): value is GroupSnapshot {
  return isRecord(value)
    && Array.isArray(value['groups']) && value['groups'].every(isGroup)
    && isRecord(value['sessionGroup'])
    && Object.values(value['sessionGroup']).every(groupId => typeof groupId === 'string')
}

function isGroupOption(value: unknown): boolean {
  return isRecord(value) && typeof value['id'] === 'string' && typeof value['name'] === 'string'
}

function isGroupPickerSnapshot(value: unknown): value is GroupPickerSnapshot {
  return isRecord(value)
    && Array.isArray(value['options']) && value['options'].every(isGroupOption)
    && isOptionalString(value['selectedGroupId'])
    && isOptionalString(value['ownedGroupId'])
}

function isTurnListSnapshot(value: unknown): value is TurnListSnapshot {
  return isRecord(value)
    && Array.isArray(value['subscriptions'])
    && Array.isArray(value['watchers'])
    && Array.isArray(value['members'])
}

function isCleanupResult(value: unknown): value is CleanupResult {
  if (!isRecord(value) || !isRecord(value['removed'])) return false
  return ['timer', 'preset', 'absence', 'rule'].every(kind => {
    const ids = (value['removed'] as Record<string, unknown>)[kind]
    return Array.isArray(ids) && ids.every(id => typeof id === 'string')
  })
}

/**
 * Bind the views' operations to one Connection RPC caller and one session.
 * @param rpc - the Connection handle's RPC face.
 * @param sessionId - the session the view is rendering.
 * @returns the adapter the views render against.
 */
const apiCache = new WeakMap<object, Map<string, ContextGateApi>>()

export function createContextGateApi(
  rpc: Pick<ClientConnectionRpc, 'call'>,
  sessionId: string,
): ContextGateApi {
  const bySession = apiCache.get(rpc as object)
  const cached = bySession?.get(sessionId)
  if (cached !== undefined) return cached
  async function invoke(endpoint: string, args: object, signal: AbortSignal): Promise<unknown> {
    const result = await rpc.call('/api', endpoint, { args }, signal)
    signal.throwIfAborted()
    if (!result.ok) throw new ContextGateRemoteError(result.error.code, result.error.message)
    return result.value
  }
  const api: ContextGateApi = {
    async list(signal) {
      const value = await invoke(ENDPOINTS.list, { sessionId }, signal)
      if (!isSnapshot(value)) throw new Error('context-gate/invalid-list-response')
      return value
    },
    async setContext(kind, enabled, signal) {
      await invoke(ENDPOINTS.setContext, { sessionId, kind, enabled }, signal)
    },
    async setSubscriptionParams(kind, params, signal) {
      await invoke(ENDPOINTS.setSubscriptionParams, { sessionId, kind, params }, signal)
    },
    async setSubscriptionDelivery(kind, delivery, signal) {
      await invoke(ENDPOINTS.setSubscriptionDelivery, { sessionId, kind, delivery }, signal)
    },
    async subscribeFuture(kind, params, signal) {
      await invoke(ENDPOINTS.subscribeFuture, { sessionId, kind, params }, signal)
    },
    async settings(signal) {
      const value = await invoke(ENDPOINTS.settings, {}, signal)
      if (!isSettings(value)) throw new Error('context-gate/invalid-settings-response')
      return value
    },
    async timers(signal) {
      const value = await invoke(ENDPOINTS.timers, { sessionId }, signal)
      if (!isTimerSnapshot(value)) throw new Error('context-gate/invalid-timers-response')
      return value
    },
    async createTimer(draft, signal, targetSession) {
      const value = await invoke(ENDPOINTS.createTimer, { sessionId, draft, ...(targetSession === undefined ? {} : { targetSession }) }, signal)
      if (!isTimer(value)) throw new Error('context-gate/invalid-timer-response')
      return value
    },
    async updateTimer(id, patch, signal) {
      const value = await invoke(ENDPOINTS.updateTimer, { sessionId, id, patch }, signal)
      if (!isTimer(value)) throw new Error('context-gate/invalid-timer-response')
      return value
    },
    async pauseTimer(id, paused, signal) {
      const value = await invoke(ENDPOINTS.pauseTimer, { sessionId, id, paused }, signal)
      if (!isTimer(value)) throw new Error('context-gate/invalid-timer-response')
      return value
    },
    async cancelTimer(id, signal) {
      await invoke(ENDPOINTS.cancelTimer, { sessionId, id }, signal)
    },
    async createTimerPreset(draft, signal) {
      const value = await invoke(ENDPOINTS.createTimerPreset, { sessionId, draft }, signal)
      if (!isPreset(value)) throw new Error('context-gate/invalid-preset-response')
      return value
    },
    async updateTimerPreset(presetId, patch, signal) {
      const value = await invoke(ENDPOINTS.updateTimerPreset, { sessionId, presetId, patch }, signal)
      if (!isPreset(value)) throw new Error('context-gate/invalid-preset-response')
      return value
    },
    async adoptTimerPreset(presetId, signal) {
      const value = await invoke(ENDPOINTS.adoptTimerPreset, { sessionId, presetId }, signal)
      if (!isTimer(value)) throw new Error('context-gate/invalid-timer-response')
      return value
    },
    async deleteTimerPreset(presetId, signal) {
      await invoke(ENDPOINTS.deleteTimerPreset, { sessionId, presetId }, signal)
    },
    async createAbsence(draft, signal, targetSession) {
      const value = await invoke(ENDPOINTS.createAbsence, { sessionId, draft, ...(targetSession === undefined ? {} : { targetSession }) }, signal)
      if (!isAbsence(value)) throw new Error('context-gate/invalid-absence-response')
      return value
    },
    async updateAbsence(id, patch, signal) {
      const value = await invoke(ENDPOINTS.updateAbsence, { sessionId, id, patch }, signal)
      if (!isAbsence(value)) throw new Error('context-gate/invalid-absence-response')
      return value
    },
    async cancelAbsence(id, signal) {
      await invoke(ENDPOINTS.cancelAbsence, { sessionId, id }, signal)
    },
    async createRule(draft, signal, targetSession) {
      const value = await invoke(ENDPOINTS.createRule, { sessionId, draft, ...(targetSession === undefined ? {} : { targetSession }) }, signal)
      if (!isRule(value)) throw new Error('context-gate/invalid-rule-response')
      return value
    },
    async updateRule(id, patch, signal) {
      const value = await invoke(ENDPOINTS.updateRule, { sessionId, id, patch }, signal)
      if (!isRule(value)) throw new Error('context-gate/invalid-rule-response')
      return value
    },
    async testRule(id, signal) {
      const value = await invoke(ENDPOINTS.testRule, { sessionId, id }, signal)
      if (!isRecord(value) || typeof value['matched'] !== 'boolean'
        || typeof value['fired'] !== 'boolean' || typeof value['detail'] !== 'string') {
        throw new Error('context-gate/invalid-rule-test-response')
      }
      return {
        matched: value['matched'],
        fired: value['fired'],
        detail: value['detail'],
        ...(typeof value['content'] === 'string' ? { content: value['content'] } : {}),
      }
    },
    async pauseRule(id, paused, signal) {
      const value = await invoke(ENDPOINTS.pauseRule, { sessionId, id, paused }, signal)
      if (!isRule(value)) throw new Error('context-gate/invalid-rule-response')
      return value
    },
    async cancelRule(id, signal) {
      await invoke(ENDPOINTS.cancelRule, { sessionId, id }, signal)
    },
    async setRuleSubscribed(id, subscribed, signal) {
      const value = await invoke(ENDPOINTS.setRuleSubscribed, { sessionId, id, subscribed }, signal)
      if (!isRule(value)) throw new Error('context-gate/invalid-rule-response')
      return value
    },
    async updateSettings(hosts, publishDelivery, signal) {
      const value = await invoke(ENDPOINTS.updateSettings, {
        sessionId,
        httpPollAllowedHosts: hosts,
        ...(publishDelivery === undefined ? {} : { publishDelivery }),
      }, signal)
      if (!isSettings(value)) throw new Error('context-gate/invalid-settings-response')
      return value
    },
    async cleanup(filter, signal) {
      const value = await invoke(ENDPOINTS.cleanup, { sessionId, filter }, signal)
      if (!isCleanupResult(value)) throw new Error('context-gate/invalid-cleanup-response')
      return value
    },
    async turnList(signal) {
      const value = await invoke(ENDPOINTS.turnList, { sessionId }, signal)
      if (!isTurnListSnapshot(value)) throw new Error('context-gate/invalid-turn-list-response')
      return value
    },
    async turnSubscribe(sources, wake, delivery, signal) {
      const value = await invoke(ENDPOINTS.turnSubscribe, { sessionId, sources, wake, delivery }, signal)
      if (!isRecord(value) || typeof value['id'] !== 'string') throw new Error('context-gate/invalid-turn-response')
      return value as unknown as TurnSubscriptionRecord
    },
    async turnSubscriptionCreate(draft, signal) {
      const value = await invoke(ENDPOINTS.turnSubscriptionCreate, { sessionId, draft }, signal)
      if (!isTurnSubscription(value)) throw new Error('context-gate/invalid-turn-response')
      return value
    },
    async turnSubscriptionUpdate(id, patch, signal) {
      const value = await invoke(ENDPOINTS.turnSubscriptionUpdate, { sessionId, subscriptionId: id, patch }, signal)
      if (!isTurnSubscription(value)) throw new Error('context-gate/invalid-turn-response')
      return value
    },
    async ruleSubscriptionCreate(ruleId, draft, signal) {
      const value = await invoke(ENDPOINTS.ruleSubscriptionCreate, { sessionId, ruleId, draft }, signal)
      if (!isRuleSubscription(value)) throw new Error('context-gate/invalid-rule-subscription-response')
      return value
    },
    async ruleSubscriptionUpdate(id, patch, signal) {
      const value = await invoke(ENDPOINTS.ruleSubscriptionUpdate, { sessionId, subscriptionId: id, patch }, signal)
      if (!isRuleSubscription(value)) throw new Error('context-gate/invalid-rule-subscription-response')
      return value
    },
    async ruleSubscriptionDelete(id, signal) {
      await invoke(ENDPOINTS.ruleSubscriptionDelete, { sessionId, subscriptionId: id }, signal)
    },
    async turnUnsubscribe(selector, signal) {
      const value = await invoke(ENDPOINTS.turnUnsubscribe, { sessionId, selector }, signal)
      if (!isRecord(value) || !Array.isArray(value['removedSubscriptionIds']) || !Array.isArray(value['removedSources'])) {
        throw new Error('context-gate/invalid-turn-unsubscribe-response')
      }
      return value as unknown as TurnUnsubscribeResult
    },
    async turnPause(subscriptionId, enabled, signal) {
      const value = await invoke(ENDPOINTS.turnPause, { sessionId, subscriptionId, enabled }, signal)
      if (!isRecord(value) || typeof value['id'] !== 'string') throw new Error('context-gate/invalid-turn-response')
      return value as unknown as TurnSubscriptionRecord
    },
  }
  let target = apiCache.get(rpc as object)
  if (target === undefined) {
    target = new Map()
    apiCache.set(rpc as object, target)
  }
  target.set(sessionId, api)
  return api
}

/**
 * Bind group management to one Connection RPC caller.
 * @param rpc - the Connection handle's RPC face.
 * @returns the group adapter.
 */
export function createGroupApi(rpc: Pick<ClientConnectionRpc, 'call'>): GroupApi {
  async function invoke(endpoint: string, args: object, signal?: AbortSignal): Promise<unknown> {
    const result = await rpc.call('/api', endpoint, { args }, signal)
    signal?.throwIfAborted()
    if (!result.ok) throw new ContextGateRemoteError(result.error.code, result.error.message)
    return result.value
  }
  async function snapshot(value: unknown): Promise<GroupSnapshot> {
    if (!isGroupSnapshot(value)) throw new Error('context-gate/invalid-groups-response')
    return value
  }
  return {
    async groups(sessionId, signal) {
      return await snapshot(await invoke(ENDPOINTS.groups, { sessionId }, signal))
    },
    async picker(sessionId, signal) {
      const value = await invoke(ENDPOINTS.groupPicker, { sessionId }, signal)
      if (!isGroupPickerSnapshot(value)) throw new Error('context-gate/invalid-group-picker-response')
      return value
    },
    async create(sessionId, name, signal) {
      return await snapshot(await invoke(ENDPOINTS.createGroup, { sessionId, name }, signal))
    },
    async rename(sessionId, groupId, name, signal) {
      return await snapshot(await invoke(ENDPOINTS.renameGroup, { sessionId, groupId, name }, signal))
    },
    async remove(sessionId, groupId, signal) {
      return await snapshot(await invoke(ENDPOINTS.deleteGroup, { sessionId, groupId }, signal))
    },
    async addMember(sessionId, groupId, targetSessionId, signal) {
      return await snapshot(await invoke(ENDPOINTS.addGroupMember, { sessionId, groupId, targetSessionId }, signal))
    },
    async removeMember(sessionId, groupId, targetSessionId, signal) {
      return await snapshot(await invoke(ENDPOINTS.removeGroupMember, { sessionId, groupId, targetSessionId }, signal))
    },
    async assign(sessionId, groupId, signal) {
      await invoke(ENDPOINTS.assignSessionGroup, { sessionId, groupId }, signal)
    },
  }
}