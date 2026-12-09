/**
 * Read-only projection of one ownerless session group into the board wire
 * model. Pure over the evidence the Host supplies: Session events, the gate
 * store definitions and subscriptions, and a small catalog of known sessions.
 *
 * @module @elysium/daybreak-sentinel/group-board
 */

import type {
  EventLogEntry, AbsenceTimer, EventRule, ResolvedContextKind, RuleSubscriptionRecord, SessionGroup, SessionInfo,
  SessionMessageEnvelope, TimerInstance,
} from './types.ts'
import type {
  GroupBoardCandidates, GroupBoardColumn, GroupBoardColumnPage, GroupBoardDetailRef, GroupBoardEntry,
  GroupBoardEntryDetail, GroupBoardEntryKind, GroupBoardFlow, GroupBoardJson, GroupBoardPeer,
  GroupBoardSchedule, GroupBoardTrigger, GroupBoardTriggerSubscription,
} from './group-board-types.ts'
import {
  ABSENCE_EVENT_KIND, LEGACY_SESSION_ENVELOPE_SECTION, LEGACY_TURN_ENVELOPE_SECTION,
  RULE_KIND_PREFIX, SESSION_ENVELOPE_SECTION, TIMER_EVENT_KIND, TURN_ENVELOPE_SECTION,
} from './constants.ts'
import { LEGACY_RELAY_SECTION, LEGACY_RELAY_SOURCE, RELAY_SECTION, RELAY_SOURCE } from './context-bus.ts'
import { ruleKind } from './rules.ts'
import { DaybreakSentinelError } from './errors.ts'
import type { TimerSchedule } from './types.ts'

/** Newest visible entries retained in one column snapshot. */
export const BOARD_ENTRY_LIMIT = 100

/** Session events read for one column snapshot. */
export const BOARD_EVENT_WINDOW = 240

/** Session events read for one older page or detail rebuild. */
export const BOARD_PAGE_EVENT_WINDOW = 1_000

/** Longest one-line preview kept in an entry. */
const PREVIEW_LIMIT = 160

/** DSH-owned runtime sources that inject context, not external traffic. */
const INTERNAL_CONTEXT_SOURCES: ReadonlySet<string> = new Set([
  'agent-instructions',
  'elysia-prompt-change',
  'system-prompt',
  'time-context',
  'tmux-context',
  'workspace',
])

/** Tool calls that become visible definition rows. */
const CREATE_TOOL_NAMES: Readonly<Record<string, 'timer' | 'absence' | 'rule'>> = {
  timer_create: 'timer',
  absence_create: 'absence',
  event_rule_create: 'rule',
}

/** One durable Session event reduced to the needs of the projection. */
export interface BoardEventRecord {
  readonly seq: number
  readonly time: number
  readonly type: string
  readonly data: unknown
}

/** Catalog row used by the add-member dialog and by creation-flow matching. */
export interface BoardCatalogSession {
  readonly sessionId: string
  readonly title?: string
  readonly cwd?: string
  readonly running: boolean
  readonly blank: boolean
  readonly updatedAt: number
  readonly createdBySessionId?: string
}

/** Host seams the board projection reads. */
export interface GroupBoardDeps {
  readonly groups: () => readonly SessionGroup[]
  readonly group: (id: string) => SessionGroup | undefined
  readonly readEvents: (sessionId: string, maxMessages: number, signal: AbortSignal, throughSeq?: number) => Promise<{
    readonly records: readonly BoardEventRecord[]
    readonly hasMore: boolean
  }>
  readonly sessionCreatedBy: (sessionId: string) => string | undefined
  readonly titleOf: (sessionId: string) => Promise<string | undefined>
  readonly runningOf: (sessionId: string) => boolean
  readonly timers: () => readonly TimerInstance[]
  readonly absences: () => readonly AbsenceTimer[]
  readonly rules: () => readonly EventRule[]
  readonly contextKinds: () => readonly ResolvedContextKind[]
  readonly isSubscribed: (sessionId: string, kind: string) => boolean
  readonly queueBacklog: (sessionId: string) => number
  readonly ruleSubscriptions: (sessionId: string) => readonly RuleSubscriptionRecord[]
  readonly turnSubscriptions: (sessionId: string) => readonly {
    readonly id: string
    readonly name?: string
    readonly enabled: boolean
    readonly delivery?: 'direct' | 'queue'
    readonly wake: boolean
    readonly sources: readonly { readonly sessionId: string }[]
  }[]
  readonly eventLog: (sessionId: string) => readonly EventLogEntry[]
  readonly catalog: () => Promise<readonly BoardCatalogSession[]>
}

/** One envelope merged into a single queue input. */
interface InboundLink {
  readonly envelope: SessionMessageEnvelope
  readonly turn?: number
}

/** One mutable row while the projection is assembled. */
interface EntryBox {
  readonly id: string
  readonly sessionId: string
  readonly at: number
  readonly kind: GroupBoardEntryKind
  readonly preview: string
  readonly detailRef: GroupBoardDetailRef
  source?: GroupBoardPeer
  targets?: readonly GroupBoardPeer[]
  status?: 'ok' | 'pending' | 'failed'
  readonly seq?: number
  readonly text?: string
  readonly raw?: GroupBoardJson
  readonly envelope?: SessionMessageEnvelope
  readonly links?: readonly InboundLink[]
  readonly tool?: string
  readonly contextKind?: string
  readonly turn?: number
  resultText?: string
  resultError?: boolean
  resultRaw?: GroupBoardJson
}

/** One column while the projection is assembled. */
interface ColumnBox {
  readonly sessionId: string
  readonly groupId: string
  entries: EntryBox[]
  readonly inputs: EntryBox[]
  readonly turnEnds: { readonly entry: EntryBox; readonly turn: number }[]
  readonly sends: EntryBox[]
  readonly creates: { readonly entry: EntryBox; readonly tool: 'session_create' | 'timer_create' | 'absence_create' | 'event_rule_create'; readonly at: number }[]
  latestActivityAt: number
  hasMore: boolean
}

/** Projection result before the service adds revision and server clock. */
export interface GroupBoardBuild {
  readonly groups: readonly { readonly id: string; readonly name: string }[]
  readonly group?: SessionGroup
  readonly columns: readonly GroupBoardColumn[]
  readonly flows: readonly GroupBoardFlow[]
}

/** Read-only board projection over one Host. */
export class GroupBoard {
  /** @param deps - Session, definition, subscription, and catalog seams. */
  constructor(private readonly deps: GroupBoardDeps) {}

  /**
   * Build one board snapshot.
   * @param groupId - selected group; omitted selects the first group by creation order.
   * @param signal - caller cancellation.
   * @returns groups, columns, and entry-to-entry flows.
   */
  async snapshot(groupId: string | undefined, signal: AbortSignal): Promise<GroupBoardBuild> {
    const groups = this.deps.groups()
    const options = groups.map(group => ({ id: group.id, name: group.name }))
    const group = groupId === undefined ? groups[0] : this.requireGroup(groupId)
    if (group === undefined) return { groups: options, columns: [], flows: [] }
    await this.loadTitles(group)
    const boxes = await this.buildColumns(group, BOARD_EVENT_WINDOW, signal)
    const definitionFlows = this.addDefinitions(boxes, group)
    const flows = [...definitionFlows, ...this.addInteractionFlows(boxes)]
    const columns = boxes.map(box => this.toColumn(box)).sort((left, right) =>
      (right.latestActivityAt - left.latestActivityAt) || left.sessionId.localeCompare(right.sessionId))
    return { groups: options, group, columns, flows: dedupeFlows(flows) }
  }

  /** Candidate sessions outside one group, with their current group metadata. */
  async candidates(groupId: string): Promise<GroupBoardCandidates> {
    const group = this.requireGroup(groupId)
    const members = new Set(group.memberSessionIds)
    const sessions = await this.deps.catalog()
    const listed = sessions.filter(session => !members.has(session.sessionId))
    const rows = await Promise.all(listed.map(async (session) => {
      const title = session.title ?? await this.deps.titleOf(session.sessionId)
      return this.toSessionInfo(title === undefined ? session : { ...session, title })
    }))
    return { groupId, sessions: rows }
  }

  /**
   * Re-read one entry full detail.
   * @param groupId - group being read.
   * @param sessionId - member column that owns the entry.
   * @param entryId - entry identity.
   * @param signal - caller cancellation.
   */
  async entryDetail(groupId: string, sessionId: string, entryId: string, signal: AbortSignal): Promise<GroupBoardEntryDetail> {
    const group = this.requireGroup(groupId)
    if (!group.memberSessionIds.includes(sessionId)) {
      throw new DaybreakSentinelError('GROUP_INVALID', 'session ' + JSON.stringify(sessionId) + ' is not a member of the group', { groupId, sessionId })
    }
    // A transcript row can be resolved by its exact seq without walking a
    // bounded window, so an old entry stays readable after the log grows.
    const prefix = 'evt:' + sessionId + ':'
    if (entryId.startsWith(prefix)) {
      const seq = Number.parseInt(entryId.slice(prefix.length), 10)
      if (Number.isSafeInteger(seq) && seq >= 0) {
        // Include the immediately following tool result so the drawer can show
        // it, while still cutting at a known log position instead of scanning
        // an arbitrary window of the latest events.
        const latest = await this.deps.readEvents(sessionId, 1, signal)
        const maxSeq = latest.records.at(-1)?.seq
        const cut = maxSeq === undefined ? seq : Math.min(seq + 64, maxSeq)
        const page = await this.deps.readEvents(sessionId, BOARD_PAGE_EVENT_WINDOW, signal, cut)
        const found = this.projectEvents(sessionId, page.records).find(entry => entry.id === entryId)
        if (found !== undefined) return toDetail(found)
      }
    }
    const boxes = await this.buildColumns(group, BOARD_PAGE_EVENT_WINDOW, signal)
    this.addDefinitions(boxes, group)
    const box = boxes.find(candidate => candidate.sessionId === sessionId)
    const found = box?.entries.find(entry => entry.id === entryId)
    if (found !== undefined) return toDetail(found)
    throw new DaybreakSentinelError('CONTEXT_UNKNOWN', 'board entry ' + JSON.stringify(entryId) + ' does not exist', { groupId, sessionId, entryId })
  }

  /**
   * Read one older page of a single column.
   * @param groupId - group being read.
   * @param sessionId - member column.
   * @param before - exclusive older cursor (the seq of the oldest loaded entry).
   * @param signal - caller cancellation.
   */
  async columnPage(groupId: string, sessionId: string, before: string | undefined, signal: AbortSignal): Promise<GroupBoardColumnPage> {
    const group = this.requireGroup(groupId)
    if (!group.memberSessionIds.includes(sessionId)) {
      throw new DaybreakSentinelError('GROUP_INVALID', 'session ' + JSON.stringify(sessionId) + ' is not a member of the group', { groupId, sessionId })
    }
    const cursor = before === undefined ? undefined : Number.parseInt(before, 10)
    if (before !== undefined && (!Number.isSafeInteger(cursor) || (cursor as number) < 0)) {
      throw new DaybreakSentinelError('QUERY_INVALID', 'board cursor ' + JSON.stringify(before) + ' is not a valid seq', { before })
    }
    const page = await this.deps.readEvents(sessionId, BOARD_PAGE_EVENT_WINDOW, signal)
    const entries = this.projectEvents(sessionId, page.records)
      .filter(entry => entry.seq !== undefined)
      .sort(compareEntryDesc)
      .filter(entry => cursor === undefined || (entry.seq as number) < (cursor as number))
    const visible = entries.slice(0, BOARD_ENTRY_LIMIT)
    const next = visible.at(-1)?.seq
    return {
      sessionId,
      entries: visible.map(toEntry),
      hasMore: entries.length > visible.length || (page.hasMore && visible.length < BOARD_ENTRY_LIMIT),
      ...(next === undefined ? {} : { next: String(next) }),
    }
  }

  /** Build every member column without definitions or flows. */
  private async buildColumns(group: SessionGroup, window: number, signal: AbortSignal): Promise<ColumnBox[]> {
    const boxes: ColumnBox[] = []
    for (const sessionId of group.memberSessionIds) {
      const page = await this.deps.readEvents(sessionId, window, signal)
      const entries = this.projectEvents(sessionId, page.records)
      const box: ColumnBox = {
        sessionId,
        groupId: group.id,
        entries,
        inputs: entries.filter(entry => entry.kind === 'human-input' || entry.kind === 'external-input'
          || entry.kind === 'cross-session-input' || entry.kind === 'turn-input'),
        turnEnds: entries
          .filter(entry => entry.kind === 'turn-end')
          .map(entry => ({ entry, turn: turnOf(entry) })),
        sends: entries.filter(entry => entry.kind === 'session-send'),
        creates: entries
          .filter((entry): entry is EntryBox & { readonly tool: 'session_create' | 'timer_create' | 'absence_create' | 'event_rule_create' } =>
            entry.kind === 'session-create' || entry.kind === 'definition-create')
          .map(entry => ({
            entry,
            tool: entry.kind === 'session-create' ? 'session_create' as const : toolOfEntry(entry),
            at: entry.at,
          })),
        latestActivityAt: entries.reduce((latest, entry) => Math.max(latest, entry.at), 0),
        hasMore: page.hasMore,
      }
      boxes.push(box)
    }
    return boxes
  }

  /** Project visible entries from one Session ordered events. */
  private projectEvents(sessionId: string, records: readonly BoardEventRecord[]): EntryBox[] {
    const ordered = [...records].sort((left, right) => left.seq - right.seq)
    const resultByCall = new Map<string, { readonly status: 'ok' | 'failed'; readonly text: string; readonly raw: GroupBoardJson }>()
    for (const record of ordered) {
      if (record.type !== 'tool/result') continue
      const callId = callIdOf(record.data)
      if (callId === undefined) continue
      resultByCall.set(callId, {
        status: isToolError(record.data) ? 'failed' : 'ok',
        text: messageText(record.data),
        raw: jsonValue(record.data),
      })
    }
    const entries: EntryBox[] = []
    for (const record of ordered) {
      const id = 'evt:' + sessionId + ':' + String(record.seq)
      const at = record.time
      if (record.type === 'user/message') {
        const text = messageText(record.data)
        if (text === '') continue
        const classified = classifyUserMessage(record.data)
        entries.push({
          id, sessionId, at, kind: this.entryKind(classified.kind, classified.contextKind), preview: previewOf(text),
          detailRef: { kind: 'session-event', sessionId, seq: record.seq },
          ...(classified.source === undefined ? {} : { source: classified.source }),
          ...(classified.envelope === undefined ? {} : { envelope: classified.envelope }),
          ...(classified.links === undefined ? {} : { links: classified.links }),
          ...(classified.contextKind === undefined ? {} : { contextKind: classified.contextKind }),
          ...(classified.turn === undefined ? {} : { turn: classified.turn }),
          seq: record.seq, text, raw: jsonValue(record.data),
        })
        continue
      }
      if (record.type === 'assistant/message') {
        const text = messageText(record.data)
        if (text === '') continue
        entries.push({
          id, sessionId, at, kind: 'assistant-output', preview: previewOf(text),
          detailRef: { kind: 'session-event', sessionId, seq: record.seq },
          seq: record.seq, text, raw: jsonValue(record.data),
        })
        continue
      }
      if (record.type === 'tool/call') {
        const projected = this.projectToolCall(sessionId, record, resultByCall)
        if (projected !== undefined) entries.push(projected)
        continue
      }
      if (record.type === 'turn/end') {
        const data = isRecord(record.data) ? record.data : {}
        const turn = typeof data['turn'] === 'number' ? data['turn'] : 0
        const reason = isRecord(data['reason']) && typeof data['reason']['kind'] === 'string' ? data['reason']['kind'] : 'other'
        entries.push({
          id, sessionId, at, kind: 'turn-end', preview: '第 ' + String(turn) + ' 轮结束 · ' + reason,
          detailRef: { kind: 'session-event', sessionId, seq: record.seq },
          seq: record.seq, raw: jsonValue(record.data),
        })
      }
    }
    return entries
  }

  /** Resolve a relay context kind to the board's time/trigger/system family. */
  private entryKind(kind: GroupBoardEntryKind, contextKind?: string): GroupBoardEntryKind {
    if (kind !== 'trigger-event' || contextKind === undefined) return kind
    if (contextKind === TIMER_EVENT_KIND || contextKind === ABSENCE_EVENT_KIND) return 'time-event'
    if (contextKind.startsWith(RULE_KIND_PREFIX)) {
      const rule = this.deps.rules().find(item => ruleKind(item.id) === contextKind)
      if (rule?.trigger.kind === 'time') return 'time-event'
    }
    return 'trigger-event'
  }

  /** Project one visible tool call, or nothing for a generic tool. */
  private projectToolCall(
    sessionId: string,
    record: BoardEventRecord,
    resultByCall: ReadonlyMap<string, { readonly status: 'ok' | 'failed'; readonly text: string; readonly raw: GroupBoardJson }>,
  ): EntryBox | undefined {
    if (!isRecord(record.data)) return undefined
    const name = record.data['name']
    const callId = record.data['callId']
    if (typeof name !== 'string') return undefined
    const id = 'evt:' + sessionId + ':' + String(record.seq)
    const result = typeof callId === 'string' ? resultByCall.get(callId) : undefined
    const status = result?.status ?? 'pending'
    const resultFields = result === undefined ? {} : {
      ...(result.text === '' ? {} : { resultText: result.text }),
      ...(result.status === 'failed' ? { resultError: true } : {}),
      resultRaw: result.raw,
    }
    const args = parseJsonObject(record.data['arguments'])
    const detailRef: GroupBoardDetailRef = { kind: 'session-event', sessionId, seq: record.seq }
    if (name === 'session_send') {
      const text = typeof args?.['text'] === 'string' ? args['text'] : ''
      const rawTargets = Array.isArray(args?.['targets']) ? args['targets'].filter((value): value is string => typeof value === 'string') : []
      const targets = rawTargets.filter(target => target !== '@group').map(target => ({ sessionId: target }))
      return {
        id, sessionId, at: record.time, kind: 'session-send',
        preview: text === '' ? '发送会话消息' : previewOf('发送：' + text),
        detailRef, status, ...resultFields,
        ...(targets.length === 0 ? {} : { targets }),
        ...(text === '' ? {} : { text }),
        seq: record.seq, raw: jsonValue(record.data),
      }
    }
    if (name === 'session_create') {
      const title = typeof args?.['title'] === 'string' && args['title'].trim() !== '' ? args['title'] : undefined
      const initial = typeof args?.['initialMessage'] === 'string' ? args['initialMessage'] : ''
      return {
        id, sessionId, at: record.time, kind: 'session-create',
        preview: title === undefined ? previewOf('创建会话：' + initial) : '创建会话「' + title + '」',
        detailRef, status, ...resultFields,
        seq: record.seq, ...(initial === '' ? {} : { text: initial }), raw: jsonValue(record.data),
      }
    }
    const definitionKind = CREATE_TOOL_NAMES[name]
    if (definitionKind !== undefined) {
      const label = definitionKind === 'timer' ? '定时器' : definitionKind === 'absence' ? '安静提醒' : '事件规则'
      const defName = typeof args?.['name'] === 'string' ? args['name'] : ''
      const target = typeof args?.['targetSession'] === 'string' && args['targetSession'] !== '' ? args['targetSession'] : undefined
      return {
        id, sessionId, at: record.time, kind: 'definition-create',
        preview: defName === '' ? '创建' + label : '创建' + label + '「' + defName + '」',
        detailRef, status, tool: name, ...resultFields,
        ...(target === undefined ? {} : { targets: [{ sessionId: target }] }),
        seq: record.seq, raw: jsonValue(record.data),
      }
    }
    return undefined
  }

  /** Add definition-create and event-created rows plus their flows. */
  private addDefinitions(boxes: ColumnBox[], group: SessionGroup): GroupBoardFlow[] {
    const byId = new Map(boxes.map(box => [box.sessionId, box]))
    const members = new Set(group.memberSessionIds)
    const flows: GroupBoardFlow[] = []
    const pairedSources = new Set<string>()
    const rows: { kind: 'timer' | 'absence' | 'rule'; id: string; name: string; owner: string; createdBy?: string; createdAt: number }[] = []
    for (const timer of this.deps.timers()) {
      rows.push({ kind: 'timer', id: timer.id, name: timer.name, owner: timer.ownerSessionId, ...(timer.createdBySessionId === undefined ? {} : { createdBy: timer.createdBySessionId }), createdAt: timer.createdAt })
    }
    for (const absence of this.deps.absences()) {
      rows.push({ kind: 'absence', id: absence.id, name: absence.name ?? '安静提醒', owner: absence.ownerSessionId, ...(absence.createdBySessionId === undefined ? {} : { createdBy: absence.createdBySessionId }), createdAt: absence.createdAt })
    }
    for (const rule of this.deps.rules()) {
      rows.push({ kind: 'rule', id: rule.id, name: rule.name, owner: rule.ownerSessionId, ...(rule.createdBySessionId === undefined ? {} : { createdBy: rule.createdBySessionId }), createdAt: rule.createdAt })
    }
    for (const row of rows) {
      if (!members.has(row.owner)) continue
      const ownerBox = byId.get(row.owner)
      if (ownerBox === undefined) continue
      const cross = row.createdBy !== undefined && row.createdBy !== row.owner && members.has(row.createdBy)
      const creatorBox = cross ? byId.get(row.createdBy as string) : undefined
      const tool = row.kind === 'timer' ? 'timer_create' : row.kind === 'absence' ? 'absence_create' : 'event_rule_create'
      if (cross && creatorBox !== undefined) {
        const existing = findCreateEntry(creatorBox, tool, row.createdAt)
        const sourceEntry: EntryBox = existing ?? {
          id: 'definition:' + row.id + ':create',
          sessionId: creatorBox.sessionId,
          at: row.createdAt,
          kind: 'definition-create' as const,
          preview: definitionPreview(row.kind, row.name),
          detailRef: definitionRef(row.kind, row.id, row.owner),
          status: 'ok' as const,
          targets: [{ sessionId: row.owner }],
          text: row.name,
        }
        if (existing === undefined) {
          creatorBox.entries.push(sourceEntry)
          creatorBox.latestActivityAt = Math.max(creatorBox.latestActivityAt, sourceEntry.at)
        }
        setTargets(sourceEntry, [{ sessionId: row.owner }])
        pairedSources.add(sourceEntry.id)
        const targetEntry: EntryBox = {
          id: 'definition:' + row.id + ':event',
          sessionId: row.owner,
          at: row.createdAt,
          kind: 'event-created',
          preview: definitionPreview(row.kind, row.name),
          detailRef: definitionRef(row.kind, row.id, row.owner),
          source: { sessionId: creatorBox.sessionId },
          status: 'ok',
        }
        ownerBox.entries.push(targetEntry)
        ownerBox.latestActivityAt = Math.max(ownerBox.latestActivityAt, targetEntry.at)
        flows.push({
          id: 'flow:event-create:' + sourceEntry.id + ':' + targetEntry.id,
          kind: 'event-create',
          fromSessionId: creatorBox.sessionId,
          toSessionId: row.owner,
          fromEntryId: sourceEntry.id,
          toEntryId: targetEntry.id,
          at: row.createdAt,
          ok: sourceEntry.status !== 'failed',
        })
        continue
      }
      // A same-session definition is already covered by its creation tool call
      // when that call is in the transcript; add a row only for a definition
      // that has no visible creation call (for example, one restored from disk).
      if (findCreateEntry(ownerBox, tool, row.createdAt) === undefined) {
        const synthetic: EntryBox = {
          id: 'definition:' + row.id + ':create',
          sessionId: row.owner,
          at: row.createdAt,
          kind: 'definition-create',
          preview: definitionPreview(row.kind, row.name),
          detailRef: definitionRef(row.kind, row.id, row.owner),
          status: 'ok',
          text: row.name,
        }
        ownerBox.entries.push(synthetic)
        ownerBox.latestActivityAt = Math.max(ownerBox.latestActivityAt, synthetic.at)
      }
    }
    // A definition that already fired and auto-deleted is gone from the live
    // store, but its creation call remains in the source transcript. Keep the
    // historical target row and edge instead of dropping the whole arrow.
    for (const box of boxes) {
      for (const create of box.creates) {
        if (create.entry.status !== 'ok' || pairedSources.has(create.entry.id)) continue
        for (const target of create.entry.targets ?? []) {
          if (target.sessionId === box.sessionId || !members.has(target.sessionId)) continue
          const ownerBox = byId.get(target.sessionId)
          if (ownerBox === undefined) continue
          const targetId = 'definition-tool:' + create.entry.id + ':event'
          if (ownerBox.entries.some(entry => entry.id === targetId)) continue
          const sourceTitle = this.titleCache.get(box.sessionId)
          const targetEntry: EntryBox = {
            id: targetId,
            sessionId: target.sessionId,
            at: create.entry.at,
            kind: 'event-created',
            preview: create.entry.preview,
            detailRef: create.entry.detailRef,
            source: { sessionId: box.sessionId, ...(sourceTitle === undefined ? {} : { title: sourceTitle }) },
            status: 'ok',
            ...(create.entry.raw === undefined ? {} : { raw: create.entry.raw }),
          }
          ownerBox.entries.push(targetEntry)
          ownerBox.latestActivityAt = Math.max(ownerBox.latestActivityAt, targetEntry.at)
          flows.push({
            id: 'flow:event-create:' + create.entry.id + ':' + targetEntry.id,
            kind: 'event-create',
            fromSessionId: box.sessionId,
            toSessionId: target.sessionId,
            fromEntryId: create.entry.id,
            toEntryId: targetEntry.id,
            at: create.entry.at,
            ok: true,
          })
        }
      }
    }
    return flows
  }

  /** Add session-send, turn, and session-create edges between visible entries. */
  private addInteractionFlows(boxes: ColumnBox[]): GroupBoardFlow[] {
    const byId = new Map(boxes.map(box => [box.sessionId, box]))
    const flows: GroupBoardFlow[] = []
    const claimed = new Set<string>()
    // Session-create edges run first so their initial-message input is not
    // mistaken for an ordinary session-send target.
    for (const box of boxes) {
      for (const create of box.creates) {
        if (create.tool !== 'session_create') continue
        const candidates = boxes.filter(candidate => candidate.sessionId !== box.sessionId
          && this.createdBy(candidate.sessionId) === box.sessionId)
        const target = candidates
          .map(candidate => ({ candidate, first: firstInput(candidate) }))
          .filter((entry): entry is { candidate: ColumnBox; first: EntryBox } => entry.first !== undefined
            && entry.first.at >= create.at)
          .sort((left, right) => left.first.at - right.first.at)[0]
        if (target === undefined) continue
        claimed.add(target.first.id)
        setTargets(create.entry, [...(create.entry.targets ?? []), { sessionId: target.candidate.sessionId }])
        flows.push({
          id: 'flow:session-create:' + create.entry.id + ':' + target.first.id,
          kind: 'session-create',
          fromSessionId: box.sessionId,
          toSessionId: target.candidate.sessionId,
          fromEntryId: create.entry.id,
          toEntryId: target.first.id,
          at: create.at,
          ok: create.entry.status !== 'failed',
        })
      }
    }
    for (const box of boxes) {
      for (const input of box.inputs) {
        if (claimed.has(input.id)) continue
        // A merged queue can carry several envelopes. Every source gets its own
        // edge to the same visible input row.
        for (const link of inputLinks(input)) {
          const envelope = link.envelope
          if (envelope.kind === 'turn') {
            const sender = byId.get(envelope.senderSessionId)
            const end = sender === undefined ? undefined : latestTurnEnd(sender, input.at, link.turn)
            if (end !== undefined) {
              flows.push({
                id: 'flow:turn:' + end.entry.id + ':' + input.id + ':' + envelope.messageId,
                kind: 'turn',
                fromSessionId: envelope.senderSessionId,
                toSessionId: box.sessionId,
                fromEntryId: end.entry.id,
                toEntryId: input.id,
                at: input.at,
                ok: true,
              })
            }
            continue
          }
          const sender = byId.get(envelope.senderSessionId)
          const send = sender === undefined ? undefined : latestSend(sender, input.at)
          if (send === undefined) continue
          setTargets(send, [...(send.targets ?? []), { sessionId: box.sessionId }])
          flows.push({
            id: 'flow:session-send:' + send.id + ':' + input.id + ':' + envelope.messageId,
            kind: 'session-send',
            fromSessionId: envelope.senderSessionId,
            toSessionId: box.sessionId,
            fromEntryId: send.id,
            toEntryId: input.id,
            at: input.at,
            ok: send.status !== 'failed',
          })
        }
      }
    }
    return flows
  }

  /** Session that created one member, when the store knows it. */
  private createdBy(sessionId: string): string | undefined {
    return this.deps.sessionCreatedBy(sessionId)
  }

  /** Convert one assembled column to the wire shape. */
  private toColumn(box: ColumnBox): GroupBoardColumn {
    const sorted = box.entries.sort(compareEntryDesc)
    const visible = sorted.slice(0, BOARD_ENTRY_LIMIT)
    const bottom = this.bottom(box.sessionId, sorted)
    return {
      sessionId: box.sessionId,
      title: this.titleCache.get(box.sessionId) ?? box.sessionId,
      running: this.deps.runningOf(box.sessionId),
      latestActivityAt: box.latestActivityAt,
      entries: visible.map(toEntry),
      hasMore: sorted.length > visible.length || box.hasMore,
      context: bottom.context,
      ...(bottom.nextTimeEvent === undefined ? {} : { nextTimeEvent: bottom.nextTimeEvent }),
      ...(bottom.lastTriggerEvent === undefined ? {} : { lastTriggerEvent: bottom.lastTriggerEvent }),
      triggerEvents: bottom.triggerEvents,
      timeEvents: bottom.timeEvents,
    }
  }

  /** Cached titles are filled by the async snapshot pass before conversion. */
  private readonly titleCache = new Map<string, string | undefined>()

  /** Fill the asynchronous title cache for one group. */
  private async loadTitles(group: SessionGroup): Promise<void> {
    for (const sessionId of group.memberSessionIds) {
      this.titleCache.set(sessionId, await this.deps.titleOf(sessionId))
    }
  }

  /** Build the bottom definitions, trigger summary, and context backlog. */
  private bottom(sessionId: string, entries: readonly EntryBox[]): {
    readonly context: { readonly subscribed: number; readonly backlog: number }
    readonly nextTimeEvent?: GroupBoardSchedule
    readonly lastTriggerEvent?: GroupBoardTrigger
    readonly triggerEvents: readonly GroupBoardTriggerSubscription[]
    readonly timeEvents: readonly GroupBoardSchedule[]
  } {
    const now = Date.now()
    const schedules: GroupBoardSchedule[] = []
    for (const timer of this.deps.timers()) {
      if (timer.ownerSessionId !== sessionId || !timer.enabled) continue
      if (timer.nextDueAt === null) continue
      if (timer.expiresAt !== undefined && timer.expiresAt <= now) continue
      schedules.push({
        id: timer.id, kind: 'timer', name: timer.name, dueAt: timer.nextDueAt,
        scheduleText: scheduleText(timer.schedule), contentPreview: previewOf(timer.content), enabled: true,
      })
    }
    for (const rule of this.deps.rules()) {
      if (rule.ownerSessionId !== sessionId || !rule.enabled) continue
      if (rule.trigger.kind !== 'time' || rule.nextDueAt === undefined) continue
      schedules.push({
        id: rule.id, kind: 'rule', name: rule.name, dueAt: rule.nextDueAt,
        scheduleText: scheduleText(rule.trigger.schedule), contentPreview: previewOf(rule.contentTemplate), enabled: true,
      })
    }
    for (const absence of this.deps.absences()) {
      if (absence.ownerSessionId !== sessionId || !absence.enabled || absence.fired) continue
      schedules.push({
        id: absence.id, kind: 'absence', name: absence.name ?? '安静提醒',
        dueAt: absence.lastSeenAt + absence.quietMs,
        scheduleText: '安静 ' + String(Math.round(absence.quietMs / 1000)) + ' 秒', enabled: true,
      })
    }
    const timeEvents = schedules.sort((left, right) => (left.dueAt ?? Number.MAX_SAFE_INTEGER) - (right.dueAt ?? Number.MAX_SAFE_INTEGER))
    const triggerEvents: GroupBoardTriggerSubscription[] = []
    const knownKinds = this.deps.contextKinds()
    for (const kind of knownKinds) {
      if (!this.deps.isSubscribed(sessionId, kind.kind)) continue
      triggerEvents.push({
        id: 'context:' + kind.kind, kind: 'context', name: kind.nameZh, description: kind.description, enabled: true,
      })
    }
    for (const subscription of this.deps.ruleSubscriptions(sessionId)) {
      if (!subscription.enabled) continue
      triggerEvents.push({
        id: subscription.id, kind: 'rule', name: subscription.name,
        description: '订阅规则 ' + subscription.ruleId, delivery: subscription.delivery, wake: subscription.wake, enabled: true,
      })
    }
    for (const subscription of this.deps.turnSubscriptions(sessionId)) {
      if (!subscription.enabled) continue
      triggerEvents.push({
        id: subscription.id, kind: 'turn', name: subscription.name ?? 'Turn 订阅',
        description: '订阅 ' + String(subscription.sources.length) + ' 个来源会话',
        ...(subscription.delivery === undefined ? {} : { delivery: subscription.delivery }),
        wake: subscription.wake, enabled: true,
        sources: subscription.sources.map(source => ({ sessionId: source.sessionId })),
      })
    }
    // The header counts every enabled trigger subscription (context, rule,
    // turn), not only context-kind subscriptions; otherwise a column with a
    // Turn subscription would misleadingly read "0 subscriptions".
    const subscribed = triggerEvents.length
    const lastTriggerEvent = this.lastTrigger(sessionId, entries, knownKinds)
    return {
      context: { subscribed, backlog: this.deps.queueBacklog(sessionId) },
      ...(timeEvents[0]?.dueAt === undefined ? {} : { nextTimeEvent: timeEvents[0] }),
      ...(lastTriggerEvent === undefined ? {} : { lastTriggerEvent }),
      triggerEvents,
      timeEvents,
    }
  }

  /** Latest consumed inbound trigger, falling back to a transcript input. */
  private lastTrigger(
    sessionId: string,
    entries: readonly EntryBox[],
    kinds: readonly ResolvedContextKind[],
  ): GroupBoardTrigger | undefined {
    const log = [...this.deps.eventLog(sessionId)]
      .filter(row => row.outcome === 'consumed' && row.kind !== TIMER_EVENT_KIND && row.kind !== ABSENCE_EVENT_KIND)
      .sort((left, right) => right.at - left.at)
    const row = log[0]
    if (row !== undefined) {
      const name = kinds.find(kind => kind.kind === row.kind)?.nameZh ?? row.kind
      const rawSummary = row.summary ?? name
      // Older turn summaries persisted the raw source session id. Resolve it
      // to the durable title both in the summary and in the source peer.
      const embedded = /来自会话\s+(session-[^\s]+)/u.exec(rawSummary)
      // Older session-message summaries carried only the message id. The
      // matching cross-session entry still knows its sender, so use that title.
      const messageId = /^跨会话消息\s+([0-9a-f-]{8,})/iu.exec(rawSummary)?.[1]
      const messageEntry = messageId === undefined
        ? undefined
        : entries.find(entry => entry.source !== undefined
          && (entry.preview.includes(messageId) || entry.text?.includes(messageId) === true))
      const sourceSessionId = row.origin?.sessionId ?? embedded?.[1] ?? messageEntry?.source?.sessionId
      const sourceTitle = sourceSessionId === undefined
        ? undefined
        : this.titleCache.get(sourceSessionId) ?? messageEntry?.source?.title
      const summary = embedded !== null && sourceTitle !== undefined
        ? rawSummary.replace(embedded[1] as string, sourceTitle)
        : messageId !== undefined
          ? sourceTitle === undefined
            ? rawSummary.replace(messageId, '').trim()
            : '来自 ' + sourceTitle + ' 的跨会话消息'
          : rawSummary
      return {
        id: row.eventId ?? row.id, kind: row.kind, name,
        summary, at: row.at,
        ...(sourceSessionId === undefined
          ? {}
          : { source: { sessionId: sourceSessionId, ...(sourceTitle === undefined ? {} : { title: sourceTitle }) } }),
        status: 'ok',
      }
    }
    const inbound = [...entries]
      .filter(entry => entry.kind === 'cross-session-input' || entry.kind === 'turn-input' || entry.kind === 'trigger-event' || entry.kind === 'external-input')
      .filter(entry => entry.contextKind !== TIMER_EVENT_KIND && entry.contextKind !== ABSENCE_EVENT_KIND)
      .sort((left, right) => right.at - left.at)[0]
    if (inbound === undefined) return undefined
    const kind = inbound.kind === 'turn-input' ? 'turn' : inbound.kind === 'trigger-event' ? 'trigger' : inbound.kind === 'external-input' ? 'external' : 'message'
    const name = kind === 'turn' ? 'Turn 消息' : kind === 'trigger' ? '事件触发' : kind === 'external' ? '外部输入' : '会话消息'
    return {
      id: inbound.id, kind, name, summary: inbound.preview, at: inbound.at,
      ...(inbound.source === undefined ? {} : { source: inbound.source }),
      status: 'ok',
    }
  }

  private toSessionInfo(session: BoardCatalogSession): SessionInfo {
    const groupId = this.deps.group(session.sessionId)?.id
    const groupName = groupId === undefined ? undefined : this.deps.group(groupId)?.name
    return {
      sessionId: session.sessionId,
      ...(session.title === undefined ? {} : { title: session.title }),
      ...(session.cwd === undefined ? {} : { cwd: session.cwd }),
      running: session.running,
      blank: session.blank,
      updatedAt: session.updatedAt,
      ...(groupId === undefined ? {} : { groupId }),
      ...(groupName === undefined ? {} : { groupName }),
      ...(session.createdBySessionId === undefined ? {} : { createdBySessionId: session.createdBySessionId }),
    }
  }

  private requireGroup(groupId: string): SessionGroup {
    const group = this.deps.group(groupId)
    if (group === undefined) {
      throw new DaybreakSentinelError('GROUP_UNKNOWN', 'session group ' + JSON.stringify(groupId) + ' does not exist', { groupId })
    }
    return group
  }
}

/** Narrow one opaque value to a JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Convert one assembled row to the immutable wire type. */
function toEntry(box: EntryBox): GroupBoardEntry {
  const peers = new Map<string, GroupBoardPeer>()
  if (box.source !== undefined) peers.set(box.source.sessionId, box.source)
  for (const link of box.links ?? []) {
    const envelope = link.envelope
    peers.set(envelope.senderSessionId, {
      sessionId: envelope.senderSessionId,
      ...(envelope.senderTitle === undefined ? {} : { title: envelope.senderTitle }),
    })
  }
  const sources = [...peers.values()]
  return {
    id: box.id,
    sessionId: box.sessionId,
    at: box.at,
    kind: box.kind,
    preview: box.preview,
    ...(box.source === undefined ? {} : { source: box.source }),
    ...(sources.length <= 1 ? {} : { sources }),
    ...(box.targets === undefined || box.targets.length === 0 ? {} : { targets: box.targets }),
    ...(box.status === undefined ? {} : { status: box.status }),
    detailRef: box.detailRef,
  }
}

/** Full detail of one assembled row, including its retained tool result. */
function toDetail(found: EntryBox): GroupBoardEntryDetail {
  const text = [found.text, found.resultText].filter((value): value is string => value !== undefined && value !== '').join('\n\n')
  const raw = found.resultRaw === undefined
    ? found.raw
    : { call: found.raw ?? null, result: found.resultRaw }
  return {
    entry: toEntry(found),
    ...(text === '' ? {} : { text }),
    ...(raw === undefined ? {} : { raw }),
  }
}

/** Stable newest-first order for one column. */
function compareEntryDesc(left: EntryBox, right: EntryBox): number {
  return (right.at - left.at)
    || ((right.seq ?? -1) - (left.seq ?? -1))
    || left.id.localeCompare(right.id)
}

/** Attach peers to an entry, de-duplicating by session id. */
function setTargets(entry: EntryBox, peers: readonly GroupBoardPeer[]): void {
  const unique = new Map<string, GroupBoardPeer>()
  for (const peer of [...(entry.targets ?? []), ...peers]) {
    if (!unique.has(peer.sessionId)) unique.set(peer.sessionId, peer)
  }
  entry.targets = [...unique.values()]
}

/** Drop duplicate flow ids while preserving order. */
function dedupeFlows(flows: readonly GroupBoardFlow[]): GroupBoardFlow[] {
  const seen = new Set<string>()
  const result: GroupBoardFlow[] = []
  for (const flow of flows) {
    if (seen.has(flow.id)) continue
    seen.add(flow.id)
    result.push(flow)
  }
  return result
}

/** Select the visible creation call nearest before a definition creation. */
function findCreateEntry(box: ColumnBox, tool: string, at: number): EntryBox | undefined {
  let best: EntryBox | undefined
  for (const candidate of box.creates) {
    if (candidate.tool !== tool) continue
    if (candidate.at > at + 1_000) continue
    if (at - candidate.at > 300_000) continue
    if (best === undefined || candidate.at > best.at) best = candidate.entry
  }
  return best
}

/** Every envelope represented by one visible input row. */
function inputLinks(entry: EntryBox): readonly InboundLink[] {
  if (entry.links !== undefined) return entry.links
  if (entry.envelope === undefined) return []
  return [{ envelope: entry.envelope, ...(entry.turn === undefined ? {} : { turn: entry.turn }) }]
}

/** The earliest message input in one column. */
function firstInput(box: ColumnBox): EntryBox | undefined {
  return [...box.inputs].sort((left, right) => (left.at - right.at) || ((left.seq ?? 0) - (right.seq ?? 0)))[0]
}

/** The latest send entry at or before one instant. */
function latestSend(box: ColumnBox, at: number): EntryBox | undefined {
  let best: EntryBox | undefined
  for (const send of box.sends) {
    if (send.at > at) continue
    if (best === undefined || send.at > best.at) best = send
  }
  return best
}

/** The latest turn-end entry at or before one instant, optionally for one turn number. */
function latestTurnEnd(
  box: ColumnBox,
  at: number,
  turn: number | undefined,
): { readonly entry: EntryBox; readonly turn: number } | undefined {
  let best: { readonly entry: EntryBox; readonly turn: number } | undefined
  for (const end of box.turnEnds) {
    if (end.entry.at > at) continue
    if (turn !== undefined && end.turn !== turn) continue
    if (best === undefined || end.entry.at > best.entry.at) best = end
  }
  return best
}

/** Turn number carried by one turn-end row. */
function turnOf(entry: EntryBox): number {
  const raw = entry.raw
  return isRecord(raw) && typeof raw['turn'] === 'number' ? raw['turn'] : 0
}

/** Tool name of one definition-create row. */
function toolOfEntry(entry: EntryBox): 'session_create' | 'timer_create' | 'absence_create' | 'event_rule_create' {
  if (entry.tool === 'absence_create') return 'absence_create'
  if (entry.tool === 'event_rule_create') return 'event_rule_create'
  if (entry.tool === 'session_create') return 'session_create'
  return 'timer_create'
}

/** Short operator-facing text of one definition family. */
function definitionPreview(kind: 'timer' | 'absence' | 'rule', name: string): string {
  const label = kind === 'timer' ? '定时器' : kind === 'absence' ? '安静提醒' : '事件规则'
  return '创建' + label + '「' + name + '」'
}

/** Stable detail pointer of one definition row. */
function definitionRef(kind: 'timer' | 'absence' | 'rule', id: string, sessionId: string): GroupBoardDetailRef {
  return { kind: 'definition', sessionId, definitionKind: kind, definitionId: id }
}

/** Compact schedule text shown in the time drawer. */
function scheduleText(schedule: TimerSchedule): string {
  if (schedule.kind === 'once') return '一次 ' + new Date(schedule.at).toISOString()
  if (schedule.kind === 'after') return '相对 ' + String(Math.round(schedule.afterMs / 1000)) + ' 秒'
  if (schedule.kind === 'seconds') return '每 ' + String(schedule.everySeconds) + ' 秒'
  return schedule.rrule
}

/** Collapse one message body into a bounded single-line preview. */
function previewOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= PREVIEW_LIMIT ? line : line.slice(0, PREVIEW_LIMIT - 1) + '…'
}

/** Visible text of one message event body. */
function messageText(data: unknown): string {
  if (!isRecord(data)) return ''
  const nested = isRecord(data['message']) ? data['message'] : data
  const content = nested['content']
  if (!Array.isArray(content)) return ''
  return content
    .filter((block): block is { readonly type: 'text'; readonly text: string } =>
      isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

/** Classify one user message into a board input kind and envelope. */
function classifyUserMessage(data: unknown): {
  readonly kind: GroupBoardEntryKind
  readonly source?: GroupBoardPeer
  readonly envelope?: SessionMessageEnvelope
  readonly links?: readonly InboundLink[]
  readonly contextKind?: string
  readonly turn?: number
} {
  if (!isRecord(data) || !isRecord(data['source'])) return { kind: 'human-input' }
  const source = data['source']
  const sourceKind = source['kind']
  if (sourceKind === RELAY_SOURCE || sourceKind === LEGACY_RELAY_SOURCE) {
    const links = envelopesFromSource(source)
    const first = links[0]
    if (first === undefined) {
      const contextKind = relayContextKind(source)
      return {
        kind: 'trigger-event',
        ...(contextKind === undefined ? {} : { contextKind }),
      }
    }
    const envelope = first.envelope
    const peer: GroupBoardPeer = {
      sessionId: envelope.senderSessionId,
      ...(envelope.senderTitle === undefined ? {} : { title: envelope.senderTitle }),
    }
    return {
      kind: envelope.kind === 'turn' ? 'turn-input' : 'cross-session-input',
      source: peer,
      envelope,
      links,
      ...(first.turn === undefined ? {} : { turn: first.turn }),
    }
  }
  if (typeof sourceKind === 'string' && INTERNAL_CONTEXT_SOURCES.has(sourceKind)) return { kind: 'system-input' }
  if (typeof sourceKind === 'string' && sourceKind !== 'user') return { kind: 'external-input' }
  return { kind: 'human-input' }
}

/** Context kind carried by one merged relay section name. */
function relayContextKind(source: Readonly<Record<string, unknown>>): string | undefined {
  const sections = source['sections']
  if (!Array.isArray(sections)) return undefined
  for (const section of sections) {
    if (!isRecord(section) || typeof section['name'] !== 'string') continue
    for (const relaySection of [RELAY_SECTION, LEGACY_RELAY_SECTION]) {
      const prefix = relaySection + ':'
      if (section['name'].startsWith(prefix) && section['name'].length > prefix.length) {
        return section['name'].slice(prefix.length)
      }
    }
  }
  return undefined
}

/** Read every cross-session or turn envelope carried by one relay message. */
function envelopesFromSource(source: Readonly<Record<string, unknown>>): readonly InboundLink[] {
  const sections = source['sections']
  if (!Array.isArray(sections)) return []
  const links: InboundLink[] = []
  for (const section of sections) {
    const envelopeSections: readonly unknown[] = [
      SESSION_ENVELOPE_SECTION, TURN_ENVELOPE_SECTION,
      LEGACY_SESSION_ENVELOPE_SECTION, LEGACY_TURN_ENVELOPE_SECTION,
    ]
    if (!isRecord(section) || !envelopeSections.includes(section['name'])
      || typeof section['text'] !== 'string') continue
    const parsed = parseJsonObject(section['text'])
    if (parsed === undefined) continue
    const senderSessionId = parsed['senderSessionId']
    const targetSessionId = parsed['targetSessionId']
    const messageId = parsed['messageId']
    const conversationId = parsed['conversationId']
    if (typeof senderSessionId !== 'string' || typeof targetSessionId !== 'string'
      || typeof messageId !== 'string' || typeof conversationId !== 'string') continue
    const senderTitle = parsed['senderTitle']
    const replyTo = parsed['replyTo']
    const turn = parsed['turn']
    const kind = parsed['kind'] === 'turn'
      || section['name'] === TURN_ENVELOPE_SECTION
      || section['name'] === LEGACY_TURN_ENVELOPE_SECTION ? 'turn' as const : undefined
    links.push({
      envelope: {
        ...(kind === undefined ? {} : { kind }),
        senderSessionId,
        ...(typeof senderTitle === 'string' ? { senderTitle } : {}),
        targetSessionId,
        messageId,
        conversationId,
        ...(typeof replyTo === 'string' ? { replyTo } : {}),
      },
      ...(typeof turn === 'number' && Number.isSafeInteger(turn) && turn >= 0 ? { turn } : {}),
    })
  }
  return links
}

/** Parse a JSON object from a raw argument string or an already-parsed value. */
function parseJsonObject(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value)) return value
  if (typeof value !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Tool-result call id, from either a first-class or wrapped message. */
function callIdOf(data: unknown): string | undefined {
  if (!isRecord(data)) return undefined
  const message = isRecord(data['message']) ? data['message'] : undefined
  if (message !== undefined) {
    const source = isRecord(message['source']) ? message['source'] : undefined
    if (source !== undefined && typeof source['callId'] === 'string') return source['callId']
    if (typeof message['toolCallId'] === 'string') return message['toolCallId']
  }
  return typeof data['callId'] === 'string' ? data['callId'] : undefined
}

/** Whether one tool result reports failure. */
function isToolError(data: unknown): boolean {
  if (!isRecord(data)) return false
  if (data['error'] !== undefined && data['error'] !== null) return true
  return isRecord(data['message']) && data['message']['isError'] === true
}

/** Deep JSON projection bounded for the wire. */
function jsonValue(value: unknown, depth = 0): GroupBoardJson {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (depth >= 6) return null
  if (Array.isArray(value)) return value.slice(0, 50).map(entry => jsonValue(entry, depth + 1))
  if (isRecord(value)) {
    const out: Record<string, GroupBoardJson> = {}
    for (const [key, entry] of Object.entries(value).slice(0, 50)) out[key] = jsonValue(entry, depth + 1)
    return out
  }
  return null
}
