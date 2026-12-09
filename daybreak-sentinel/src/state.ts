/**
 * The state document of the daybreak sentinel: subscriptions, parameter values,
 * queues, the event log, timers, absence watchers, and custom-event rules.
 * It is separate from any other plugin's state and never reads another
 * plugin's document.
 *
 * Every mutation rewrites the whole document through a temporary file and one
 * rename, so a reader never observes a partial write. Mutations are serialized
 * because publications, step injections, and timer ticks can interleave on the
 * event loop.
 *
 * Version 1 documents (subscriptions, queues, log only) are migrated on read.
 * Unknown document fields are ignored on read: a document written by a later
 * build that adds fields remains readable.
 *
 * @module @elysium/daybreak-sentinel/state
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {
  AbsenceTimer, ContextEvent, ContextOrigin, DeliveryMode, EventLogEntry, EventOutcome, EventRule,
  EventParameterValues, EventSubscriptionRecord, FutureSubscription, GateDocument, GateSettings, GroupDocument,
  InternalEventName, PendingRetire, QueueRecord,
  RuleCondition, RuleScript, RuleSubscriptionRecord, RuleTrigger, SessionGroup, SessionRecord, TimerInstance,
  TimerPreset, TimerSchedule,
} from './types.ts'
import type { TurnSubscriptionRecord } from './turn-subscriptions.ts'
import { INTERNAL_EVENT_NAMES } from './constants.ts'
import { DaybreakSentinelError, describeError } from './errors.ts'

/** File name of the gate document inside the configured state directory. */
export const DOCUMENT_FILE_NAME = 'daybreak-sentinel-state.json'

/** Document generation this build writes. */
export const DOCUMENT_VERSION = 2

/** Retained event-log rows per session. */
export const EVENT_LOG_LIMIT = 50

/** Retained consumed ids and dedupe keys per session. */
export const QUEUE_HISTORY_LIMIT = 64

/** A session with no stored state. */
const EMPTY_SESSION: SessionRecord = { contexts: {}, events: [] }

/** A session with no queued events. */
const EMPTY_QUEUE: QueueRecord = { events: [], consumed: [], dedupe: {} }

/** A fresh, never-written document. */
function emptyDocument(): GateDocument {
  return {
    version: DOCUMENT_VERSION,
    sessions: {},
    queues: {},
    futureSubscriptions: [],
    timers: { instances: [], presets: [], absence: [], lastSeenByKind: {} },
    rules: { definitions: [] },
    groups: { groups: [], sessionGroup: {} },
    settings: { httpPollAllowedHosts: [], publishDelivery: 'direct', updatedAt: 0 },
    turnSubscriptions: [],
    ruleSubscriptions: [],
    messageRoots: {},
    updatedAt: new Date(0).toISOString(),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMissingFile(error: unknown): boolean {
  return isRecord(error) && error['code'] === 'ENOENT'
}

function invalid(file: string, message: string): DaybreakSentinelError {
  return new DaybreakSentinelError('STATE_INVALID', `daybreak-sentinel cannot use ${file}: ${message}`, { path: file })
}

function stringArray(value: unknown, label: string, file: string): string[] {
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
    throw invalid(file, `${label} must be a string array`)
  }
  return [...value]
}

function booleanRecord(value: unknown, label: string, file: string): Record<string, boolean> {
  if (!isRecord(value) || Object.values(value).some(entry => typeof entry !== 'boolean')) {
    throw invalid(file, `${label} must be a boolean record`)
  }
  return { ...value } as Record<string, boolean>
}

function numberRecord(value: unknown, label: string, file: string): Record<string, number> {
  if (!isRecord(value) || Object.values(value).some(entry => typeof entry !== 'number' || !Number.isFinite(entry))) {
    throw invalid(file, `${label} must be a number record`)
  }
  return { ...value } as Record<string, number>
}

function requiredString(value: unknown, label: string, file: string): string {
  if (typeof value !== 'string') throw invalid(file, `${label} must be a string`)
  return value
}

function optionalString(value: unknown, label: string, file: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw invalid(file, `${label} must be a string`)
  return value
}

function requiredNumber(value: unknown, label: string, file: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid(file, `${label} must be a finite number`)
  return value
}

function optionalNumber(value: unknown, label: string, file: string): number | undefined {
  if (value === undefined) return undefined
  return requiredNumber(value, label, file)
}



function parseOrigin(value: unknown, label: string, file: string): ContextOrigin | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw invalid(file, `${label} must be an object`)
  const instance = optionalString(value['instance'], `${label}.instance`, file)
  const sessionId = optionalString(value['sessionId'], `${label}.sessionId`, file)
  const channel = optionalString(value['channel'], `${label}.channel`, file)
  const conversation = optionalString(value['conversation'], `${label}.conversation`, file)
  return {
    plugin: requiredString(value['plugin'], `${label}.plugin`, file),
    ...(instance === undefined ? {} : { instance }),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(channel === undefined ? {} : { channel }),
    ...(conversation === undefined ? {} : { conversation }),
  }
}

function isContentBlock(value: unknown): value is ContentBlock {
  if (!isRecord(value) || typeof value['type'] !== 'string' || value['type'] === '') return false
  if (value['type'] === 'text' && typeof value['text'] !== 'string') return false
  return true
}

function parseContent(value: unknown, label: string, file: string): readonly ContentBlock[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw invalid(file, `${label} must be a content-block array`)
  return value.map((entry, index) => {
    if (!isContentBlock(entry)) throw invalid(file, `${label}[${String(index)}] is not a content block`)
    return entry
  })
}

function parseJsonValue(value: unknown, label: string, file: string): unknown {
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    throw invalid(file, `${label} is not JSON-serializable`)
  }
}

function parseParameterValues(value: unknown, label: string, file: string): EventParameterValues | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw invalid(file, `${label} must be an object`)
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) out[key] = parseJsonValue(entry, `${label}.${key}`, file)
  return out
}

function parseEvent(value: unknown, label: string, file: string): ContextEvent {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const visibility = value['visibility']
  if (!isRecord(visibility)) throw invalid(file, `${label}.visibility must be an object`)
  const sessionIds = visibility['sessionIds']
  const origin = parseOrigin(value['origin'], `${label}.origin`, file)
  const content = parseContent(value['content'], `${label}.content`, file)
  const params = value['params'] !== undefined ? value['params'] : value['payload']
  const causationId = optionalString(value['causationId'], `${label}.causationId`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    kind: requiredString(value['kind'], `${label}.kind`, file),
    source: requiredString(value['source'], `${label}.source`, file),
    ...(origin === undefined ? {} : { origin }),
    summary: requiredString(value['summary'], `${label}.summary`, file),
    ...(params === undefined ? {} : { params }),
    ...(value['payload'] === undefined ? {} : { payload: value['payload'] }),
    ...(content === undefined ? {} : { content }),
    visibility: sessionIds === undefined ? {} : { sessionIds: stringArray(sessionIds, `${label}.visibility.sessionIds`, file) },
    active: value['active'] === true,
    dedupeKey: typeof value['dedupeKey'] === 'string' ? value['dedupeKey'] : '',
    ...(typeof value['ttlMs'] === 'number' ? { ttlMs: value['ttlMs'] } : {}),
    ...(typeof value['maxBytes'] === 'number' ? { maxBytes: value['maxBytes'] } : {}),
    ...(causationId === undefined ? {} : { causationId }),
    createdAt: typeof value['createdAt'] === 'number' ? value['createdAt'] : 0,
  }
}

function parseLogEntry(value: unknown, label: string, file: string): EventLogEntry {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const outcome = value['outcome']
  const outcomes: readonly EventOutcome[] = ['published', 'delivered', 'consumed', 'failed', 'dropped']
  if (typeof value['id'] !== 'string' || typeof value['kind'] !== 'string'
    || !outcomes.includes(outcome as EventOutcome) || typeof value['at'] !== 'number') {
    throw invalid(file, `${label} is not an event-log row`)
  }
  const origin = parseOrigin(value['origin'], `${label}.origin`, file)
  const eventId = optionalString(value['eventId'], `${label}.eventId`, file)
  const source = optionalString(value['source'], `${label}.source`, file)
  const summary = optionalString(value['summary'], `${label}.summary`, file)
  const causationId = optionalString(value['causationId'], `${label}.causationId`, file)
  return {
    id: value['id'],
    ...(eventId === undefined ? {} : { eventId }),
    kind: value['kind'],
    ...(source === undefined ? {} : { source }),
    ...(origin === undefined ? {} : { origin }),
    ...(summary === undefined ? {} : { summary }),
    ...(causationId === undefined ? {} : { causationId }),
    outcome: outcome as EventOutcome,
    at: value['at'],
    ...(typeof value['detail'] === 'string' ? { detail: value['detail'] } : {}),
  }
}

function parseContextSubscription(value: unknown, label: string, file: string): EventSubscriptionRecord {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const params = value['params'] === undefined
    ? undefined
    : parseParameterValues(value['params'], `${label}.params`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    subscriberSessionId: requiredString(value['subscriberSessionId'], `${label}.subscriberSessionId`, file),
    kind: requiredString(value['kind'], `${label}.kind`, file),
    ...(optionalString(value['name'], `${label}.name`, file) === undefined
      ? {}
      : { name: value['name'] as string }),
    enabled: value['enabled'] === undefined ? true : value['enabled'] === true,
    wake: value['wake'] !== false,
    ...(optionalDelivery(value['delivery'], `${label}.delivery`, file) === undefined
      ? {}
      : { delivery: value['delivery'] as DeliveryMode }),
    ...(params === undefined ? {} : { params }),
    createdAt: optionalNumber(value['createdAt'], `${label}.createdAt`, file) ?? 0,
    updatedAt: optionalNumber(value['updatedAt'], `${label}.updatedAt`, file) ?? 0,
  }
}

function parseSession(value: unknown, label: string, file: string): SessionRecord {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const params = value['params']
  const parsedParams: Record<string, EventParameterValues> = {}
  if (params !== undefined) {
    if (!isRecord(params)) throw invalid(file, `${label}.params must be an object`)
    for (const [kind, entry] of Object.entries(params)) {
      const values = parseParameterValues(entry, `${label}.params.${kind}`, file)
      if (values !== undefined) parsedParams[kind] = values
    }
  }
  const parsedDeliveries: Record<string, DeliveryMode> = {}
  const deliveries = value['deliveries']
  if (deliveries !== undefined) {
    if (!isRecord(deliveries)) throw invalid(file, `${label}.deliveries must be an object`)
    for (const [kind, entry] of Object.entries(deliveries)) {
      const delivery = optionalDelivery(entry, `${label}.deliveries.${kind}`, file)
      if (delivery !== undefined) parsedDeliveries[kind] = delivery
    }
  }
  const contextSubscriptions = Array.isArray(value['contextSubscriptions'])
    ? value['contextSubscriptions'].map((entry, index) =>
      parseContextSubscription(entry, `${label}.contextSubscriptions[${String(index)}]`, file))
    : []
  return {
    contexts: value['contexts'] === undefined ? {} : booleanRecord(value['contexts'], `${label}.contexts`, file),
    events: Array.isArray(value['events'])
      ? value['events'].map((entry, index) => parseLogEntry(entry, `${label}.events[${String(index)}]`, file))
      : [],
    ...(Object.keys(parsedParams).length === 0 ? {} : { params: parsedParams }),
    ...(Object.keys(parsedDeliveries).length === 0 ? {} : { deliveries: parsedDeliveries }),
    ...(contextSubscriptions.length === 0 ? {} : { contextSubscriptions }),
    ...(optionalString(value['createdBySessionId'], `${label}.createdBySessionId`, file) === undefined
      ? {}
      : { createdBySessionId: value['createdBySessionId'] as string }),
    ...(optionalNumber(value['firstSeenAt'], `${label}.firstSeenAt`, file) === undefined
      ? {}
      : { firstSeenAt: value['firstSeenAt'] as number }),
  }
}

function parseQueue(value: unknown, label: string, file: string): QueueRecord {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const events = value['events']
  if (!Array.isArray(events)) throw invalid(file, `${label}.events must be an array`)
  const dedupe = value['dedupe']
  if (dedupe !== undefined && (!isRecord(dedupe) || Object.values(dedupe).some(entry => typeof entry !== 'number'))) {
    throw invalid(file, `${label}.dedupe must be a number record`)
  }
  return {
    events: events.map((entry, index) => parseEvent(entry, `${label}.events[${String(index)}]`, file)),
    consumed: value['consumed'] === undefined ? [] : stringArray(value['consumed'], `${label}.consumed`, file),
    dedupe: dedupe === undefined ? {} : { ...dedupe } as Record<string, number>,
  }
}

function parseSchedule(value: unknown, label: string, file: string): TimerSchedule {
  if (!isRecord(value)) throw invalid(file, `${label} must be an object`)
  const kind = value['kind']
  switch (kind) {
    case 'once':
      return { kind, at: requiredNumber(value['at'], `${label}.at`, file) }
    case 'after':
      return { kind, afterMs: requiredNumber(value['afterMs'], `${label}.afterMs`, file) }
    case 'rrule': {
      const rrule = requiredString(value['rrule'], `${label}.rrule`, file)
      const timeZone = optionalString(value['timeZone'], `${label}.timeZone`, file)
      return { kind, rrule, ...(timeZone === undefined ? {} : { timeZone }) }
    }
    case 'seconds':
      return { kind, everySeconds: requiredNumber(value['everySeconds'], `${label}.everySeconds`, file) }
    default:
      throw invalid(file, `${label}.kind is not a timer schedule`)
  }
}

function parsePendingRetire(value: unknown, label: string, file: string): PendingRetire | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw invalid(file, `${label} must be an object`)
  return {
    eventId: requiredString(value['eventId'], `${label}.eventId`, file),
    deadlineAt: requiredNumber(value['deadlineAt'], `${label}.deadlineAt`, file),
  }
}

function optionalDelivery(value: unknown, label: string, file: string): DeliveryMode | undefined {
  if (value === undefined) return undefined
  if (value === 'direct' || value === 'queue') return value
  throw invalid(file, `${label} must be "direct" or "queue"`)
}

function parseTimerInstance(value: unknown, label: string, file: string): TimerInstance {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const presetId = optionalString(value['presetId'], `${label}.presetId`, file)
  const nextDueAt = value['nextDueAt'] === null ? null : requiredNumber(value['nextDueAt'], `${label}.nextDueAt`, file)
  const expiresAt = optionalNumber(value['expiresAt'], `${label}.expiresAt`, file)
  const createdAt = requiredNumber(value['createdAt'], `${label}.createdAt`, file)
  const anchorAt = optionalNumber(value['anchorAt'], `${label}.anchorAt`, file) ?? createdAt
  const pendingRetire = parsePendingRetire(value['pendingRetire'], `${label}.pendingRetire`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    ownerSessionId: requiredString(value['ownerSessionId'], `${label}.ownerSessionId`, file),
    ...(optionalString(value['createdBySessionId'], `${label}.createdBySessionId`, file) === undefined
      ? {}
      : { createdBySessionId: value['createdBySessionId'] as string }),
    ...(presetId === undefined ? {} : { presetId }),
    name: requiredString(value['name'], `${label}.name`, file),
    schedule: parseSchedule(value['schedule'], `${label}.schedule`, file),
    content: requiredString(value['content'], `${label}.content`, file),
    wake: value['wake'] === true,
    ...(optionalDelivery(value['delivery'], `${label}.delivery`, file) === undefined
      ? {}
      : { delivery: value['delivery'] as DeliveryMode }),
    anchorAt,
    enabled: value['enabled'] === true,
    nextDueAt,
    ...(optionalNumber(value['lastFiredAt'], `${label}.lastFiredAt`, file) === undefined
      ? {}
      : { lastFiredAt: value['lastFiredAt'] as number }),
    firedCount: value['firedCount'] === undefined ? 0 : requiredNumber(value['firedCount'], `${label}.firedCount`, file),
    ...(optionalNumber(value['missedCount'], `${label}.missedCount`, file) === undefined
      ? {}
      : { missedCount: value['missedCount'] as number }),
    ...(optionalString(value['lastError'], `${label}.lastError`, file) === undefined
      ? {}
      : { lastError: value['lastError'] as string }),
    createdAt,
    updatedAt: requiredNumber(value['updatedAt'], `${label}.updatedAt`, file),
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...(optionalString(value['tag'], `${label}.tag`, file) === undefined
      ? {}
      : { tag: value['tag'] as string }),
    ...(optionalNumber(value['maxFires'], `${label}.maxFires`, file) === undefined
      ? {}
      : { maxFires: value['maxFires'] as number }),
    ...(value['autoDelete'] === true ? { autoDelete: true } : {}),
    ...(pendingRetire === undefined ? {} : { pendingRetire }),
  }
}

function parseTimerPreset(value: unknown, label: string, file: string): TimerPreset {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const updatedAt = optionalNumber(value['updatedAt'], `${label}.updatedAt`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    ownerSessionId: requiredString(value['ownerSessionId'], `${label}.ownerSessionId`, file),
    ...(optionalString(value['createdBySessionId'], `${label}.createdBySessionId`, file) === undefined
      ? {}
      : { createdBySessionId: value['createdBySessionId'] as string }),
    name: requiredString(value['name'], `${label}.name`, file),
    schedule: parseSchedule(value['schedule'], `${label}.schedule`, file),
    content: requiredString(value['content'], `${label}.content`, file),
    wake: value['wake'] === true,
    ...(optionalDelivery(value['delivery'], `${label}.delivery`, file) === undefined
      ? {}
      : { delivery: value['delivery'] as DeliveryMode }),
    createdAt: requiredNumber(value['createdAt'], `${label}.createdAt`, file),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(optionalString(value['tag'], `${label}.tag`, file) === undefined
      ? {}
      : { tag: value['tag'] as string }),
  }
}

function parseAbsence(value: unknown, label: string, file: string): AbsenceTimer {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const name = optionalString(value['name'], `${label}.name`, file)
  const lastFiredAt = optionalNumber(value['lastFiredAt'], `${label}.lastFiredAt`, file)
  const pendingRetire = parsePendingRetire(value['pendingRetire'], `${label}.pendingRetire`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    ownerSessionId: requiredString(value['ownerSessionId'], `${label}.ownerSessionId`, file),
    ...(optionalString(value['createdBySessionId'], `${label}.createdBySessionId`, file) === undefined
      ? {}
      : { createdBySessionId: value['createdBySessionId'] as string }),
    ...(name === undefined ? {} : { name }),
    kinds: stringArray(value['kinds'], `${label}.kinds`, file),
    quietMs: requiredNumber(value['quietMs'], `${label}.quietMs`, file),
    lastSeenAt: requiredNumber(value['lastSeenAt'], `${label}.lastSeenAt`, file),
    fired: value['fired'] === true,
    enabled: value['enabled'] === true,
    ...(optionalDelivery(value['delivery'], `${label}.delivery`, file) === undefined
      ? {}
      : { delivery: value['delivery'] as DeliveryMode }),
    createdAt: requiredNumber(value['createdAt'], `${label}.createdAt`, file),
    updatedAt: requiredNumber(value['updatedAt'], `${label}.updatedAt`, file),
    ...(lastFiredAt === undefined ? {} : { lastFiredAt }),
    ...(value['firedCount'] === undefined
      ? {}
      : { firedCount: requiredNumber(value['firedCount'], `${label}.firedCount`, file) }),
    ...(optionalString(value['tag'], `${label}.tag`, file) === undefined
      ? {}
      : { tag: value['tag'] as string }),
    ...(optionalNumber(value['maxFires'], `${label}.maxFires`, file) === undefined
      ? {}
      : { maxFires: value['maxFires'] as number }),
    ...(value['autoDelete'] === true ? { autoDelete: true } : {}),
    ...(pendingRetire === undefined ? {} : { pendingRetire }),
  }
}

function parseCondition(value: unknown, label: string, file: string): RuleCondition {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const op = value['op']
  const ops: readonly RuleCondition['op'][] = ['eq', 'neq', 'contains', 'matches', 'gt', 'lt', 'exists']
  if (!ops.includes(op as RuleCondition['op'])) throw invalid(file, `${label}.op is not a condition operator`)
  return {
    field: requiredString(value['field'], `${label}.field`, file),
    op: op as RuleCondition['op'],
    ...(value['value'] === undefined ? {} : { value: value['value'] }),
  }
}

function parseScript(value: unknown, label: string, file: string): RuleScript | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw invalid(file, `${label} must be an object`)
  const timeoutMs = optionalNumber(value['timeoutMs'], `${label}.timeoutMs`, file)
  const memoryMb = optionalNumber(value['memoryMb'], `${label}.memoryMb`, file)
  return {
    source: requiredString(value['source'], `${label}.source`, file),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(memoryMb === undefined ? {} : { memoryMb }),
  }
}

function parseTrigger(value: unknown, label: string, file: string): RuleTrigger {
  if (!isRecord(value)) throw invalid(file, `${label} must be an object`)
  const kind = value['kind']
  switch (kind) {
    case 'time':
      return { kind, schedule: parseSchedule(value['schedule'], `${label}.schedule`, file) }
    case 'absence':
      return {
        kind,
        kinds: stringArray(value['kinds'], `${label}.kinds`, file),
        quietMs: requiredNumber(value['quietMs'], `${label}.quietMs`, file),
      }
    case 'internal': {
      const event = requiredString(value['event'], `${label}.event`, file)
      if (!(INTERNAL_EVENT_NAMES as readonly string[]).includes(event)) {
        throw invalid(file, `${label}.event is not an exposed internal event`)
      }
      return { kind, event: event as InternalEventName }
    }
    case 'http-poll': {
      const jsonPath = optionalString(value['jsonPath'], `${label}.jsonPath`, file)
      return {
        kind,
        url: requiredString(value['url'], `${label}.url`, file),
        intervalMs: requiredNumber(value['intervalMs'], `${label}.intervalMs`, file),
        ...(jsonPath === undefined ? {} : { jsonPath }),
      }
    }
    case 'webhook':
      return { kind }
    case 'composite': {
      const op = value['op']
      const ops: readonly ('all' | 'any' | 'not' | 'sequence')[] = ['all', 'any', 'not', 'sequence']
      if (!ops.includes(op as 'all')) throw invalid(file, `${label}.op is not a composite operator`)
      const triggers = value['triggers']
      if (!Array.isArray(triggers)) throw invalid(file, `${label}.triggers must be an array`)
      const windowMs = optionalNumber(value['windowMs'], `${label}.windowMs`, file)
      return {
        kind,
        op: op as 'all',
        triggers: triggers.map((entry, index) => parseTrigger(entry, `${label}.triggers[${String(index)}]`, file)),
        ...(windowMs === undefined ? {} : { windowMs }),
      }
    }
    default:
      throw invalid(file, `${label}.kind is not a rule trigger`)
  }
}

function parseRule(value: unknown, label: string, file: string): EventRule {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const visibility = value['visibility']
  if (visibility !== undefined && !isRecord(visibility)) throw invalid(file, `${label}.visibility must be an object`)
  const sessionIds = isRecord(visibility) ? visibility['sessionIds'] : undefined
  const where = value['where']
  if (where !== undefined && !Array.isArray(where)) throw invalid(file, `${label}.where must be an array`)
  const script = parseScript(value['script'], `${label}.script`, file)
  const expiresAt = optionalNumber(value['expiresAt'], `${label}.expiresAt`, file)
  const pendingRetire = parsePendingRetire(value['pendingRetire'], `${label}.pendingRetire`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    ownerSessionId: requiredString(value['ownerSessionId'], `${label}.ownerSessionId`, file),
    ...(optionalString(value['createdBySessionId'], `${label}.createdBySessionId`, file) === undefined
      ? {}
      : { createdBySessionId: value['createdBySessionId'] as string }),
    name: requiredString(value['name'], `${label}.name`, file),
    trigger: parseTrigger(value['trigger'], `${label}.trigger`, file),
    where: where === undefined
      ? []
      : where.map((entry, index) => parseCondition(entry, `${label}.where[${String(index)}]`, file)),
    contentTemplate: requiredString(value['contentTemplate'], `${label}.contentTemplate`, file),
    ...(script === undefined ? {} : { script }),
    wake: value['wake'] === true,
    ...(optionalDelivery(value['delivery'], `${label}.delivery`, file) === undefined
      ? {}
      : { delivery: value['delivery'] as DeliveryMode }),
    visibility: sessionIds === undefined
      ? {}
      : { sessionIds: stringArray(sessionIds, `${label}.visibility.sessionIds`, file) },
    cooldownMs: value['cooldownMs'] === undefined ? 0 : requiredNumber(value['cooldownMs'], `${label}.cooldownMs`, file),
    maxFires: value['maxFires'] === undefined ? 0 : requiredNumber(value['maxFires'], `${label}.maxFires`, file),
    ...(value['autoDelete'] === true ? { autoDelete: true } : {}),
    ...(value['autoSubscribe'] === undefined ? {} : { autoSubscribe: value['autoSubscribe'] !== false }),
    ...(optionalString(value['tag'], `${label}.tag`, file) === undefined
      ? {}
      : { tag: value['tag'] as string }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
    enabled: value['enabled'] !== false,
    ...(optionalString(value['webhookTokenHash'], `${label}.webhookTokenHash`, file) === undefined
      ? {}
      : { webhookTokenHash: value['webhookTokenHash'] as string }),
    fireCount: value['fireCount'] === undefined ? 0 : requiredNumber(value['fireCount'], `${label}.fireCount`, file),
    ...(optionalNumber(value['lastFiredAt'], `${label}.lastFiredAt`, file) === undefined
      ? {}
      : { lastFiredAt: value['lastFiredAt'] as number }),
    ...(optionalString(value['lastError'], `${label}.lastError`, file) === undefined
      ? {}
      : { lastError: value['lastError'] as string }),
    ...(optionalNumber(value['nextDueAt'], `${label}.nextDueAt`, file) === undefined
      ? {}
      : { nextDueAt: value['nextDueAt'] as number }),
    ...(optionalNumber(value['anchorAt'], `${label}.anchorAt`, file) === undefined
      ? {}
      : { anchorAt: value['anchorAt'] as number }),
    ...(optionalNumber(value['completedAt'], `${label}.completedAt`, file) === undefined
      ? {}
      : { completedAt: value['completedAt'] as number }),
    createdAt: requiredNumber(value['createdAt'], `${label}.createdAt`, file),
    updatedAt: requiredNumber(value['updatedAt'], `${label}.updatedAt`, file),
    ...(pendingRetire === undefined ? {} : { pendingRetire }),
  }
}

function parseFutureSubscription(value: unknown, label: string, file: string): FutureSubscription {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const params = parseParameterValues(value['params'], `${label}.params`, file) ?? {}
  const groupId = optionalString(value['groupId'], `${label}.groupId`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    kind: requiredString(value['kind'], `${label}.kind`, file),
    params,
    createdAt: requiredNumber(value['createdAt'], `${label}.createdAt`, file),
    ...(groupId === undefined ? {} : { groupId }),
  }
}

/** Parse one persisted turn subscription and its per-source cursors. */
function parseTurnSubscription(value: unknown, label: string, file: string): TurnSubscriptionRecord {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const sources = value['sources']
  if (!Array.isArray(sources)) throw invalid(file, `${label}.sources must be an array`)
  const name = optionalString(value['name'], `${label}.name`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    ...(name === undefined ? {} : { name }),
    subscriberSessionId: requiredString(value['subscriberSessionId'], `${label}.subscriberSessionId`, file),
    groupId: requiredString(value['groupId'], `${label}.groupId`, file),
    ...(optionalDelivery(value['delivery'], `${label}.delivery`, file) === undefined
      ? {}
      : { delivery: value['delivery'] as DeliveryMode }),
    sources: sources.map((entry, index) => {
      const sourceLabel = `${label}.sources[${String(index)}]`
      if (!isRecord(entry)) throw invalid(file, `${sourceLabel} is not an object`)
      const cursor = entry['cursor']
      if (!isRecord(cursor)) throw invalid(file, `${sourceLabel}.cursor is not an object`)
      const turn = requiredNumber(cursor['turn'], `${sourceLabel}.cursor.turn`, file)
      const seq = requiredNumber(cursor['seq'], `${sourceLabel}.cursor.seq`, file)
      if (!Number.isSafeInteger(turn) || turn < 0) throw invalid(file, `${sourceLabel}.cursor.turn must be a non-negative integer`)
      if (!Number.isSafeInteger(seq) || seq < 0) throw invalid(file, `${sourceLabel}.cursor.seq must be a non-negative integer`)
      return {
        sessionId: requiredString(entry['sessionId'], `${sourceLabel}.sessionId`, file),
        cursor: { turn, seq },
      }
    }),
    enabled: value['enabled'] === true,
    wake: value['wake'] === true,
    createdAt: requiredNumber(value['createdAt'], `${label}.createdAt`, file),
    updatedAt: requiredNumber(value['updatedAt'], `${label}.updatedAt`, file),
  }
}

/** Parse one persisted named subscription to a rule-generated event. */
function parseRuleSubscription(value: unknown, label: string, file: string): RuleSubscriptionRecord {
  if (!isRecord(value)) throw invalid(file, `${label} is not an object`)
  const delivery = optionalDelivery(value['delivery'], `${label}.delivery`, file)
  return {
    id: requiredString(value['id'], `${label}.id`, file),
    subscriberSessionId: requiredString(value['subscriberSessionId'], `${label}.subscriberSessionId`, file),
    ruleId: requiredString(value['ruleId'], `${label}.ruleId`, file),
    kind: requiredString(value['kind'], `${label}.kind`, file),
    name: requiredString(value['name'], `${label}.name`, file),
    enabled: value['enabled'] === true,
    delivery: delivery ?? 'direct',
    wake: value['wake'] === true,
    createdAt: requiredNumber(value['createdAt'], `${label}.createdAt`, file),
    updatedAt: requiredNumber(value['updatedAt'], `${label}.updatedAt`, file),
  }
}

function parseGroups(value: unknown, file: string): GroupDocument {
  if (value === undefined) return { groups: [], sessionGroup: {} }
  if (!isRecord(value)) throw invalid(file, '"groups" must be an object')
  const groups: SessionGroup[] = []
  const rawGroups = value['groups']
  if (rawGroups !== undefined) {
    if (!Array.isArray(rawGroups)) throw invalid(file, 'groups.groups must be an array')
    for (const [index, entry] of rawGroups.entries()) {
      if (!isRecord(entry)) throw invalid(file, `groups.groups[${String(index)}] is not an object`)
      // `ownerSessionId` from documents written by an older build is ignored.
      groups.push({
        id: requiredString(entry['id'], `groups.groups[${String(index)}].id`, file),
        name: requiredString(entry['name'], `groups.groups[${String(index)}].name`, file),
        memberSessionIds: stringArray(entry['memberSessionIds'], `groups.groups[${String(index)}].memberSessionIds`, file),
        createdAt: requiredNumber(entry['createdAt'], `groups.groups[${String(index)}].createdAt`, file),
        updatedAt: requiredNumber(entry['updatedAt'], `groups.groups[${String(index)}].updatedAt`, file),
      })
    }
  }
  const sessionGroup: Record<string, string> = {}
  const rawMap = value['sessionGroup']
  if (rawMap !== undefined) {
    if (!isRecord(rawMap)) throw invalid(file, 'groups.sessionGroup must be an object')
    for (const [sessionId, groupId] of Object.entries(rawMap)) {
      if (typeof groupId !== 'string' || groupId === '') throw invalid(file, `groups.sessionGroup.${sessionId} must be a non-empty string`)
      sessionGroup[sessionId] = groupId
    }
  }
  return { groups, sessionGroup }
}

function parseSettings(value: unknown, file: string): GateSettings {
  if (value === undefined) return { httpPollAllowedHosts: [], publishDelivery: 'direct', updatedAt: 0 }
  if (!isRecord(value)) throw invalid(file, '"settings" must be an object')
  return {
    httpPollAllowedHosts: value['httpPollAllowedHosts'] === undefined
      ? []
      : stringArray(value['httpPollAllowedHosts'], 'settings.httpPollAllowedHosts', file),
    ...(optionalDelivery(value['publishDelivery'], 'settings.publishDelivery', file) === undefined
      ? {}
      : { publishDelivery: value['publishDelivery'] as DeliveryMode }),
    updatedAt: value['updatedAt'] === undefined ? 0 : requiredNumber(value['updatedAt'], 'settings.updatedAt', file),
  }
}

function parseDocument(value: unknown, file: string): GateDocument {
  if (!isRecord(value)) throw invalid(file, 'the document is not an object')
  const version = value['version']
  if (version !== 1 && version !== DOCUMENT_VERSION) {
    throw invalid(file, `unsupported document version ${String(version)}`)
  }
  const sessions: Record<string, SessionRecord> = {}
  const sessionSection = value['sessions']
  if (sessionSection !== undefined) {
    if (!isRecord(sessionSection)) throw invalid(file, '"sessions" must be an object')
    for (const [id, entry] of Object.entries(sessionSection)) sessions[id] = parseSession(entry, `sessions.${id}`, file)
  }
  const queues: Record<string, QueueRecord> = {}
  const queueSection = value['queues']
  if (queueSection !== undefined) {
    if (!isRecord(queueSection)) throw invalid(file, '"queues" must be an object')
    for (const [id, entry] of Object.entries(queueSection)) queues[id] = parseQueue(entry, `queues.${id}`, file)
  }
  const future: FutureSubscription[] = []
  const futureSection = value['futureSubscriptions']
  if (futureSection !== undefined) {
    if (!Array.isArray(futureSection)) throw invalid(file, '"futureSubscriptions" must be an array')
    for (const [index, entry] of futureSection.entries()) {
      future.push(parseFutureSubscription(entry, `futureSubscriptions[${String(index)}]`, file))
    }
  }
  const timersSection = value['timers']
  const instances: TimerInstance[] = []
  const presets: TimerPreset[] = []
  const absence: AbsenceTimer[] = []
  const lastSeenByKind: Record<string, number> = {}
  if (timersSection !== undefined) {
    if (!isRecord(timersSection)) throw invalid(file, '"timers" must be an object')
    const rawInstances = timersSection['instances']
    if (rawInstances !== undefined) {
      if (!Array.isArray(rawInstances)) throw invalid(file, 'timers.instances must be an array')
      for (const [index, entry] of rawInstances.entries()) {
        instances.push(parseTimerInstance(entry, `timers.instances[${String(index)}]`, file))
      }
    }
    const rawPresets = timersSection['presets']
    if (rawPresets !== undefined) {
      if (!Array.isArray(rawPresets)) throw invalid(file, 'timers.presets must be an array')
      for (const [index, entry] of rawPresets.entries()) {
        presets.push(parseTimerPreset(entry, `timers.presets[${String(index)}]`, file))
      }
    }
    const rawAbsence = timersSection['absence']
    if (rawAbsence !== undefined) {
      if (!Array.isArray(rawAbsence)) throw invalid(file, 'timers.absence must be an array')
      for (const [index, entry] of rawAbsence.entries()) {
        absence.push(parseAbsence(entry, `timers.absence[${String(index)}]`, file))
      }
    }
    const rawSeen = timersSection['lastSeenByKind']
    if (rawSeen !== undefined) Object.assign(lastSeenByKind, numberRecord(rawSeen, 'timers.lastSeenByKind', file))
  }
  const turnSubscriptions: TurnSubscriptionRecord[] = []
  const turnSection = value['turnSubscriptions']
  if (turnSection !== undefined) {
    if (!Array.isArray(turnSection)) throw invalid(file, '"turnSubscriptions" must be an array')
    for (const [index, entry] of turnSection.entries()) {
      turnSubscriptions.push(parseTurnSubscription(entry, `turnSubscriptions[${String(index)}]`, file))
    }
  }
  const ruleSubscriptions: RuleSubscriptionRecord[] = []
  const ruleSubscriptionSection = value['ruleSubscriptions']
  if (ruleSubscriptionSection !== undefined) {
    if (!Array.isArray(ruleSubscriptionSection)) throw invalid(file, '"ruleSubscriptions" must be an array')
    for (const [index, entry] of ruleSubscriptionSection.entries()) {
      ruleSubscriptions.push(parseRuleSubscription(entry, `ruleSubscriptions[${String(index)}]`, file))
    }
  }
  const messageRoots: Record<string, string> = {}
  const rootSection = value['messageRoots']
  if (rootSection !== undefined) {
    if (!isRecord(rootSection)) throw invalid(file, '"messageRoots" must be an object')
    for (const [messageId, root] of Object.entries(rootSection)) {
      if (typeof root !== 'string' || root === '') {
        throw invalid(file, `messageRoots.${messageId} must be a non-empty string`)
      }
      messageRoots[messageId] = root
    }
  }
  const definitions: EventRule[] = []
  const rulesSection = value['rules']
  if (rulesSection !== undefined) {
    if (!isRecord(rulesSection)) throw invalid(file, '"rules" must be an object')
    const rawDefinitions = rulesSection['definitions']
    if (rawDefinitions !== undefined) {
      if (!Array.isArray(rawDefinitions)) throw invalid(file, 'rules.definitions must be an array')
      for (const [index, entry] of rawDefinitions.entries()) {
        definitions.push(parseRule(entry, `rules.definitions[${String(index)}]`, file))
      }
    }
  }
  return {
    version: DOCUMENT_VERSION,
    sessions,
    queues,
    futureSubscriptions: future,
    timers: { instances, presets, absence, lastSeenByKind },
    rules: { definitions },
    groups: parseGroups(value['groups'], file),
    settings: parseSettings(value['settings'], file),
    turnSubscriptions,
    ruleSubscriptions,
    messageRoots,
    updatedAt: typeof value['updatedAt'] === 'string' ? value['updatedAt'] : new Date(0).toISOString(),
  }
}

/** One session's resolved subscription state. */
export interface ResolvedSubscription {
  /** Whether the kind is subscribed. */
  readonly enabled: boolean
  /** Stored parameter values, explicit ones first and a future rule's as fallback. */
  readonly params: EventParameterValues
  /** Delivery path selected for this subscription, when one was stored. */
  readonly delivery?: DeliveryMode
  /** True when a future-session rule supplied the subscription. */
  readonly future: boolean
}

/** Persisted subscriptions, parameter values, queues, logs, timers, and rules. */
export class DaybreakSentinelStore {
  private document: GateDocument
  private writing: Promise<void> = Promise.resolve()
  private readonly file: string
  private readonly changeListeners = new Set<() => void>()

  private constructor(file: string, document: GateDocument) {
    this.file = file
    this.document = document
  }

  /**
   * Open (or create, or migrate) the document in one state directory.
   * @param stateDir - absolute directory holding the document.
   * @returns the opened store.
   * @throws DaybreakSentinelError `STATE_INVALID` when the directory is relative or the document is unreadable.
   */
  static async open(stateDir: string): Promise<DaybreakSentinelStore> {
    if (!isAbsolute(stateDir)) {
      throw new DaybreakSentinelError('STATE_INVALID', `daybreak-sentinel stateDir must be absolute, got ${JSON.stringify(stateDir)}`, {
        path: stateDir, reason: 'not-absolute',
      })
    }
    try {
      await mkdir(stateDir, { recursive: true })
    } catch (error: unknown) {
      throw new DaybreakSentinelError('STATE_INVALID', `daybreak-sentinel cannot create ${stateDir}: ${describeError(error)}`, {
        path: stateDir, reason: 'mkdir',
      })
    }
    const file = join(stateDir, DOCUMENT_FILE_NAME)
    let raw: string | undefined
    try {
      raw = await readFile(file, 'utf8')
    } catch (error: unknown) {
      if (!isMissingFile(error)) {
        throw new DaybreakSentinelError('STATE_INVALID', `daybreak-sentinel cannot read ${file}: ${describeError(error)}`, {
          path: file, reason: 'unreadable',
        })
      }
    }
    if (raw === undefined) return new DaybreakSentinelStore(file, emptyDocument())
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error: unknown) {
      throw invalid(file, `not valid JSON: ${describeError(error)}`)
    }
    return new DaybreakSentinelStore(file, parseDocument(parsed, file))
  }

  /** ISO timestamp of the last committed write. */
  get updatedAt(): string {
    return this.document.updatedAt
  }

  /**
   * Observe every durable document write.
   * @param listener - called after a write commits; it must not mutate the store.
   * @returns a disposer that removes the listener.
   */
  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener)
    return () => { this.changeListeners.delete(listener) }
  }

  /** Every session id the document knows. */
  sessionIds(): readonly string[] {
    return Object.keys(this.document.sessions)
  }

  /** One session's gate state; an unknown session reads as empty. */
  session(sessionId: string): SessionRecord {
    return this.document.sessions[sessionId] ?? EMPTY_SESSION
  }

  /** Context subscriptions of one session; a missing kind means off. */
  contexts(sessionId: string): Readonly<Record<string, boolean>> {
    return this.session(sessionId).contexts
  }

  /** Named external-event subscriptions owned by one session. */
  contextSubscriptions(sessionId: string): readonly EventSubscriptionRecord[] {
    return [...(this.session(sessionId).contextSubscriptions ?? [])]
      .sort((left, right) => left.createdAt - right.createdAt)
  }

  /** Named subscriptions for one external kind, plus legacy boolean state. */
  contextSubscriptionsForKind(sessionId: string, kind: string): readonly EventSubscriptionRecord[] {
    const session = this.session(sessionId)
    const named = (session.contextSubscriptions ?? []).filter(entry => entry.kind === kind)
    if (named.length > 0) return [...named].sort((left, right) => left.createdAt - right.createdAt)
    const legacy = this.subscription(sessionId, kind)
    if (!legacy.enabled) return []
    return [{
      id: legacy.future ? `future:${kind}` : `legacy:${kind}`,
      subscriberSessionId: sessionId,
      kind,
      enabled: true,
      wake: true,
      ...(legacy.delivery === undefined ? {} : { delivery: legacy.delivery }),
      params: legacy.params,
      createdAt: 0,
      updatedAt: 0,
    }]
  }

  /** Insert or replace one external-event subscription. */
  async putContextSubscription(record: EventSubscriptionRecord): Promise<void> {
    await this.change((document) => {
      const current = document.sessions[record.subscriberSessionId] ?? EMPTY_SESSION
      const existing = current.contextSubscriptions ?? []
      const next = existing.some(entry => entry.id === record.id)
        ? existing.map(entry => entry.id === record.id ? record : entry)
        : [...existing, record]
      return {
        ...document,
        sessions: {
          ...document.sessions,
          [record.subscriberSessionId]: { ...current, contextSubscriptions: next },
        },
      }
    })
  }

  /** Remove one external-event subscription by id. */
  async removeContextSubscription(sessionId: string, id: string): Promise<void> {
    await this.change((document) => {
      const current = document.sessions[sessionId] ?? EMPTY_SESSION
      return {
        ...document,
        sessions: {
          ...document.sessions,
          [sessionId]: {
            ...current,
            contextSubscriptions: (current.contextSubscriptions ?? []).filter(entry => entry.id !== id),
          },
        },
      }
    })
  }

  /**
   * Resolve one session's subscription for a kind, including future rules.
   * @param sessionId - subscriber session.
   * @param kind - registered kind.
   * @returns the explicit state, or the future rule that applies.
   */
  subscription(sessionId: string, kind: string): ResolvedSubscription {
    const session = this.document.sessions[sessionId]
    const explicit = session?.contexts[kind]
    if (explicit !== undefined) {
      return {
        enabled: explicit,
        params: session?.params?.[kind] ?? {},
        ...(session?.deliveries?.[kind] === undefined ? {} : { delivery: session.deliveries[kind] }),
        future: false,
      }
    }
    const firstSeenAt = session?.firstSeenAt ?? 0
    const currentGroup = this.groupOf(sessionId)
    const rule = this.document.futureSubscriptions.find(candidate =>
      candidate.kind === kind
      && candidate.createdAt < firstSeenAt
      && (candidate.groupId === undefined || candidate.groupId === currentGroup))
    if (rule !== undefined) return { enabled: true, params: rule.params, future: true }
    return { enabled: false, params: {}, future: false }
  }

  /** Every future-session subscription rule. */
  futureSubscriptions(): readonly FutureSubscription[] {
    return this.document.futureSubscriptions
  }

  /**
   * Subscribe or unsubscribe one context kind for one session.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @param enabled - false unsubscribes it and blocks a future rule for this session.
   * @returns after the document is durable.
   */
  async setContext(sessionId: string, kind: string, enabled: boolean): Promise<void> {
    await this.change((document) => {
      const current = document.sessions[sessionId] ?? EMPTY_SESSION
      return {
        ...document,
        sessions: {
          ...document.sessions,
          [sessionId]: {
            ...current,
            contexts: { ...current.contexts, [kind]: enabled },
            ...(enabled || current.contextSubscriptions === undefined
              ? {}
              : { contextSubscriptions: current.contextSubscriptions.filter(entry => entry.kind !== kind) }),
          },
        },
      }
    })
  }

  /**
   * Store source-defined parameter values for one subscription.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @param params - parameter values.
   * @returns after the document is durable.
   */
  async setSubscriptionParams(sessionId: string, kind: string, params: EventParameterValues): Promise<void> {
    await this.change((document) => {
      const current = document.sessions[sessionId] ?? EMPTY_SESSION
      return {
        ...document,
        sessions: {
          ...document.sessions,
          [sessionId]: {
            ...current,
            params: { ...current.params, [kind]: params },
          },
        },
      }
    })
  }

  /**
   * Store the delivery path for one session's subscription.
   * @param sessionId - target session.
   * @param kind - registered kind.
   * @param delivery - direct or queue.
   * @returns after the document is durable.
   */
  async setSubscriptionDelivery(sessionId: string, kind: string, delivery: DeliveryMode): Promise<void> {
    await this.change((document) => {
      const current = document.sessions[sessionId] ?? EMPTY_SESSION
      return {
        ...document,
        sessions: {
          ...document.sessions,
          [sessionId]: {
            ...current,
            deliveries: { ...current.deliveries, [kind]: delivery },
          },
        },
      }
    })
  }

  /**
   * Record that one session exists now in memory. Existing records keep their
   * first time. The next document write persists the observation.
   * @param sessionId - target session.
   * @param at - observation time.
   */
  markSessionSeen(sessionId: string, at: number): void {
    const current = this.document.sessions[sessionId]
    if (current?.firstSeenAt !== undefined) return
    this.document = {
      ...this.document,
      sessions: {
        ...this.document.sessions,
        [sessionId]: { contexts: {}, events: [], ...current, firstSeenAt: at },
      },
    }
  }

  /**
   * Record one session observation and persist it.
   * @param sessionId - target session.
   * @param at - observation time.
   * @returns after the document is durable when the record changed.
   */
  async noteSession(sessionId: string, at: number): Promise<void> {
    const previous = this.document.sessions[sessionId]?.firstSeenAt
    this.markSessionSeen(sessionId, at)
    if (previous !== undefined) return
    await this.change(document => ({ ...document }))
  }

  /**
   * Record which session created another session through DaybreakSentinel.
   * @param sessionId - the created session.
   * @param creatorSessionId - the requesting session.
   * @returns after the document is durable.
   */
  async setSessionCreatedBy(sessionId: string, creatorSessionId: string): Promise<void> {
    await this.change((document) => {
      const current = document.sessions[sessionId] ?? EMPTY_SESSION
      return {
        ...document,
        sessions: {
          ...document.sessions,
          [sessionId]: { ...current, createdBySessionId: creatorSessionId },
        },
      }
    })
  }

  /** Session that created one session through DaybreakSentinel, when known. */
  sessionCreatedBy(sessionId: string): string | undefined {
    return this.document.sessions[sessionId]?.createdBySessionId
  }

  /**
   * Add a future-session subscription rule.
   * @param kind - kind future sessions subscribe.
   * @param params - parameter values applied to those subscriptions.
   * @param createdAt - rule creation time.
   * @returns the stored rule.
   */
  async addFutureSubscription(kind: string, params: EventParameterValues, createdAt: number, groupId?: string): Promise<FutureSubscription> {
    const rule: FutureSubscription = { id: randomUUID(), kind, params, createdAt, ...(groupId === undefined ? {} : { groupId }) }
    await this.change(document => ({ ...document, futureSubscriptions: [...document.futureSubscriptions, rule] }))
    return rule
  }

  /**
   * Remove one future-session subscription rule.
   * @param id - rule identity.
   * @returns after the document is durable.
   */
  async removeFutureSubscription(id: string): Promise<void> {
    await this.change(document => ({
      ...document,
      futureSubscriptions: document.futureSubscriptions.filter(rule => rule.id !== id),
    }))
  }

  /** Every persisted turn subscription. */
  turnSubscriptions(): readonly TurnSubscriptionRecord[] {
    return this.document.turnSubscriptions ?? []
  }

  /** Insert or replace one turn subscription by identity. */
  async putTurnSubscription(record: TurnSubscriptionRecord): Promise<void> {
    await this.change((document) => {
      const existing = document.turnSubscriptions ?? []
      const index = existing.findIndex(entry => entry.id === record.id)
      const next = index < 0 ? [...existing, record] : existing.map(entry => entry.id === record.id ? record : entry)
      return { ...document, turnSubscriptions: next }
    })
  }

  /** Remove one turn subscription by identity. */
  async removeTurnSubscription(id: string): Promise<void> {
    await this.change(document => ({
      ...document,
      turnSubscriptions: (document.turnSubscriptions ?? []).filter(entry => entry.id !== id),
    }))
  }

  /** Every named subscription to a rule-generated event. */
  ruleSubscriptions(): readonly RuleSubscriptionRecord[] {
    return this.document.ruleSubscriptions ?? []
  }

  /** Named rule-event subscriptions owned by one subscriber session. */
  ruleSubscriptionsForSession(sessionId: string): readonly RuleSubscriptionRecord[] {
    return this.ruleSubscriptions().filter(entry => entry.subscriberSessionId === sessionId)
  }

  /** Named rule-event subscriptions pointing at one rule definition. */
  ruleSubscriptionsForRule(ruleId: string): readonly RuleSubscriptionRecord[] {
    return this.ruleSubscriptions().filter(entry => entry.ruleId === ruleId)
  }

  /** Insert or replace one named rule-event subscription by identity. */
  async putRuleSubscription(record: RuleSubscriptionRecord): Promise<void> {
    await this.change((document) => {
      const existing = document.ruleSubscriptions ?? []
      const index = existing.findIndex(entry => entry.id === record.id)
      const next = index < 0 ? [...existing, record] : existing.map(entry => entry.id === record.id ? record : entry)
      return { ...document, ruleSubscriptions: next }
    })
  }

  /** Remove one named rule-event subscription by identity. */
  async removeRuleSubscription(id: string): Promise<void> {
    await this.change(document => ({
      ...document,
      ruleSubscriptions: (document.ruleSubscriptions ?? []).filter(entry => entry.id !== id),
    }))
  }

  /** Resolve the root message id of one previously delivered envelope. */
  messageRoot(messageId: string): string | undefined {
    return this.document.messageRoots?.[messageId]
  }

  /** Remember the root message id of every new envelope. */
  async rememberMessageRoot(messageId: string, rootId: string): Promise<void> {
    await this.change(document => ({
      ...document,
      messageRoots: { ...(document.messageRoots ?? {}), [messageId]: rootId },
    }))
  }

  /** Every session group, in creation order. */
  groups(): readonly SessionGroup[] {
    return this.document.groups?.groups ?? []
  }

  /** One group by identity. */
  group(id: string): SessionGroup | undefined {
    return this.groups().find(group => group.id === id)
  }

  /** Group id a session belongs to, or undefined. */
  groupOf(sessionId: string): string | undefined {
    return this.document.groups?.sessionGroup[sessionId]
  }

  /** Session-id to group-id map. */
  groupMap(): Readonly<Record<string, string>> {
    return this.document.groups?.sessionGroup ?? {}
  }

  /** Groups one session belongs to. */
  groupsFor(sessionId: string): readonly SessionGroup[] {
    return this.groups().filter(group => group.memberSessionIds.includes(sessionId))
  }

  /** Create one empty global group. Joining a session is a separate membership write. */
  async createGroup(name: string, at: number): Promise<SessionGroup> {
    const group: SessionGroup = {
      id: randomUUID(),
      name,
      memberSessionIds: [],
      createdAt: at,
      updatedAt: at,
    }
    await this.change(document => ({
      ...document,
      groups: {
        groups: [...(document.groups?.groups ?? []), group],
        sessionGroup: { ...(document.groups?.sessionGroup ?? {}) },
      },
    }))
    return group
  }

  /** Rename one group. */
  async renameGroup(id: string, name: string, at: number): Promise<SessionGroup> {
    const group = this.group(id)
    if (group === undefined) {
      throw new DaybreakSentinelError('GROUP_UNKNOWN', `session group ${JSON.stringify(id)} does not exist`, { groupId: id })
    }
    const next = { ...group, name, updatedAt: at }
    await this.putGroup(next)
    return next
  }

  /** Add one member and move it out of any previous group. */
  async addGroupMember(groupId: string, sessionId: string, at: number): Promise<SessionGroup> {
    const group = this.group(groupId)
    if (group === undefined) {
      throw new DaybreakSentinelError('GROUP_UNKNOWN', `session group ${JSON.stringify(groupId)} does not exist`, { groupId })
    }
    await this.change((document) => {
      const groups = (document.groups?.groups ?? []).map((entry) => {
        const members = entry.id === groupId
          ? [...new Set([...entry.memberSessionIds, sessionId])]
          : entry.memberSessionIds.filter(member => member !== sessionId)
        return entry.id === groupId || entry.memberSessionIds.includes(sessionId)
          ? { ...entry, memberSessionIds: members, ...(entry.id === groupId ? { updatedAt: at } : {}) }
          : entry
      })
      const sessionGroup = { ...(document.groups?.sessionGroup ?? {}), [sessionId]: groupId }
      return {
        ...document,
        groups: { groups, sessionGroup },
      }
    })
    return this.group(groupId) as SessionGroup
  }

  /** Remove one member from a group and leave it ungrouped. */
  async removeGroupMember(groupId: string, sessionId: string, at: number): Promise<void> {
    const group = this.group(groupId)
    if (group === undefined) {
      throw new DaybreakSentinelError('GROUP_UNKNOWN', `session group ${JSON.stringify(groupId)} does not exist`, { groupId })
    }
    await this.change((document) => {
      const groups = (document.groups?.groups ?? []).map(entry => entry.id === groupId
        ? { ...entry, memberSessionIds: entry.memberSessionIds.filter(member => member !== sessionId), updatedAt: at }
        : entry)
      const sessionGroup = { ...(document.groups?.sessionGroup ?? {}) }
      if (sessionGroup[sessionId] === groupId) delete sessionGroup[sessionId]
      return { ...document, groups: { groups, sessionGroup } }
    })
  }

  /**
   * Assign one session to a target group, or clear its membership, in one
   * durable write. Groups are ownerless, so leaving never transfers ownership
   * and an empty group stays available for later members.
   * @param sessionId - session changing its own membership.
   * @param groupId - target group, or null to leave every group.
   * @param at - mutation time.
   */
  async assignSessionGroup(sessionId: string, groupId: string | null, at: number): Promise<void> {
    if (groupId !== null && this.group(groupId) === undefined) {
      throw new DaybreakSentinelError('GROUP_UNKNOWN', `session group ${JSON.stringify(groupId)} does not exist`, { groupId })
    }
    await this.change((document) => {
      const groups = (document.groups?.groups ?? []).map((entry) => {
        if (groupId !== null && entry.id === groupId) {
          return { ...entry, memberSessionIds: [...new Set([...entry.memberSessionIds, sessionId])], updatedAt: at }
        }
        if (!entry.memberSessionIds.includes(sessionId)) return entry
        return { ...entry, memberSessionIds: entry.memberSessionIds.filter(member => member !== sessionId), updatedAt: at }
      })
      const sessionGroup = { ...(document.groups?.sessionGroup ?? {}) }
      if (groupId === null) delete sessionGroup[sessionId]
      else sessionGroup[sessionId] = groupId
      return { ...document, groups: { groups, sessionGroup } }
    })
  }

  /** Remove one session from whichever group holds it. */
  async removeSessionFromAnyGroup(sessionId: string, at: number): Promise<void> {
    await this.change((document) => {
      const groups = (document.groups?.groups ?? []).map(entry => entry.memberSessionIds.includes(sessionId)
        ? { ...entry, memberSessionIds: entry.memberSessionIds.filter(member => member !== sessionId), updatedAt: at }
        : entry)
      const sessionGroup = { ...(document.groups?.sessionGroup ?? {}) }
      delete sessionGroup[sessionId]
      return { ...document, groups: { groups, sessionGroup } }
    })
  }

  /** Delete one group; members become ungrouped and keep their data. */
  async deleteGroup(id: string): Promise<void> {
    if (this.group(id) === undefined) {
      throw new DaybreakSentinelError('GROUP_UNKNOWN', `session group ${JSON.stringify(id)} does not exist`, { groupId: id })
    }
    await this.change((document) => {
      const sessionGroup: Record<string, string> = {}
      for (const [sessionId, groupId] of Object.entries(document.groups?.sessionGroup ?? {})) {
        if (groupId !== id) sessionGroup[sessionId] = groupId
      }
      return {
        ...document,
        groups: {
          groups: (document.groups?.groups ?? []).filter(group => group.id !== id),
          sessionGroup,
        },
      }
    })
  }

  private async putGroup(group: SessionGroup): Promise<void> {
    await this.change(document => ({
      ...document,
      groups: {
        groups: (document.groups?.groups ?? []).map(entry => entry.id === group.id ? group : entry),
        sessionGroup: { ...(document.groups?.sessionGroup ?? {}) },
      },
    }))
  }

  /** Persistent Host settings. */
  settings(): GateSettings {
    return this.document.settings ?? { httpPollAllowedHosts: [], updatedAt: 0 }
  }

  /** Replace the HTTP-poll hostname allowlist. */
  async setHttpAllowedHosts(hosts: readonly string[], at: number): Promise<GateSettings> {
    const previous = this.settings()
    const settings: GateSettings = {
      httpPollAllowedHosts: [...hosts],
      ...(previous.publishDelivery === undefined ? {} : { publishDelivery: previous.publishDelivery }),
      updatedAt: at,
    }
    await this.change(document => ({ ...document, settings }))
    return settings
  }

  /** Replace the UI-selected delivery path for external context publications. */
  async setPublishDelivery(delivery: DeliveryMode, at: number): Promise<GateSettings> {
    const previous = this.settings()
    const settings: GateSettings = {
      httpPollAllowedHosts: previous.httpPollAllowedHosts,
      publishDelivery: delivery,
      updatedAt: at,
    }
    await this.change(document => ({ ...document, settings }))
    return settings
  }

  /**
   * Remove every subscription, parameter value, queue entry, and future rule of one kind.
   * Event-log history stays intact.
   */
  async purgeKind(kind: string): Promise<void> {
    await this.change((document) => {
      const sessions: Record<string, SessionRecord> = {}
      for (const [sessionId, session] of Object.entries(document.sessions)) {
        const contexts = Object.fromEntries(Object.entries(session.contexts).filter(([key]) => key !== kind))
        const params = session.params === undefined
          ? undefined
          : Object.fromEntries(Object.entries(session.params).filter(([key]) => key !== kind))
        const deliveries = session.deliveries === undefined
          ? undefined
          : Object.fromEntries(Object.entries(session.deliveries).filter(([key]) => key !== kind))
        const contextSubscriptions = session.contextSubscriptions === undefined
          ? undefined
          : session.contextSubscriptions.filter(entry => entry.kind !== kind)
        sessions[sessionId] = {
          ...session,
          contexts,
          ...(params === undefined ? {} : { params }),
          ...(deliveries === undefined ? {} : { deliveries }),
          ...(contextSubscriptions === undefined ? {} : { contextSubscriptions }),
        }
      }
      const queues: Record<string, QueueRecord> = {}
      for (const [sessionId, queue] of Object.entries(document.queues)) {
        queues[sessionId] = {
          ...queue,
          events: queue.events.filter(event => event.kind !== kind),
        }
      }
      return {
        ...document,
        sessions,
        queues,
        futureSubscriptions: document.futureSubscriptions.filter(rule => rule.kind !== kind),
        ruleSubscriptions: (document.ruleSubscriptions ?? []).filter(subscription => subscription.kind !== kind),
      }
    })
  }

  /** Remove queued direct events of one definition family and identity. */
  async purgeDirectQueue(kind: string, key: 'timerId' | 'absenceId', id: string): Promise<void> {
    await this.change((document) => {
      const queues: Record<string, QueueRecord> = {}
      for (const [sessionId, queue] of Object.entries(document.queues)) {
        queues[sessionId] = {
          ...queue,
          events: queue.events.filter(event => !(
            event.kind === kind
            && isRecord(event.params)
            && event.params[key] === id
          )),
        }
      }
      return { ...document, queues }
    })
  }

  /** Whether any session queue still holds one event id. */
  eventStillQueued(eventId: string): boolean {
    for (const queue of Object.values(this.document.queues)) {
      if (queue.events.some(event => event.id === eventId)) return true
    }
    return false
  }

  /**
   * Drop one event id from every session queue, used only by the TTL fallback
   * of a pending retirement.
   * @param eventId - the event identity.
   * @returns after the document is durable when a copy existed.
   */
  async dropQueuedEvent(eventId: string): Promise<void> {
    await this.change((document) => {
      let changed = false
      const queues: Record<string, QueueRecord> = {}
      for (const [sessionId, queue] of Object.entries(document.queues)) {
        const events = queue.events.filter(event => event.id !== eventId)
        if (events.length !== queue.events.length) changed = true
        queues[sessionId] = { ...queue, events }
      }
      return changed ? { ...document, queues } : document
    })
  }

  /**
   * Append one event-log row for one session, newest first.
   * @param sessionId - target session.
   * @param entry - the row.
   * @returns after the document is durable.
   */
  async logEvent(sessionId: string, entry: EventLogEntry): Promise<void> {
    await this.change((document) => {
      const latest = document.sessions[sessionId] ?? EMPTY_SESSION
      return {
        ...document,
        sessions: {
          ...document.sessions,
          [sessionId]: { ...latest, events: [entry, ...latest.events].slice(0, EVENT_LOG_LIMIT) },
        },
      }
    })
  }

  /** One session's recent event-log rows, newest first. */
  events(sessionId: string): readonly EventLogEntry[] {
    return this.session(sessionId).events
  }

  /** The queue of one session. */
  queue(sessionId: string): QueueRecord {
    return this.document.queues[sessionId] ?? EMPTY_QUEUE
  }

  /**
   * Replace one session's queue.
   * @param sessionId - target session.
   * @param mutate - receives the current queue and returns the next one.
   * @returns after the document is durable.
   */
  async mutateQueue(sessionId: string, mutate: (queue: QueueRecord) => QueueRecord): Promise<void> {
    const current = this.queue(sessionId)
    const next = mutate(current)
    if (next === current) return
    await this.change(document => ({ ...document, queues: { ...document.queues, [sessionId]: next } }))
  }

  /** Every timer instance. */
  timers(): readonly TimerInstance[] {
    return this.document.timers.instances
  }

  /** One timer instance by identity. */
  timer(id: string): TimerInstance | undefined {
    return this.document.timers.instances.find(timer => timer.id === id)
  }

  /**
   * Insert or replace one timer instance.
   * @param timer - complete instance.
   * @returns after the document is durable.
   */
  async putTimer(timer: TimerInstance): Promise<void> {
    await this.change((document) => {
      const rest = document.timers.instances.filter(entry => entry.id !== timer.id)
      return { ...document, timers: { ...document.timers, instances: [...rest, timer] } }
    })
  }

  /**
   * Remove one timer instance.
   * @param id - timer identity.
   * @returns after the document is durable.
   */
  async removeTimer(id: string): Promise<void> {
    await this.change(document => ({
      ...document,
      timers: { ...document.timers, instances: document.timers.instances.filter(timer => timer.id !== id) },
    }))
  }

  /** Every timer preset. */
  presets(): readonly TimerPreset[] {
    return this.document.timers.presets
  }

  /** One timer preset by identity. */
  preset(id: string): TimerPreset | undefined {
    return this.document.timers.presets.find(preset => preset.id === id)
  }

  /**
   * Insert or replace one timer preset.
   * @param preset - complete preset.
   * @returns after the document is durable.
   */
  async putPreset(preset: TimerPreset): Promise<void> {
    await this.change((document) => {
      const rest = document.timers.presets.filter(entry => entry.id !== preset.id)
      return { ...document, timers: { ...document.timers, presets: [...rest, preset] } }
    })
  }

  /**
   * Remove one timer preset. Adopted instances keep running.
   * @param id - preset identity.
   * @returns after the document is durable.
   */
  async removePreset(id: string): Promise<void> {
    await this.change(document => ({
      ...document,
      timers: { ...document.timers, presets: document.timers.presets.filter(preset => preset.id !== id) },
    }))
  }

  /** Every absence watcher. */
  absences(): readonly AbsenceTimer[] {
    return this.document.timers.absence
  }

  /** One absence watcher by identity. */
  absence(id: string): AbsenceTimer | undefined {
    return this.document.timers.absence.find(entry => entry.id === id)
  }

  /**
   * Insert or replace one absence watcher.
   * @param absence - complete watcher.
   * @returns after the document is durable.
   */
  async putAbsence(absence: AbsenceTimer): Promise<void> {
    await this.change((document) => {
      const rest = document.timers.absence.filter(entry => entry.id !== absence.id)
      return { ...document, timers: { ...document.timers, absence: [...rest, absence] } }
    })
  }

  /**
   * Remove one absence watcher.
   * @param id - watcher identity.
   * @returns after the document is durable.
   */
  async removeAbsence(id: string): Promise<void> {
    await this.change(document => ({
      ...document,
      timers: { ...document.timers, absence: document.timers.absence.filter(entry => entry.id !== id) },
    }))
  }

  /** Latest publication time of every observed kind. */
  lastSeenByKind(): Readonly<Record<string, number>> {
    return this.document.timers.lastSeenByKind
  }

  /**
   * Record publications of one or more kinds and re-arm every affected watcher.
   * @param kinds - published kinds.
   * @param at - publication time.
   * @returns after the document is durable.
   */
  async noteKindsSeen(kinds: readonly string[], at: number): Promise<void> {
    if (kinds.length === 0) return
    await this.change((document) => {
      const lastSeenByKind = { ...document.timers.lastSeenByKind }
      for (const kind of kinds) {
        const previous = lastSeenByKind[kind] ?? 0
        if (at > previous) lastSeenByKind[kind] = at
      }
      const presence = document.timers.absence.map((watcher) => {
        const watched = watcher.kinds.includes('*') || watcher.kinds.some(kind => kinds.includes(kind))
        if (!watched) return watcher
        return {
          ...watcher,
          lastSeenAt: Math.max(watcher.lastSeenAt, at),
          fired: false,
          updatedAt: at,
        }
      })
      return {
        ...document,
        timers: { ...document.timers, lastSeenByKind, absence: presence },
      }
    })
  }

  /** Every custom-event rule. */
  rules(): readonly EventRule[] {
    return this.document.rules.definitions
  }

  /** One rule by identity. */
  rule(id: string): EventRule | undefined {
    return this.document.rules.definitions.find(rule => rule.id === id)
  }

  /**
   * Insert or replace one rule.
   * @param rule - complete rule.
   * @returns after the document is durable.
   */
  async putRule(rule: EventRule): Promise<void> {
    await this.change((document) => {
      const rest = document.rules.definitions.filter(entry => entry.id !== rule.id)
      return { ...document, rules: { definitions: [...rest, rule] } }
    })
  }

  /**
   * Patch a stored rule and return the result.
   * @param id - rule identity.
   * @param patch - fields to replace.
   * @param updatedAt - change time.
   * @param unset - optional fields to remove entirely.
   * @returns the updated rule.
   * @throws DaybreakSentinelError `RULE_UNKNOWN` when no rule has the id.
   */
  async patchRule(
    id: string,
    patch: Partial<EventRule>,
    updatedAt: number,
    unset: readonly (keyof Pick<EventRule, 'nextDueAt' | 'lastError' | 'expiresAt' | 'script'>)[] = [],
  ): Promise<EventRule> {
    const current = this.rule(id)
    if (current === undefined) {
      throw new DaybreakSentinelError('RULE_UNKNOWN', `rule ${JSON.stringify(id)} does not exist`, { ruleId: id })
    }
    let next: EventRule = { ...current, ...patch, updatedAt }
    if (unset.includes('nextDueAt')) {
      const { nextDueAt: _nextDueAt, ...rest } = next
      next = rest
    }
    if (unset.includes('lastError')) {
      const { lastError: _lastError, ...rest } = next
      next = rest
    }
    if (unset.includes('expiresAt')) {
      const { expiresAt: _expiresAt, ...rest } = next
      next = rest
    }
    if (unset.includes('script')) {
      const { script: _script, ...rest } = next
      next = rest
    }
    await this.putRule(next)
    return next
  }

  /**
   * Remove one rule.
   * @param id - rule identity.
   * @returns after the document is durable.
   */
  async removeRule(id: string): Promise<void> {
    await this.change(document => ({
      ...document,
      rules: { definitions: document.rules.definitions.filter(rule => rule.id !== id) },
    }))
  }

  /**
   * Apply one read-modify-write mutation under the store's serialization.
   * @param mutate - receives the current document and returns the next one.
   * @returns after the document is durable.
   */
  async update(mutate: (document: GateDocument) => GateDocument): Promise<void> {
    await this.change(mutate)
  }

  /**
   * Serialize one read-modify-write mutation.
   * @param mutate - receives the current document and returns the next one.
   * @returns after the rename settles.
   */
  private async change(mutate: (document: GateDocument) => GateDocument): Promise<void> {
    const write = this.writing.then(async () => {
      const next = mutate(this.document)
      if (next === this.document) return
      const document: GateDocument = { ...next, updatedAt: new Date().toISOString() }
      const temporary = `${this.file}.${String(process.pid)}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
        await rename(temporary, this.file)
      } catch (error: unknown) {
        throw new DaybreakSentinelError('STATE_WRITE_FAILED', `daybreak-sentinel cannot write ${this.file}: ${describeError(error)}`, {
          path: this.file, reason: 'write',
        })
      }
      this.document = document
      for (const listener of this.changeListeners) {
        try {
          listener()
        } catch {
          // A board observer must never turn a committed write into a failure.
        }
      }
    })
    this.writing = write.then(() => undefined, () => undefined)
    await write
  }
}
