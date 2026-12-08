/**
 * Browser-side Remote adapter for the daybreak sentinel. A plugin outside the
 * vendored harness has no generated `ctx.remote` namespace, so this module
 * speaks the same `/api` channel the generated wrappers use.
 *
 * Every call is bound to one session id: each Conversation view has exactly
 * one scope, and the Host answers only for that session. A malformed Host
 * payload becomes a clear error state instead of a render crash.
 *
 * @module @elysium/daybreak-sentinel/client/api
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {
  AbsenceDraft, AbsencePatch, AbsenceTimer, ContextEntry, ContextOrigin, ContextSnapshot, EventLogEntry,
  EventOutcome, EventParameterValues, EventRule, EventRuleDraft, EventRulePatch, EventSubscriptionDraft,
  EventSubscriptionPatch, EventSubscriptionRecord, RuleSubscriptionDraft,
  RuleSubscriptionPatch, RuleSubscriptionRecord, RuleTestResult, TimerDraft,
  TimerInstance, TimerPatch, TimerPreset, TimerSchedule, TimerSnapshot, CleanupFilter, CleanupResult, GateSettings, DeliveryMode,
  GroupOption, GroupPickerSnapshot, GroupSnapshot, SessionGroup, SessionInfo, TurnListSnapshot,
} from '../types.ts'
import type {
  TurnSubscriptionDraft, TurnSubscriptionPatch, TurnSubscriptionRecord, TurnUnsubscribeResult,
} from '../turn-subscriptions.ts'
import type {
  GroupBoardCandidates, GroupBoardColumn, GroupBoardColumnPage, GroupBoardDetailRef, GroupBoardEntry,
  GroupBoardEntryDetail, GroupBoardEntryKind, GroupBoardFlow, GroupBoardFlowKind, GroupBoardJson, GroupBoardPeer,
  GroupBoardSchedule, GroupBoardSnapshot, GroupBoardTrigger, GroupBoardTriggerSubscription,
} from '../group-board-types.ts'

/** One refused Remote call, carrying the Host's stable code. */
export class DaybreakSentinelRemoteError extends Error {
  /**
   * @param code - `daybreakSentinel/<CODE>` as the Host answered.
   * @param message - Host-provided explanation.
   */
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'DaybreakSentinelRemoteError'
  }
}

/** Every context operation the views perform. */
export interface DaybreakSentinelApi {
  /** Read the session's context kinds, recent injection log, and owned rules. */
  list(signal: AbortSignal): Promise<ContextSnapshot>
  /** Subscribe or unsubscribe one context kind for this session. */
  setContext(kind: string, enabled: boolean, signal: AbortSignal): Promise<void>
  /** Persist source-defined parameter values. */
  setSubscriptionParams(kind: string, params: EventParameterValues, signal: AbortSignal): Promise<void>
  /** Persist the delivery path for one context subscription. */
  setSubscriptionDelivery(kind: string, delivery: DeliveryMode, signal: AbortSignal): Promise<void>
  /** Create one named external-event subscription. */
  contextSubscriptionCreate(draft: EventSubscriptionDraft, signal: AbortSignal): Promise<EventSubscriptionRecord>
  /** Change one named external-event subscription. */
  contextSubscriptionUpdate(id: string, patch: EventSubscriptionPatch, signal: AbortSignal): Promise<EventSubscriptionRecord>
  /** Delete one named external-event subscription. */
  contextSubscriptionDelete(id: string, signal: AbortSignal): Promise<void>
  /** Pause or resume one named external-event subscription. */
  contextSubscriptionPause(id: string, enabled: boolean, signal: AbortSignal): Promise<EventSubscriptionRecord>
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
  /** Read every global group and the active session's membership. */
  groups(sessionId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Read joinable group names and the active session's membership. */
  picker(sessionId: string, signal?: AbortSignal): Promise<GroupPickerSnapshot>
  /** Create a global group and join the active session. */
  create(sessionId: string, name: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Rename one global group. */
  rename(sessionId: string, groupId: string, name: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Delete one global group. */
  remove(sessionId: string, groupId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Add one member to a global group. */
  addMember(sessionId: string, groupId: string, targetSessionId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Remove one member from a global group. */
  removeMember(sessionId: string, groupId: string, targetSessionId: string, signal?: AbortSignal): Promise<GroupSnapshot>
  /** Move the active session into a group it owns, or clear it. */
  assign(sessionId: string, groupId: string | null, signal?: AbortSignal): Promise<void>
}

/**
 * Global session-group board operations. Every method is group-scoped; none
 * reads or writes a session identity, so the board never depends on which
 * conversation happens to be open.
 */
export interface GroupBoardApi {
  /** Read the board of one group, defaulting to the Host's first group. */
  board(groupId?: string, signal?: AbortSignal): Promise<GroupBoardSnapshot>
  /** Known sessions outside the group, with their current group metadata. */
  candidates(groupId: string, signal?: AbortSignal): Promise<GroupBoardCandidates>
  /** Full detail of one entry in one session column. */
  entry(groupId: string, sessionId: string, entryId: string, signal?: AbortSignal): Promise<GroupBoardEntryDetail>
  /** One older page from a single column. */
  column(groupId: string, sessionId: string, before?: string, signal?: AbortSignal): Promise<GroupBoardColumnPage>
  /** Resolve with the next revision once any activity or group mutation lands. */
  wait(revision: number, signal?: AbortSignal): Promise<number>
  /** Create an empty group from a name and return the refreshed board. */
  createGroup(name: string, signal?: AbortSignal): Promise<GroupBoardSnapshot>
  /** Rename one group and return the refreshed board. */
  renameGroup(groupId: string, name: string, signal?: AbortSignal): Promise<GroupBoardSnapshot>
  /** Delete one group; its members become ungrouped and keep their data. */
  deleteGroup(groupId: string, signal?: AbortSignal): Promise<GroupBoardSnapshot>
  /** Move one or more sessions into a group and return the refreshed board. */
  addMembers(groupId: string, sessionIds: readonly string[], signal?: AbortSignal): Promise<GroupBoardSnapshot>
  /** Remove one member from a group and return the refreshed board. */
  removeMember(groupId: string, sessionId: string, signal?: AbortSignal): Promise<GroupBoardSnapshot>
}

/** Endpoint names the Host's Remote service publishes. */
const ENDPOINTS = {
  list: 'daybreakSentinel/list',
  setContext: 'daybreakSentinel/setContext',
  setSubscriptionParams: 'daybreakSentinel/setSubscriptionParams',
  setSubscriptionDelivery: 'daybreakSentinel/setSubscriptionDelivery',
  contextSubscriptionCreate: 'daybreakSentinel/contextSubscriptionCreate',
  contextSubscriptionUpdate: 'daybreakSentinel/contextSubscriptionUpdate',
  contextSubscriptionDelete: 'daybreakSentinel/contextSubscriptionDelete',
  contextSubscriptionPause: 'daybreakSentinel/contextSubscriptionPause',
  subscribeFuture: 'daybreakSentinel/subscribeFuture',
  timers: 'daybreakSentinel/timers',
  createTimer: 'daybreakSentinel/createTimer',
  updateTimer: 'daybreakSentinel/updateTimer',
  pauseTimer: 'daybreakSentinel/pauseTimer',
  cancelTimer: 'daybreakSentinel/cancelTimer',
  createTimerPreset: 'daybreakSentinel/createTimerPreset',
  updateTimerPreset: 'daybreakSentinel/updateTimerPreset',
  adoptTimerPreset: 'daybreakSentinel/adoptTimerPreset',
  deleteTimerPreset: 'daybreakSentinel/deleteTimerPreset',
  createAbsence: 'daybreakSentinel/createAbsence',
  updateAbsence: 'daybreakSentinel/updateAbsence',
  cancelAbsence: 'daybreakSentinel/cancelAbsence',
  createRule: 'daybreakSentinel/createRule',
  updateRule: 'daybreakSentinel/updateRule',
  testRule: 'daybreakSentinel/testRule',
  pauseRule: 'daybreakSentinel/pauseRule',
  cancelRule: 'daybreakSentinel/cancelRule',
  setRuleSubscribed: 'daybreakSentinel/setRuleSubscribed',
  settings: 'daybreakSentinel/settings',
  updateSettings: 'daybreakSentinel/updateSettings',
  cleanup: 'daybreakSentinel/cleanup',
  turnList: 'daybreakSentinel/turnList',
  turnSubscribe: 'daybreakSentinel/turnSubscribe',
  turnSubscriptionCreate: 'daybreakSentinel/turnSubscriptionCreate',
  turnSubscriptionUpdate: 'daybreakSentinel/turnSubscriptionUpdate',
  turnUnsubscribe: 'daybreakSentinel/turnUnsubscribe',
  turnPause: 'daybreakSentinel/turnPause',
  ruleSubscriptionCreate: 'daybreakSentinel/ruleSubscriptionCreate',
  ruleSubscriptionUpdate: 'daybreakSentinel/ruleSubscriptionUpdate',
  ruleSubscriptionDelete: 'daybreakSentinel/ruleSubscriptionDelete',
  groups: 'daybreakSentinel/groups',
  groupPicker: 'daybreakSentinel/groupPicker',
  createGroup: 'daybreakSentinel/createGroup',
  renameGroup: 'daybreakSentinel/renameGroup',
  deleteGroup: 'daybreakSentinel/deleteGroup',
  addGroupMember: 'daybreakSentinel/addGroupMember',
  removeGroupMember: 'daybreakSentinel/removeGroupMember',
  assignSessionGroup: 'daybreakSentinel/assignSessionGroup',
  groupBoard: 'daybreakSentinel/groupBoard',
  groupBoardCandidates: 'daybreakSentinel/groupBoardCandidates',
  groupBoardEntry: 'daybreakSentinel/groupBoardEntry',
  groupBoardColumn: 'daybreakSentinel/groupBoardColumn',
  groupBoardWait: 'daybreakSentinel/groupBoardWait',
  boardCreateGroup: 'daybreakSentinel/boardCreateGroup',
  boardRenameGroup: 'daybreakSentinel/boardRenameGroup',
  boardDeleteGroup: 'daybreakSentinel/boardDeleteGroup',
  boardAddMembers: 'daybreakSentinel/boardAddMembers',
  boardRemoveMember: 'daybreakSentinel/boardRemoveMember',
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

function isEventSubscriptionRecord(value: unknown): value is EventSubscriptionRecord {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['subscriberSessionId'] === 'string'
    && typeof value['kind'] === 'string'
    && typeof value['enabled'] === 'boolean'
    && typeof value['wake'] === 'boolean'
    && isFiniteNumber(value['createdAt'])
    && isFiniteNumber(value['updatedAt'])
    && (value['name'] === undefined || typeof value['name'] === 'string')
    && (value['delivery'] === undefined || value['delivery'] === 'direct' || value['delivery'] === 'queue')
    && (value['params'] === undefined || isRecord(value['params']))
}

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
    && (value['contextSubscriptions'] === undefined
      || (Array.isArray(value['contextSubscriptions']) && value['contextSubscriptions'].every(isEventSubscriptionRecord)))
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
  // Groups are ownerless: an older Host may still send `ownerSessionId`, but
  // the client never relies on it. Membership is the only identity that matters.
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['name'] === 'string'
    && (value['ownerSessionId'] === undefined || typeof value['ownerSessionId'] === 'string')
    && Array.isArray(value['memberSessionIds'])
    && value['memberSessionIds'].every(sessionId => typeof sessionId === 'string')
    && Array.isArray(value['members'])
}

function isGroupSnapshot(value: unknown): value is GroupSnapshot {
  return isRecord(value)
    && Array.isArray(value['groups']) && value['groups'].every(isGroup)
    && isRecord(value['sessionGroup'])
    && Object.values(value['sessionGroup']).every(groupId => typeof groupId === 'string')
}

function isGroupOption(value: unknown): value is GroupOption {
  return isRecord(value) && typeof value['id'] === 'string' && typeof value['name'] === 'string'
}

function isGroupPickerSnapshot(value: unknown): value is GroupPickerSnapshot {
  return isRecord(value)
    && Array.isArray(value['options']) && value['options'].every(isGroupOption)
    && isOptionalString(value['selectedGroupId'])
    && isOptionalString(value['ownedGroupId'])
}

const ENTRY_KINDS: readonly GroupBoardEntryKind[] = [
  'human-input', 'external-input', 'cross-session-input', 'turn-input', 'time-event', 'trigger-event',
  'system-input', 'assistant-output', 'session-send', 'session-create', 'definition-create', 'turn-end', 'event-created',
]
const FLOW_KINDS: readonly GroupBoardFlowKind[] = ['session-send', 'turn', 'event-create', 'session-create']

function isEntryKind(value: unknown): value is GroupBoardEntryKind {
  return typeof value === 'string' && (ENTRY_KINDS as readonly string[]).includes(value)
}

function isFlowKind(value: unknown): value is GroupBoardFlowKind {
  return typeof value === 'string' && (FLOW_KINDS as readonly string[]).includes(value)
}

function isBoardPeer(value: unknown): value is GroupBoardPeer {
  return isRecord(value)
    && typeof value['sessionId'] === 'string'
    && isOptionalString(value['title'])
}

function isBoardPeers(value: unknown): boolean {
  return Array.isArray(value) && value.every(isBoardPeer)
}

function isGroupBoardDetailRef(value: unknown): value is GroupBoardDetailRef {
  if (!isRecord(value)) return false
  switch (value['kind']) {
    case 'session-event':
      return typeof value['sessionId'] === 'string' && isFiniteNumber(value['seq'])
    case 'definition':
      return typeof value['sessionId'] === 'string'
        && (value['definitionKind'] === 'timer' || value['definitionKind'] === 'absence' || value['definitionKind'] === 'rule')
        && typeof value['definitionId'] === 'string'
    case 'event-log':
      return typeof value['sessionId'] === 'string' && typeof value['eventId'] === 'string'
    default:
      return false
  }
}

function isGroupBoardEntry(value: unknown): value is GroupBoardEntry {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['sessionId'] === 'string'
    && isFiniteNumber(value['at'])
    && isEntryKind(value['kind'])
    && typeof value['preview'] === 'string'
    && (value['source'] === undefined || isBoardPeer(value['source']))
    && (value['sources'] === undefined || isBoardPeers(value['sources']))
    && (value['targets'] === undefined || isBoardPeers(value['targets']))
    && (value['status'] === undefined || value['status'] === 'ok' || value['status'] === 'pending' || value['status'] === 'failed')
    && isGroupBoardDetailRef(value['detailRef'])
}

function isGroupBoardFlow(value: unknown): value is GroupBoardFlow {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && isFlowKind(value['kind'])
    && typeof value['fromSessionId'] === 'string'
    && typeof value['toSessionId'] === 'string'
    && typeof value['fromEntryId'] === 'string'
    && typeof value['toEntryId'] === 'string'
    && isFiniteNumber(value['at'])
    && (value['ok'] === undefined || typeof value['ok'] === 'boolean')
}

function isGroupBoardSchedule(value: unknown): value is GroupBoardSchedule {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && (value['kind'] === 'timer' || value['kind'] === 'rule' || value['kind'] === 'absence')
    && typeof value['name'] === 'string'
    && typeof value['scheduleText'] === 'string'
    && typeof value['enabled'] === 'boolean'
    && (value['dueAt'] === undefined || isFiniteNumber(value['dueAt']))
    && isOptionalString(value['contentPreview'])
}

function isGroupBoardTriggerSubscription(value: unknown): value is GroupBoardTriggerSubscription {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && (value['kind'] === 'context' || value['kind'] === 'rule' || value['kind'] === 'turn')
    && typeof value['name'] === 'string'
    && typeof value['enabled'] === 'boolean'
    && isOptionalString(value['description'])
    && (value['delivery'] === undefined || value['delivery'] === 'direct' || value['delivery'] === 'queue')
    && (value['wake'] === undefined || typeof value['wake'] === 'boolean')
    && (value['sources'] === undefined || isBoardPeers(value['sources']))
}

function isGroupBoardTrigger(value: unknown): value is GroupBoardTrigger {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['kind'] === 'string'
    && typeof value['name'] === 'string'
    && typeof value['summary'] === 'string'
    && isFiniteNumber(value['at'])
    && (value['source'] === undefined || isBoardPeer(value['source']))
    && (value['status'] === undefined || value['status'] === 'ok' || value['status'] === 'failed')
}

function isGroupBoardColumn(value: unknown): value is GroupBoardColumn {
  return isRecord(value)
    && typeof value['sessionId'] === 'string'
    && typeof value['title'] === 'string'
    && typeof value['running'] === 'boolean'
    && isFiniteNumber(value['latestActivityAt'])
    && Array.isArray(value['entries']) && value['entries'].every(isGroupBoardEntry)
    && typeof value['hasMore'] === 'boolean'
    && (value['context'] === undefined
      || (isRecord(value['context']) && isFiniteNumber(value['context']['subscribed']) && isFiniteNumber(value['context']['backlog'])))
    && (value['nextTimeEvent'] === undefined || isGroupBoardSchedule(value['nextTimeEvent']))
    && (value['lastTriggerEvent'] === undefined || isGroupBoardTrigger(value['lastTriggerEvent']))
    && Array.isArray(value['triggerEvents']) && value['triggerEvents'].every(isGroupBoardTriggerSubscription)
    && Array.isArray(value['timeEvents']) && value['timeEvents'].every(isGroupBoardSchedule)
}

function isSessionGroupValue(value: unknown): value is SessionGroup {
  return isRecord(value)
    && typeof value['id'] === 'string'
    && typeof value['name'] === 'string'
    && (value['ownerSessionId'] === undefined || typeof value['ownerSessionId'] === 'string')
    && Array.isArray(value['memberSessionIds']) && value['memberSessionIds'].every(sessionId => typeof sessionId === 'string')
    && isFiniteNumber(value['createdAt'])
    && isFiniteNumber(value['updatedAt'])
}

function isGroupBoardSnapshot(value: unknown): value is GroupBoardSnapshot {
  return isRecord(value)
    && Array.isArray(value['groups']) && value['groups'].every(isGroupOption)
    && (value['group'] === undefined || isSessionGroupValue(value['group']))
    && Array.isArray(value['columns']) && value['columns'].every(isGroupBoardColumn)
    && Array.isArray(value['flows']) && value['flows'].every(isGroupBoardFlow)
    && isFiniteNumber(value['revision'])
    && isFiniteNumber(value['serverNow'])
}

function isGroupBoardColumnPage(value: unknown): value is GroupBoardColumnPage {
  return isRecord(value)
    && typeof value['sessionId'] === 'string'
    && Array.isArray(value['entries']) && value['entries'].every(isGroupBoardEntry)
    && typeof value['hasMore'] === 'boolean'
    && isOptionalString(value['next'])
}

function isSessionInfo(value: unknown): value is SessionInfo {
  return isRecord(value)
    && typeof value['sessionId'] === 'string'
    && typeof value['running'] === 'boolean'
    && typeof value['blank'] === 'boolean'
    && isFiniteNumber(value['updatedAt'])
    && isOptionalString(value['title'])
    && isOptionalString(value['cwd'])
    && isOptionalString(value['groupId'])
    && isOptionalString(value['groupName'])
    && isOptionalString(value['createdBySessionId'])
}

function isGroupBoardCandidates(value: unknown): value is GroupBoardCandidates {
  return isRecord(value)
    && typeof value['groupId'] === 'string'
    && Array.isArray(value['sessions']) && value['sessions'].every(isSessionInfo)
}

function isGroupBoardJson(value: unknown): value is GroupBoardJson {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isGroupBoardJson)
  return isRecord(value) && Object.values(value).every(isGroupBoardJson)
}

function isGroupBoardEntryDetail(value: unknown): value is GroupBoardEntryDetail {
  return isRecord(value)
    && isGroupBoardEntry(value['entry'])
    && isOptionalString(value['text'])
    && (value['raw'] === undefined || isGroupBoardJson(value['raw']))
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
const apiCache = new WeakMap<object, Map<string, DaybreakSentinelApi>>()

export function createDaybreakSentinelApi(
  rpc: Pick<ClientConnectionRpc, 'call'>,
  sessionId: string,
): DaybreakSentinelApi {
  const bySession = apiCache.get(rpc as object)
  const cached = bySession?.get(sessionId)
  if (cached !== undefined) return cached
  async function invoke(endpoint: string, args: object, signal: AbortSignal): Promise<unknown> {
    const result = await rpc.call('/api', endpoint, { args }, signal)
    signal.throwIfAborted()
    if (!result.ok) throw new DaybreakSentinelRemoteError(result.error.code, result.error.message)
    return result.value
  }
  const api: DaybreakSentinelApi = {
    async list(signal) {
      const value = await invoke(ENDPOINTS.list, { sessionId }, signal)
      if (!isSnapshot(value)) throw new Error('daybreak-sentinel/invalid-list-response')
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
    async contextSubscriptionCreate(draft, signal) {
      const value = await invoke(ENDPOINTS.contextSubscriptionCreate, { sessionId, draft }, signal)
      if (!isEventSubscriptionRecord(value)) throw new Error('daybreak-sentinel/invalid-context-subscription-response')
      return value
    },
    async contextSubscriptionUpdate(id, patch, signal) {
      const value = await invoke(ENDPOINTS.contextSubscriptionUpdate, { sessionId, id, patch }, signal)
      if (!isEventSubscriptionRecord(value)) throw new Error('daybreak-sentinel/invalid-context-subscription-response')
      return value
    },
    async contextSubscriptionDelete(id, signal) {
      await invoke(ENDPOINTS.contextSubscriptionDelete, { sessionId, id }, signal)
    },
    async contextSubscriptionPause(id, enabled, signal) {
      const value = await invoke(ENDPOINTS.contextSubscriptionPause, { sessionId, id, enabled }, signal)
      if (!isEventSubscriptionRecord(value)) throw new Error('daybreak-sentinel/invalid-context-subscription-response')
      return value
    },
    async subscribeFuture(kind, params, signal) {
      await invoke(ENDPOINTS.subscribeFuture, { sessionId, kind, params }, signal)
    },
    async settings(signal) {
      const value = await invoke(ENDPOINTS.settings, {}, signal)
      if (!isSettings(value)) throw new Error('daybreak-sentinel/invalid-settings-response')
      return value
    },
    async timers(signal) {
      const value = await invoke(ENDPOINTS.timers, { sessionId }, signal)
      if (!isTimerSnapshot(value)) throw new Error('daybreak-sentinel/invalid-timers-response')
      return value
    },
    async createTimer(draft, signal, targetSession) {
      const value = await invoke(ENDPOINTS.createTimer, { sessionId, draft, ...(targetSession === undefined ? {} : { targetSession }) }, signal)
      if (!isTimer(value)) throw new Error('daybreak-sentinel/invalid-timer-response')
      return value
    },
    async updateTimer(id, patch, signal) {
      const value = await invoke(ENDPOINTS.updateTimer, { sessionId, id, patch }, signal)
      if (!isTimer(value)) throw new Error('daybreak-sentinel/invalid-timer-response')
      return value
    },
    async pauseTimer(id, paused, signal) {
      const value = await invoke(ENDPOINTS.pauseTimer, { sessionId, id, paused }, signal)
      if (!isTimer(value)) throw new Error('daybreak-sentinel/invalid-timer-response')
      return value
    },
    async cancelTimer(id, signal) {
      await invoke(ENDPOINTS.cancelTimer, { sessionId, id }, signal)
    },
    async createTimerPreset(draft, signal) {
      const value = await invoke(ENDPOINTS.createTimerPreset, { sessionId, draft }, signal)
      if (!isPreset(value)) throw new Error('daybreak-sentinel/invalid-preset-response')
      return value
    },
    async updateTimerPreset(presetId, patch, signal) {
      const value = await invoke(ENDPOINTS.updateTimerPreset, { sessionId, presetId, patch }, signal)
      if (!isPreset(value)) throw new Error('daybreak-sentinel/invalid-preset-response')
      return value
    },
    async adoptTimerPreset(presetId, signal) {
      const value = await invoke(ENDPOINTS.adoptTimerPreset, { sessionId, presetId }, signal)
      if (!isTimer(value)) throw new Error('daybreak-sentinel/invalid-timer-response')
      return value
    },
    async deleteTimerPreset(presetId, signal) {
      await invoke(ENDPOINTS.deleteTimerPreset, { sessionId, presetId }, signal)
    },
    async createAbsence(draft, signal, targetSession) {
      const value = await invoke(ENDPOINTS.createAbsence, { sessionId, draft, ...(targetSession === undefined ? {} : { targetSession }) }, signal)
      if (!isAbsence(value)) throw new Error('daybreak-sentinel/invalid-absence-response')
      return value
    },
    async updateAbsence(id, patch, signal) {
      const value = await invoke(ENDPOINTS.updateAbsence, { sessionId, id, patch }, signal)
      if (!isAbsence(value)) throw new Error('daybreak-sentinel/invalid-absence-response')
      return value
    },
    async cancelAbsence(id, signal) {
      await invoke(ENDPOINTS.cancelAbsence, { sessionId, id }, signal)
    },
    async createRule(draft, signal, targetSession) {
      const value = await invoke(ENDPOINTS.createRule, { sessionId, draft, ...(targetSession === undefined ? {} : { targetSession }) }, signal)
      if (!isRule(value)) throw new Error('daybreak-sentinel/invalid-rule-response')
      return value
    },
    async updateRule(id, patch, signal) {
      const value = await invoke(ENDPOINTS.updateRule, { sessionId, id, patch }, signal)
      if (!isRule(value)) throw new Error('daybreak-sentinel/invalid-rule-response')
      return value
    },
    async testRule(id, signal) {
      const value = await invoke(ENDPOINTS.testRule, { sessionId, id }, signal)
      if (!isRecord(value) || typeof value['matched'] !== 'boolean'
        || typeof value['fired'] !== 'boolean' || typeof value['detail'] !== 'string') {
        throw new Error('daybreak-sentinel/invalid-rule-test-response')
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
      if (!isRule(value)) throw new Error('daybreak-sentinel/invalid-rule-response')
      return value
    },
    async cancelRule(id, signal) {
      await invoke(ENDPOINTS.cancelRule, { sessionId, id }, signal)
    },
    async setRuleSubscribed(id, subscribed, signal) {
      const value = await invoke(ENDPOINTS.setRuleSubscribed, { sessionId, id, subscribed }, signal)
      if (!isRule(value)) throw new Error('daybreak-sentinel/invalid-rule-response')
      return value
    },
    async updateSettings(hosts, publishDelivery, signal) {
      const value = await invoke(ENDPOINTS.updateSettings, {
        sessionId,
        httpPollAllowedHosts: hosts,
        ...(publishDelivery === undefined ? {} : { publishDelivery }),
      }, signal)
      if (!isSettings(value)) throw new Error('daybreak-sentinel/invalid-settings-response')
      return value
    },
    async cleanup(filter, signal) {
      const value = await invoke(ENDPOINTS.cleanup, { sessionId, filter }, signal)
      if (!isCleanupResult(value)) throw new Error('daybreak-sentinel/invalid-cleanup-response')
      return value
    },
    async turnList(signal) {
      const value = await invoke(ENDPOINTS.turnList, { sessionId }, signal)
      if (!isTurnListSnapshot(value)) throw new Error('daybreak-sentinel/invalid-turn-list-response')
      return value
    },
    async turnSubscribe(sources, wake, delivery, signal) {
      const value = await invoke(ENDPOINTS.turnSubscribe, { sessionId, sources, wake, delivery }, signal)
      if (!isRecord(value) || typeof value['id'] !== 'string') throw new Error('daybreak-sentinel/invalid-turn-response')
      return value as unknown as TurnSubscriptionRecord
    },
    async turnSubscriptionCreate(draft, signal) {
      const value = await invoke(ENDPOINTS.turnSubscriptionCreate, { sessionId, draft }, signal)
      if (!isTurnSubscription(value)) throw new Error('daybreak-sentinel/invalid-turn-response')
      return value
    },
    async turnSubscriptionUpdate(id, patch, signal) {
      const value = await invoke(ENDPOINTS.turnSubscriptionUpdate, { sessionId, subscriptionId: id, patch }, signal)
      if (!isTurnSubscription(value)) throw new Error('daybreak-sentinel/invalid-turn-response')
      return value
    },
    async ruleSubscriptionCreate(ruleId, draft, signal) {
      const value = await invoke(ENDPOINTS.ruleSubscriptionCreate, { sessionId, ruleId, draft }, signal)
      if (!isRuleSubscription(value)) throw new Error('daybreak-sentinel/invalid-rule-subscription-response')
      return value
    },
    async ruleSubscriptionUpdate(id, patch, signal) {
      const value = await invoke(ENDPOINTS.ruleSubscriptionUpdate, { sessionId, subscriptionId: id, patch }, signal)
      if (!isRuleSubscription(value)) throw new Error('daybreak-sentinel/invalid-rule-subscription-response')
      return value
    },
    async ruleSubscriptionDelete(id, signal) {
      await invoke(ENDPOINTS.ruleSubscriptionDelete, { sessionId, subscriptionId: id }, signal)
    },
    async turnUnsubscribe(selector, signal) {
      const value = await invoke(ENDPOINTS.turnUnsubscribe, { sessionId, selector }, signal)
      if (!isRecord(value) || !Array.isArray(value['removedSubscriptionIds']) || !Array.isArray(value['removedSources'])) {
        throw new Error('daybreak-sentinel/invalid-turn-unsubscribe-response')
      }
      return value as unknown as TurnUnsubscribeResult
    },
    async turnPause(subscriptionId, enabled, signal) {
      const value = await invoke(ENDPOINTS.turnPause, { sessionId, subscriptionId, enabled }, signal)
      if (!isRecord(value) || typeof value['id'] !== 'string') throw new Error('daybreak-sentinel/invalid-turn-response')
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
    if (!result.ok) throw new DaybreakSentinelRemoteError(result.error.code, result.error.message)
    return result.value
  }
  async function snapshot(value: unknown): Promise<GroupSnapshot> {
    if (!isGroupSnapshot(value)) throw new Error('daybreak-sentinel/invalid-groups-response')
    return value
  }
  return {
    async groups(sessionId, signal) {
      return await snapshot(await invoke(ENDPOINTS.groups, { sessionId }, signal))
    },
    async picker(sessionId, signal) {
      const value = await invoke(ENDPOINTS.groupPicker, { sessionId }, signal)
      if (!isGroupPickerSnapshot(value)) throw new Error('daybreak-sentinel/invalid-group-picker-response')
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

/** One board adapter per Connection RPC handle; the board is not session-bound. */
const boardApiCache = new WeakMap<object, GroupBoardApi>()

/**
 * Bind the global session-group board to one Connection RPC caller.
 * @param rpc - the Connection handle's RPC face.
 * @returns the board adapter.
 */
export function createGroupBoardApi(rpc: Pick<ClientConnectionRpc, 'call'>): GroupBoardApi {
  const cached = boardApiCache.get(rpc as object)
  if (cached !== undefined) return cached
  async function invoke(endpoint: string, args: object, signal?: AbortSignal): Promise<unknown> {
    const result = await rpc.call('/api', endpoint, { args }, signal)
    signal?.throwIfAborted()
    if (!result.ok) throw new DaybreakSentinelRemoteError(result.error.code, result.error.message)
    return result.value
  }
  function snapshot(value: unknown): GroupBoardSnapshot {
    if (!isGroupBoardSnapshot(value)) throw new Error('daybreak-sentinel/invalid-board-response')
    return value
  }
  const api: GroupBoardApi = {
    async board(groupId, signal) {
      return snapshot(await invoke(ENDPOINTS.groupBoard, groupId === undefined ? {} : { groupId }, signal))
    },
    async candidates(groupId, signal) {
      const value = await invoke(ENDPOINTS.groupBoardCandidates, { groupId }, signal)
      if (!isGroupBoardCandidates(value)) throw new Error('daybreak-sentinel/invalid-board-candidates-response')
      return value
    },
    async entry(groupId, sessionId, entryId, signal) {
      const value = await invoke(ENDPOINTS.groupBoardEntry, { groupId, sessionId, entryId }, signal)
      if (!isGroupBoardEntryDetail(value)) throw new Error('daybreak-sentinel/invalid-board-entry-response')
      return value
    },
    async column(groupId, sessionId, before, signal) {
      const value = await invoke(
        ENDPOINTS.groupBoardColumn,
        before === undefined ? { groupId, sessionId } : { groupId, sessionId, before },
        signal,
      )
      if (!isGroupBoardColumnPage(value)) throw new Error('daybreak-sentinel/invalid-board-column-response')
      return value
    },
    async wait(revision, signal) {
      const value = await invoke(ENDPOINTS.groupBoardWait, { revision }, signal)
      if (!isFiniteNumber(value)) throw new Error('daybreak-sentinel/invalid-board-wait-response')
      return value
    },
    async createGroup(name, signal) {
      return snapshot(await invoke(ENDPOINTS.boardCreateGroup, { name }, signal))
    },
    async renameGroup(groupId, name, signal) {
      return snapshot(await invoke(ENDPOINTS.boardRenameGroup, { groupId, name }, signal))
    },
    async deleteGroup(groupId, signal) {
      return snapshot(await invoke(ENDPOINTS.boardDeleteGroup, { groupId }, signal))
    },
    async addMembers(groupId, sessionIds, signal) {
      return snapshot(await invoke(ENDPOINTS.boardAddMembers, { groupId, sessionIds }, signal))
    },
    async removeMember(groupId, sessionId, signal) {
      return snapshot(await invoke(ENDPOINTS.boardRemoveMember, { groupId, sessionId }, signal))
    },
  }
  boardApiCache.set(rpc as object, api)
  return api
}