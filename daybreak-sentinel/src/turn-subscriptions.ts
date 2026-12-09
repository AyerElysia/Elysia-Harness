/**
 * Group-scoped turn subscriptions.
 *
 * A subscription records one subscriber session and one or more source
 * sessions. Each source carries its own durable cursor, so multiple sources
 * advance independently and one source may feed many subscribers. The engine
 * performs no I/O itself: a store persists records, a reader resolves a closed
 * turn from live or cold Session state, and a sink queues the delivered turn
 * message through DaybreakSentinel.
 *
 * A turn message is one transcript of everything the source Session received or
 * produced during that turn: the opening user message (which precedes
 * `turn/start`), every in-turn user message such as event context,
 * cross-session messages, turn messages, native input, and interjections, plus
 * the assistant output. System prompt fragments are excluded. Turns are closed
 * at the `turn/end` boundary; a turn that ends without visible text advances the
 * cursor without producing a delivery.
 *
 * Cursors are `{turn, seq}` pairs. The pair is persisted after every handled
 * boundary; a repeated `turn/end` (or a restart that replays one) is recognized
 * by `seq` or `turn` and never delivers twice. The sink's dedupe key includes
 * the turn message id for the same reason: a crash between queue acceptance and
 * cursor persistence must not duplicate a message whose queue record survived.
 *
 * ## Host wiring
 *
 * The Host service owns three small adapters:
 * - store: map {@link TurnSubscriptionStore} onto the gate document's
 *   `turnSubscriptions` array (`list`, `put`, `remove`).
 * - reader: `latestCursor` reads the source's latest `turn/end` from a live
 *   `agent.session.snapshotEvents()` or from `sessionController.events`;
 *   `completedTurn` can call {@link extractCompletedTurn}.
 * - sink: convert one {@link TurnDelivery} into `contextBus.deliverDirect`
 *   with the envelope in `params` and the message text as `content`.
 *
 * The service then attaches one global listener:
 * `ctx.on('session/event', (session, event) => { if (event.type === 'turn/end') void turns.onTurnEnd({...}) })`.
 * The source never needs a live Agent at subscription time; group membership
 * is the offline-known check, and the sink queues until the subscriber loads.
 *
 * @module @elysium/daybreak-sentinel/turn-subscriptions
 */

import { randomUUID } from 'node:crypto'
import { describeError } from './errors.ts'
import type { DeliveryMode, EventSubscriptionRecord } from './types.ts'

/** How one source turn closed. */
export type TurnEndReason = 'completed' | 'aborted' | 'error' | 'blocked' | 'forked' | 'other'

/** Stable refusal codes of the turn-subscription engine. */
export type TurnSubscriptionErrorCode =
  | 'TURN_INVALID'
  | 'TURN_UNGROUPED'
  | 'TURN_OUT_OF_GROUP'
  | 'TURN_GROUP_CHANGED'
  | 'TURN_UNKNOWN'
  | 'TURN_LIMIT'
  | 'TURN_READ_FAILED'

/** One refusal the engine raises for an invalid subscription operation. */
export class TurnSubscriptionError extends Error {
  /**
   * @param code - stable refusal code.
   * @param message - human-readable explanation.
   * @param details - JSON-serializable context for the caller.
   */
  constructor(
    readonly code: TurnSubscriptionErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
    this.name = 'TurnSubscriptionError'
  }
}

/** Last handled source boundary: the turn number and the `turn/end` log seq. */
export interface TurnCursor {
  /** Last closed turn handled for this source. */
  readonly turn: number
  /** Session log seq of that turn's `turn/end`; 0 means no turn was handled. */
  readonly seq: number
}

/** One watched source and its cursor. */
export interface TurnSource {
  /** Source Session id. */
  readonly sessionId: string
  /** Cursor of this source, independent of every other source. */
  readonly cursor: TurnCursor
}

/** One persisted subscription. */
export interface TurnSubscriptionRecord extends Omit<EventSubscriptionRecord, 'kind'> {
  /** The built-in turn-message kind; omitted on legacy test fixtures. */
  readonly kind?: string
  /** Stable subscription id, also recorded on every delivery. */
  readonly id: string
  /** Operator-facing name; several subscriptions may watch the same source. */
  readonly name?: string
  /** Session that receives the deliveries. */
  readonly subscriberSessionId: string
  /** ElyH session group both ends must still share. */
  readonly groupId: string
  /** Watched sources and their cursors. */
  readonly sources: readonly TurnSource[]
  /** False pauses delivery without losing cursors. */
  readonly enabled: boolean
  /** True asks DaybreakSentinel to open a turn after the batch; offline subscribers only queue. */
  readonly wake: boolean
  /** Delivery path selected from the UI; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** Creation time in epoch milliseconds. */
  readonly createdAt: number
  /** Last definition/cursor change in epoch milliseconds. */
  readonly updatedAt: number
}

/** Input for one named turn-message subscription. */
export interface TurnSubscriptionDraft {
  /** Operator-facing name; several subscriptions may share one event definition. */
  readonly name: string
  /** Source sessions whose completed turns are forwarded. */
  readonly sources: readonly string[]
  /** True wakes the subscriber when a turn arrives. */
  readonly wake?: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
}

/** Partial change to one named turn-message subscription. */
export interface TurnSubscriptionPatch {
  readonly name?: string
  readonly sources?: readonly string[]
  readonly wake?: boolean
  readonly delivery?: DeliveryMode
}

/** Persistence face the engine writes through. */
export interface TurnSubscriptionStore {
  /** Every persisted record. The engine loads these on construction. */
  list(): readonly TurnSubscriptionRecord[]
  /** Insert or replace one record. */
  put(record: TurnSubscriptionRecord): Promise<void>
  /** Remove one record. */
  remove(id: string): Promise<void>
}

/** One completed turn's visible transcript, including every context input. */
export interface TurnMessage {
  /** Globally stable message identity used for the envelope and sink dedupe. */
  readonly messageId: string
  /** Source Session log seq of the turn's `turn/end`. */
  readonly seq: number
  /** Visible transcript; empty turns are not delivered. */
  readonly text: string
  /** Message role marker; a turn message aggregates user inputs and assistant output. */
  readonly role: 'turn'
}

/** One closed turn resolved by the reader. */
export interface CompletedTurn {
  /** Source turn number. */
  readonly turn: number
  /** Seq of the turn's `turn/start` event. */
  readonly startSeq: number
  /** Seq of the turn's `turn/end` event. */
  readonly endSeq: number
  /** How the turn closed. */
  readonly reason: TurnEndReason
  /** The turn transcript as one message; empty when no visible text was committed. */
  readonly messages: readonly TurnMessage[]
}

/** Live-or-cold Session read used by the engine. */
export interface TurnSubscriptionReader {
  /**
   * Latest completed turn of a source, live or cold.
   * @param sourceSessionId - source Session id.
   * @returns its latest cursor, or undefined before the first completed turn.
   */
  latestCursor(sourceSessionId: string): Promise<TurnCursor | undefined>
  /**
   * Resolve one closed turn and its visible transcript.
   * @param sourceSessionId - source Session id.
   * @param turn - turn number named by the `turn/end` boundary.
   * @param endSeq - seq of that `turn/end` event.
   * @returns the closed turn, or undefined when it cannot be read.
   */
  completedTurn(sourceSessionId: string, turn: number, endSeq: number): Promise<CompletedTurn | undefined>
}

/** Envelope carried by every turn delivery, and by `session_read` when it renders one. */
export interface TurnEnvelope {
  /** Envelope family; distinguishes a turn delivery from a direct session message. */
  readonly kind: 'turn'
  /** Subscription that produced the delivery. */
  readonly subscriptionId: string
  /** Session whose assistant message this is. */
  readonly senderSessionId: string
  /** Source title at delivery time, when the host can resolve one. */
  readonly senderTitle?: string
  /** Subscriber session. */
  readonly targetSessionId: string
  /** Globally stable message identity; usable as a later `replyTo`. */
  readonly messageId: string
  /** Conversation identity: the ElyH session group id. */
  readonly conversationId: string
  /** Optional message this delivery answers. */
  readonly replyTo?: string
  /** Source turn number. */
  readonly turn: number
  /** Seq of the turn's `turn/end`. */
  readonly turnEndSeq: number
  /** How the turn closed. */
  readonly reason: TurnEndReason
  /** Delivery time in epoch milliseconds. */
  readonly createdAt: number
}

/** One turn message queued for a subscriber. */
export interface TurnDelivery {
  /** Receiving session. */
  readonly subscriberSessionId: string
  /** Source session. */
  readonly sourceSessionId: string
  /** Subscription identity. */
  readonly subscriptionId: string
  /** Source turn number. */
  readonly turn: number
  /** Seq of the turn's `turn/end`. */
  readonly endSeq: number
  /** The turn transcript message. */
  readonly message: TurnMessage
  /** Envelope to persist in the event params and show in `session_read`. */
  readonly envelope: TurnEnvelope
  /** True opens a turn after the batch; offline subscribers only queue. */
  readonly active: boolean
  /** Delivery path selected on the subscription. */
  readonly delivery: DeliveryMode
  /** Stable dedupe key for the sink's queue. */
  readonly dedupeKey: string
}

/** What the sink reports for one delivery. */
export interface TurnDeliveryReceipt {
  /** True when the message is queued or was already queued under the dedupe key. */
  readonly accepted: boolean
  /** Queue event id, when the sink allocated one. */
  readonly eventId?: string
  /** True when the subscriber had no live Agent and the message waits for a load or pre-step. */
  readonly queued?: boolean
  /** True when the sink suppressed a repeated dedupe key instead of adding a new event. */
  readonly duplicate?: boolean
  /** Failure reason when accepted is false. */
  readonly reason?: string
}

/** Queue face the engine delivers through; the Host wires this to DaybreakSentinel. */
export interface TurnDeliverySink {
  /**
   * Queue one turn message for a subscriber.
   * @param delivery - message, envelope, active flag, and dedupe key.
   * @returns acceptance and queue facts.
   */
  deliver(delivery: TurnDelivery): Promise<TurnDeliveryReceipt>
}

/** One `turn/end` boundary reported by the Host's Session listener. */
export interface TurnEndInput {
  /** Source Session that closed the turn. */
  readonly sourceSessionId: string
  /** Closed turn number. */
  readonly turn: number
  /** Seq of the `turn/end` event. */
  readonly seq: number
  /** Reason carried by the event; the reader may refine it. */
  readonly reason?: TurnEndReason
}

/** Result of one subscription's handling of one boundary. */
export interface TurnDeliveryOutcome {
  /** Subscription that handled the boundary. */
  readonly subscriptionId: string
  /** Source Session id. */
  readonly sourceSessionId: string
  /** Turn number. */
  readonly turn: number
  /** Messages accepted by the sink. */
  readonly delivered: number
  /** Messages the sink reported as already queued. */
  readonly duplicates: number
  /** True when the boundary advanced the cursor without a message. */
  readonly skipped: boolean
  /** Failure or skip explanation. */
  readonly detail?: string
}

/** One watcher view for a source session. */
export interface TurnWatcherView {
  readonly subscriptionId: string
  readonly groupId: string
  readonly subscriberSessionId: string
  readonly sourceSessionId: string
  readonly cursor: TurnCursor
  readonly enabled: boolean
  readonly wake: boolean
}

/** Selector for {@link TurnSubscriptions.unsubscribe}. */
export interface TurnUnsubscribeSelector {
  /** Remove this subscription entirely, or only the named sources from it. */
  readonly subscriptionId?: string
  /** Remove these source sessions from every subscription of the subscriber. */
  readonly sources?: readonly string[]
}

/** What one unsubscribe call changed. */
export interface TurnUnsubscribeResult {
  /** Subscription ids removed entirely. */
  readonly removedSubscriptionIds: readonly string[]
  /** Sources removed from a subscription that survives. */
  readonly removedSources: readonly { readonly subscriptionId: string; readonly sourceSessionId: string }[]
}

/** Options one engine reads. */
export interface TurnSubscriptionOptions {
  /** Durable record persistence. */
  readonly store: TurnSubscriptionStore
  /** Live-or-cold turn reader. */
  readonly reader: TurnSubscriptionReader
  /** DaybreakSentinel queue sink. */
  readonly sink: TurnDeliverySink
  /**
   * Group-boundary check for one subscriber/source pair.
   * @param subscriberSessionId - receiving session.
   * @param sourceSessionId - watched session.
   * @returns true when both still share a session group.
   */
  readonly sameGroup: (subscriberSessionId: string, sourceSessionId: string) => boolean
  /**
   * The caller's current group id.
   * @param sessionId - session to resolve.
   * @returns its group id, or undefined when ungrouped.
   */
  readonly groupIdOf: (sessionId: string) => string | undefined
  /**
   * Optional title resolver. Offline sources resolve through persistence.
   * @param sessionId - session whose title is desired.
   * @returns its title, or undefined.
   */
  readonly titleOf?: (sessionId: string) => string | undefined | Promise<string | undefined>
  /** Clock; defaults to `Date.now`. */
  readonly now?: () => number
  /** Maximum sources one subscriber subscription may watch; defaults to 64. */
  readonly maxSourcesPerSubscription?: number
  /** Diagnostics sink for reader, sink, and persistence failures. */
  readonly onError?: (message: string, details?: Readonly<Record<string, unknown>>) => void
}

/** One session log event the extraction helper reads. */
export interface TurnLogEvent {
  /** Session event type, such as `turn/start` or `assistant/message`. */
  readonly type: string
  /** Committed log seq. */
  readonly seq: number
  /** Event body. */
  readonly data: unknown
}

/** Address of one closed turn inside a source log. */
export interface ExtractTurnOptions {
  /** Source Session id, used to make message ids globally unique. */
  readonly sourceSessionId: string
  /** Closed turn number. */
  readonly turn: number
  /** Seq of that turn's `turn/end` event. */
  readonly endSeq: number
}

const DEFAULT_MAX_SOURCES = 64

/**
 * Resolve one closed turn's visible transcript from a Session log.
 *
 * The window starts after the previous `turn/end` and ends at this turn's
 * `turn/end`, so the user message that opened the turn is included even though
 * it precedes `turn/start`. Every `user/message` and `assistant/message` in the
 * window contributes one labelled block. System prompt fragments (instructions,
 * runtime context, skill catalog, and prompt updates) are excluded; empty
 * messages and tool-call-only steps are omitted. The whole transcript is one
 * `TurnMessage`, so a subscriber receives one message per turn.
 * @param events - contiguous Session log events, ascending by seq.
 * @param options - source id, turn number, and the turn's `turn/end` seq.
 * @returns the closed turn, or undefined when the boundary is absent.
 */
export function extractCompletedTurn(
  events: readonly TurnLogEvent[],
  options: ExtractTurnOptions,
): CompletedTurn | undefined {
  const ordered = [...events].sort((left, right) => left.seq - right.seq)
  const end = ordered.find(event => event.seq === options.endSeq && event.type === 'turn/end')
    ?? ordered.findLast(event => event.type === 'turn/end'
      && event.seq <= options.endSeq
      && turnOf(event) === options.turn)
  if (end === undefined) return undefined
  const start = ordered.findLast(event => event.type === 'turn/start'
    && event.seq < end.seq
    && turnOf(event) === options.turn)
  if (start === undefined) return undefined
  const previousEnd = ordered.findLast(event => event.type === 'turn/end' && event.seq < start.seq)
  const floor = previousEnd?.seq ?? -1
  const blocks: string[] = []
  for (const event of ordered) {
    if (event.seq <= floor || event.seq >= end.seq) continue
    if (event.type !== 'user/message' && event.type !== 'assistant/message') continue
    if (event.type === 'user/message' && isSystemContextMessage(event.data)) continue
    const text = messageText(event.data)
    if (text === '') continue
    blocks.push(event.type === 'assistant/message' ? `[assistant]\n${text}` : `[${userSource(event.data)}]\n${text}`)
  }
  const text = blocks.join('\n\n')
  const messages: TurnMessage[] = text === ''
    ? []
    : [{
        messageId: `${options.sourceSessionId}:turn:${String(options.turn)}:end:${String(end.seq)}`,
        seq: end.seq,
        text,
        role: 'turn',
      }]
  return {
    turn: options.turn,
    startSeq: start.seq,
    endSeq: end.seq,
    reason: turnReason(end.data),
    messages,
  }
}

/**
 * Group-scoped turn subscription engine.
 *
 * All mutations are serialized, so two `turn/end` events for one source cannot
 * interleave their cursor updates. Different subscribers to the same source
 * each advance their own record.
 */
export class TurnSubscriptions {
  private readonly records = new Map<string, TurnSubscriptionRecord>()
  private chain: Promise<void> = Promise.resolve()
  private readonly maxSources: number

  /** @param options - store, reader, sink, group checks, titles, and limits. */
  constructor(private readonly options: TurnSubscriptionOptions) {
    this.maxSources = options.maxSourcesPerSubscription ?? DEFAULT_MAX_SOURCES
    if (!Number.isInteger(this.maxSources) || this.maxSources <= 0) {
      throw new TurnSubscriptionError('TURN_INVALID', 'maxSourcesPerSubscription must be a positive integer')
    }
    for (const record of options.store.list()) this.records.set(record.id, copyRecord(record))
  }

  /** Every subscription owned by one subscriber, in creation order. */
  list(subscriberSessionId: string): readonly TurnSubscriptionRecord[] {
    return [...this.records.values()]
      .filter(record => record.subscriberSessionId === subscriberSessionId)
      .sort((left, right) => left.createdAt - right.createdAt)
      .map(copyRecord)
  }

  /** Every subscriber watching one source; read-only and never throws for an ungrouped source. */
  watchers(sourceSessionId: string): readonly TurnWatcherView[] {
    const rows: TurnWatcherView[] = []
    for (const record of this.records.values()) {
      const source = record.sources.find(entry => entry.sessionId === sourceSessionId)
      if (source === undefined) continue
      // A subscriber that moved groups is not part of this source's audience.
      if (!this.options.sameGroup(record.subscriberSessionId, sourceSessionId)) continue
      rows.push({
        subscriptionId: record.id,
        groupId: record.groupId,
        subscriberSessionId: record.subscriberSessionId,
        sourceSessionId,
        cursor: { ...source.cursor },
        enabled: record.enabled,
        wake: record.wake,
      })
    }
    return rows
  }

  /**
   * Add sources to the subscriber's single subscription, creating it when absent.
   *
   * A source already present keeps its cursor. Sources are validated against the
   * subscriber's current group and resolved through the reader for an initial
   * cursor; an offline source is valid when the group mapping still names it.
   * @param subscriberSessionId - receiving session.
   * @param sourceSessionIds - one or more source sessions, distinct from the subscriber.
   * @param options - wake policy for new and existing sources.
   * @returns the persisted subscription.
   */
  async subscribe(
    subscriberSessionId: string,
    sourceSessionIds: readonly string[],
    options: { readonly wake?: boolean; readonly delivery?: DeliveryMode } = {},
  ): Promise<TurnSubscriptionRecord> {
    const sources = normalizeSources(sourceSessionIds, subscriberSessionId)
    return await this.exclusive(async () => {
      const groupId = this.options.groupIdOf(subscriberSessionId)
      if (groupId === undefined) {
        throw new TurnSubscriptionError('TURN_UNGROUPED', 'a turn subscription needs a session group', {
          subscriberSessionId,
        })
      }
      for (const sourceSessionId of sources) {
        if (!this.options.sameGroup(subscriberSessionId, sourceSessionId)) {
          throw new TurnSubscriptionError('TURN_OUT_OF_GROUP', `session ${JSON.stringify(sourceSessionId)} is outside the subscriber's session group`, {
            subscriberSessionId, sourceSessionId,
          })
        }
      }
      const existing = [...this.records.values()].find(record => record.subscriberSessionId === subscriberSessionId)
      if (existing !== undefined && existing.groupId !== groupId) {
        throw new TurnSubscriptionError('TURN_GROUP_CHANGED', 'the subscriber changed session groups; unsubscribe before subscribing again', {
          subscriberSessionId, previousGroupId: existing.groupId, groupId,
        })
      }
      const now = this.now()
      const record: TurnSubscriptionRecord = existing === undefined
        ? {
            id: randomUUID(),
            subscriberSessionId,
            groupId,
            sources: [],
            enabled: true,
            wake: options.wake ?? true,
            delivery: options.delivery ?? 'direct',
            createdAt: now,
            updatedAt: now,
          }
        : {
            ...existing,
            enabled: true,
            ...(options.wake === undefined ? {} : { wake: options.wake }),
            ...(options.delivery === undefined ? {} : { delivery: options.delivery }),
            updatedAt: now,
          }
      const cursors = new Map(record.sources.map(source => [source.sessionId, source.cursor]))
      for (const sourceSessionId of sources) {
        if (!cursors.has(sourceSessionId)) cursors.set(sourceSessionId, await this.readCursor(sourceSessionId))
      }
      if (cursors.size > this.maxSources) {
        throw new TurnSubscriptionError('TURN_LIMIT', `a turn subscription may watch at most ${String(this.maxSources)} sources`, {
          subscriberSessionId, limit: this.maxSources,
        })
      }
      const next: TurnSubscriptionRecord = {
        ...record,
        sources: [...cursors].map(([sessionId, cursor]) => ({ sessionId, cursor })),
        updatedAt: now,
      }
      await this.persist(next)
      return copyRecord(next)
    })
  }

  /**
   * Create one additional named subscription for the same turn-message event.
   *
   * Unlike {@link subscribe}, this never reuses an existing record: every call
   * creates an independent source set, delivery path, and cursor collection.
   * @param subscriberSessionId - receiving session.
   * @param draft - name, source sessions, wake policy, and delivery path.
   * @returns the persisted subscription.
   */
  async createSubscription(
    subscriberSessionId: string,
    draft: TurnSubscriptionDraft,
  ): Promise<TurnSubscriptionRecord> {
    const sources = normalizeSources(draft.sources, subscriberSessionId)
    const name = normalizeSubscriptionName(draft.name)
    return await this.exclusive(async () => {
      const groupId = this.options.groupIdOf(subscriberSessionId)
      if (groupId === undefined) {
        throw new TurnSubscriptionError('TURN_UNGROUPED', 'a turn subscription needs a session group', {
          subscriberSessionId,
        })
      }
      for (const sourceSessionId of sources) {
        if (!this.options.sameGroup(subscriberSessionId, sourceSessionId)) {
          throw new TurnSubscriptionError('TURN_OUT_OF_GROUP', `session ${JSON.stringify(sourceSessionId)} is outside the subscriber's session group`, {
            subscriberSessionId, sourceSessionId,
          })
        }
      }
      if (sources.length > this.maxSources) {
        throw new TurnSubscriptionError('TURN_LIMIT', `a turn subscription may watch at most ${String(this.maxSources)} sources`, {
          subscriberSessionId, limit: this.maxSources,
        })
      }
      const cursors = new Map<string, TurnCursor>()
      for (const sourceSessionId of sources) cursors.set(sourceSessionId, await this.readCursor(sourceSessionId))
      const now = this.now()
      const record: TurnSubscriptionRecord = {
        id: randomUUID(),
        name,
        subscriberSessionId,
        groupId,
        sources: [...cursors].map(([sessionId, cursor]) => ({ sessionId, cursor })),
        enabled: true,
        wake: draft.wake ?? true,
        delivery: draft.delivery ?? 'direct',
        createdAt: now,
        updatedAt: now,
      }
      await this.persist(record)
      return copyRecord(record)
    })
  }

  /**
   * Change one named subscription's name, sources, wake policy, or delivery path.
   * @param subscriberSessionId - owning session.
   * @param subscriptionId - subscription identity.
   * @param patch - fields to change.
   * @returns the persisted subscription.
   */
  async updateSubscription(
    subscriberSessionId: string,
    subscriptionId: string,
    patch: TurnSubscriptionPatch,
  ): Promise<TurnSubscriptionRecord> {
    return await this.exclusive(async () => {
      const current = this.requireOwned(subscriberSessionId, subscriptionId)
      const groupId = this.options.groupIdOf(subscriberSessionId)
      if (groupId !== current.groupId) {
        throw new TurnSubscriptionError('TURN_GROUP_CHANGED', 'the subscriber changed session groups; unsubscribe before updating', {
          subscriberSessionId, previousGroupId: current.groupId, groupId,
        })
      }
      const sources = patch.sources === undefined
        ? current.sources.map(source => source.sessionId)
        : normalizeSources(patch.sources, subscriberSessionId)
      for (const sourceSessionId of sources) {
        if (!this.options.sameGroup(subscriberSessionId, sourceSessionId)) {
          throw new TurnSubscriptionError('TURN_OUT_OF_GROUP', `session ${JSON.stringify(sourceSessionId)} is outside the subscriber's session group`, {
            subscriberSessionId, sourceSessionId,
          })
        }
      }
      if (sources.length > this.maxSources) {
        throw new TurnSubscriptionError('TURN_LIMIT', `a turn subscription may watch at most ${String(this.maxSources)} sources`, {
          subscriberSessionId, limit: this.maxSources,
        })
      }
      const cursors = new Map(current.sources.map(source => [source.sessionId, source.cursor]))
      const kept = new Set(sources)
      for (const sourceSessionId of [...cursors.keys()]) {
        if (!kept.has(sourceSessionId)) cursors.delete(sourceSessionId)
      }
      for (const sourceSessionId of sources) {
        if (!cursors.has(sourceSessionId)) cursors.set(sourceSessionId, await this.readCursor(sourceSessionId))
      }
      const next: TurnSubscriptionRecord = {
        ...current,
        ...(patch.name === undefined ? {} : { name: normalizeSubscriptionName(patch.name) }),
        ...(patch.wake === undefined ? {} : { wake: patch.wake }),
        ...(patch.delivery === undefined ? {} : { delivery: patch.delivery }),
        sources: [...cursors].map(([sessionId, cursor]) => ({ sessionId, cursor })),
        updatedAt: this.now(),
      }
      await this.persist(next)
      return copyRecord(next)
    })
  }

  /**
   * Pause or resume one subscription. A disabled subscription keeps its cursors.
   * @param subscriberSessionId - owning session.
   * @param subscriptionId - subscription identity.
   * @param enabled - false pauses; true resumes.
   * @returns the persisted subscription.
   */
  async setEnabled(subscriberSessionId: string, subscriptionId: string, enabled: boolean): Promise<TurnSubscriptionRecord> {
    return await this.exclusive(async () => {
      const record = this.requireOwned(subscriberSessionId, subscriptionId)
      const groupId = this.options.groupIdOf(subscriberSessionId)
      // Pausing a stale subscription must stay possible so a caller can clean
      // up after a group move; resuming it would deliver across a boundary.
      if (enabled && groupId !== record.groupId) {
        throw new TurnSubscriptionError('TURN_GROUP_CHANGED', 'the subscriber changed session groups; unsubscribe before subscribing again', {
          subscriberSessionId, previousGroupId: record.groupId, groupId,
        })
      }
      const next: TurnSubscriptionRecord = { ...record, enabled, updatedAt: this.now() }
      await this.persist(next)
      return copyRecord(next)
    })
  }

  /**
   * Remove one subscription, selected sources, or every subscription of a caller.
   * @param subscriberSessionId - owning session.
   * @param selector - subscription id and/or source ids; empty removes every subscription.
   * @returns the identities removed.
   */
  async unsubscribe(
    subscriberSessionId: string,
    selector: TurnUnsubscribeSelector = {},
  ): Promise<TurnUnsubscribeResult> {
    return await this.exclusive(async () => {
      const owned = [...this.records.values()].filter(record => record.subscriberSessionId === subscriberSessionId)
      if (selector.subscriptionId !== undefined && selector.sources === undefined) {
        const record = owned.find(entry => entry.id === selector.subscriptionId)
        if (record === undefined) throw this.unknownSubscription(subscriberSessionId, selector.subscriptionId)
        await this.remove(record.id)
        return { removedSubscriptionIds: [record.id], removedSources: [] }
      }
      const targets = selector.subscriptionId === undefined
        ? owned
        : owned.filter(entry => entry.id === selector.subscriptionId)
      if (selector.subscriptionId !== undefined && targets.length === 0) {
        throw this.unknownSubscription(subscriberSessionId, selector.subscriptionId)
      }
      const requested = selector.sources === undefined ? undefined : new Set(selector.sources)
      const removedSubscriptionIds: string[] = []
      const removedSources: { subscriptionId: string; sourceSessionId: string }[] = []
      for (const record of targets) {
        if (requested === undefined) {
          await this.remove(record.id)
          removedSubscriptionIds.push(record.id)
          continue
        }
        const kept = record.sources.filter((source) => {
          if (!requested.has(source.sessionId)) return true
          removedSources.push({ subscriptionId: record.id, sourceSessionId: source.sessionId })
          return false
        })
        if (kept.length === 0) {
          await this.remove(record.id)
          removedSubscriptionIds.push(record.id)
          continue
        }
        await this.persist({ ...record, sources: kept, updatedAt: this.now() })
      }
      return { removedSubscriptionIds, removedSources }
    })
  }

  /**
   * Handle one closed source turn.
   *
   * Each enabled subscription watching the source reads the turn through the
   * reader and delivers its transcript as one message through the sink. The
   * cursor advances only after that message is accepted or already queued. A
   * repeated boundary, a disabled subscription, a group break, and a turn
   * without visible text never deliver twice.
   * @param input - source session, turn, and `turn/end` seq.
   * @returns one outcome per affected subscription.
   */
  async onTurnEnd(input: TurnEndInput): Promise<readonly TurnDeliveryOutcome[]> {
    if (typeof input.sourceSessionId !== 'string' || input.sourceSessionId === ''
      || !Number.isSafeInteger(input.turn) || input.turn < 0
      || !Number.isSafeInteger(input.seq) || input.seq < 0) {
      throw new TurnSubscriptionError('TURN_INVALID', 'a turn boundary needs a source session id, a non-negative turn, and a non-negative seq')
    }
    return await this.exclusive(async () => {
      const outcomes: TurnDeliveryOutcome[] = []
      const read = new Map<string, CompletedTurn | undefined>()
      const titles = new Map<string, string | undefined>()
      for (const record of [...this.records.values()]) {
        const index = record.sources.findIndex(source => source.sessionId === input.sourceSessionId)
        if (index < 0) continue
        const source = record.sources[index]
        if (source === undefined) continue
        if (!record.enabled) {
          outcomes.push(outcome(record, input, 0, 0, true, 'subscription is disabled'))
          continue
        }
        if (input.turn <= source.cursor.turn || input.seq <= source.cursor.seq) {
          outcomes.push(outcome(record, input, 0, 0, true, 'boundary already handled'))
          continue
        }
        if (!this.options.sameGroup(record.subscriberSessionId, input.sourceSessionId)) {
          await this.persist({ ...record, enabled: false, updatedAt: this.now() })
          outcomes.push(outcome(record, input, 0, 0, true, 'subscriber and source no longer share a session group'))
          continue
        }
        const cacheKey = `${input.sourceSessionId}\u0000${String(input.turn)}\u0000${String(input.seq)}`
        let completed = read.get(cacheKey)
        if (!read.has(cacheKey)) {
          try {
            completed = await this.options.reader.completedTurn(input.sourceSessionId, input.turn, input.seq)
          } catch (error: unknown) {
            completed = undefined
            this.report(`turn reader failed for ${input.sourceSessionId} turn ${String(input.turn)}: ${describeError(error)}`, {
              sourceSessionId: input.sourceSessionId, turn: input.turn,
            })
          }
          read.set(cacheKey, completed)
        }
        if (completed === undefined) {
          outcomes.push(outcome(record, input, 0, 0, false, 'turn could not be read'))
          continue
        }
        if (completed.messages.length === 0) {
          await this.advance(record, input)
          outcomes.push(outcome(record, input, 0, 0, true, `turn closed as ${completed.reason} without assistant text`))
          continue
        }
        if (!titles.has(input.sourceSessionId)) {
          titles.set(input.sourceSessionId, await this.title(input.sourceSessionId))
        }
        const senderTitle = titles.get(input.sourceSessionId)
        const now = this.now()
        let delivered = 0
        let duplicates = 0
        let failure: string | undefined
        for (const message of completed.messages) {
          if (message.text.trim() === '') continue
          const messageId = message.messageId === '' ? `${input.sourceSessionId}:turn:${String(input.turn)}:seq:${String(message.seq)}` : message.messageId
          try {
            const receipt = await this.options.sink.deliver({
              subscriberSessionId: record.subscriberSessionId,
              sourceSessionId: input.sourceSessionId,
              subscriptionId: record.id,
              turn: input.turn,
              endSeq: input.seq,
              message: { ...message, messageId },
              envelope: {
                kind: 'turn',
                subscriptionId: record.id,
                senderSessionId: input.sourceSessionId,
                ...(senderTitle === undefined ? {} : { senderTitle }),
                targetSessionId: record.subscriberSessionId,
                messageId,
                conversationId: record.groupId,
                turn: input.turn,
                turnEndSeq: input.seq,
                reason: completed.reason,
                createdAt: now,
              },
              active: record.wake,
              delivery: record.delivery ?? 'direct',
              dedupeKey: `turn:${record.id}:${String(input.turn)}:${String(input.seq)}:${messageId}`,
            })
            if (!receipt.accepted) {
              failure = receipt.reason ?? 'sink refused the turn message'
              break
            }
            if (receipt.duplicate === true) duplicates += 1
            else delivered += 1
          } catch (error: unknown) {
            failure = describeError(error)
            this.report(`turn sink failed for ${record.subscriberSessionId}: ${failure}`, {
              subscriptionId: record.id, sourceSessionId: input.sourceSessionId, turn: input.turn,
            })
            break
          }
        }
        if (failure !== undefined) {
          outcomes.push(outcome(record, input, delivered, duplicates, false, failure))
          continue
        }
        await this.advance(record, input)
        outcomes.push(outcome(record, input, delivered, duplicates, false))
      }
      return outcomes
    })
  }

  /** Serialize one mutation or delivery chain. */
  private async exclusive<T>(run: () => Promise<T>): Promise<T> {
    const previous = this.chain
    let release: () => void = () => {}
    this.chain = new Promise<void>((resolve) => { release = resolve })
    await previous
    try {
      return await run()
    } finally {
      release()
    }
  }

  /** Read the initial cursor for one source without turning an offline read into a failure. */
  private async readCursor(sourceSessionId: string): Promise<TurnCursor> {
    try {
      const cursor = await this.options.reader.latestCursor(sourceSessionId)
      return normalizeCursor(cursor)
    } catch (error: unknown) {
      this.report(`turn cursor read failed for ${sourceSessionId}: ${describeError(error)}`, { sourceSessionId })
      return { turn: 0, seq: 0 }
    }
  }

  /** Resolve one source title without failing the delivery. */
  private async title(sessionId: string): Promise<string | undefined> {
    try {
      const title = await this.options.titleOf?.(sessionId)
      return title === undefined || title.trim() === '' ? undefined : title
    } catch (error: unknown) {
      this.report(`turn title read failed for ${sessionId}: ${describeError(error)}`, { sessionId })
      return undefined
    }
  }

  /** Persist a record before publishing it in memory. */
  private async persist(record: TurnSubscriptionRecord): Promise<void> {
    await this.options.store.put(copyRecord(record))
    this.records.set(record.id, copyRecord(record))
  }

  /** Remove a record durably, then in memory. */
  private async remove(id: string): Promise<void> {
    await this.options.store.remove(id)
    this.records.delete(id)
  }

  /** Advance one source cursor after a handled boundary. */
  private async advance(record: TurnSubscriptionRecord, input: TurnEndInput): Promise<void> {
    const now = this.now()
    const next: TurnSubscriptionRecord = {
      ...record,
      sources: record.sources.map(source => source.sessionId === input.sourceSessionId
        ? { sessionId: source.sessionId, cursor: { turn: input.turn, seq: input.seq } }
        : source),
      updatedAt: now,
    }
    await this.persist(next)
  }

  /** Resolve one subscription owned by the caller or raise a stable refusal. */
  private requireOwned(subscriberSessionId: string, subscriptionId: string): TurnSubscriptionRecord {
    const record = this.records.get(subscriptionId)
    if (record === undefined || record.subscriberSessionId !== subscriberSessionId) {
      throw this.unknownSubscription(subscriberSessionId, subscriptionId)
    }
    return record
  }

  private unknownSubscription(subscriberSessionId: string, subscriptionId: string): TurnSubscriptionError {
    return new TurnSubscriptionError('TURN_UNKNOWN', `turn subscription ${JSON.stringify(subscriptionId)} does not belong to session ${JSON.stringify(subscriberSessionId)}`, {
      subscriberSessionId, subscriptionId,
    })
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private report(message: string, details?: Readonly<Record<string, unknown>>): void {
    this.options.onError?.(message, details)
  }
}

/** Build one delivery outcome row. */
function outcome(
  record: TurnSubscriptionRecord,
  input: TurnEndInput,
  delivered: number,
  duplicates: number,
  skipped: boolean,
  detail?: string,
): TurnDeliveryOutcome {
  return {
    subscriptionId: record.id,
    sourceSessionId: input.sourceSessionId,
    turn: input.turn,
    delivered,
    duplicates,
    skipped,
    ...(detail === undefined ? {} : { detail }),
  }
}

/** Validate one operator-facing subscription name. */
function normalizeSubscriptionName(value: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TurnSubscriptionError('TURN_INVALID', 'a turn subscription name must be a non-empty string')
  }
  return value.trim()
}

/** Validate and deduplicate requested sources. */
function normalizeSources(sourceSessionIds: readonly string[], subscriberSessionId: string): string[] {
  if (!Array.isArray(sourceSessionIds) || sourceSessionIds.length === 0) {
    throw new TurnSubscriptionError('TURN_INVALID', 'turn_subscribe needs at least one source session')
  }
  const unique: string[] = []
  for (const value of sourceSessionIds) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new TurnSubscriptionError('TURN_INVALID', 'every source session id must be a non-empty string')
    }
    const sessionId = value.trim()
    if (sessionId === subscriberSessionId) {
      throw new TurnSubscriptionError('TURN_INVALID', 'a session cannot subscribe to its own turns', { subscriberSessionId })
    }
    if (!unique.includes(sessionId)) unique.push(sessionId)
  }
  return unique
}

/** Normalize one reader cursor. */
function normalizeCursor(cursor: TurnCursor | undefined): TurnCursor {
  if (cursor === undefined) return { turn: 0, seq: 0 }
  if (!Number.isSafeInteger(cursor.turn) || cursor.turn < 0
    || !Number.isSafeInteger(cursor.seq) || cursor.seq < 0) {
    throw new TurnSubscriptionError('TURN_READ_FAILED', 'a turn cursor must contain non-negative integers')
  }
  return { turn: cursor.turn, seq: cursor.seq }
}

/** Detached copy of one persisted record. */
function copyRecord(record: TurnSubscriptionRecord): TurnSubscriptionRecord {
  return {
    ...record,
    sources: record.sources.map(source => ({ sessionId: source.sessionId, cursor: { ...source.cursor } })),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Turn number carried by one `turn/start` or `turn/end` body. */
function turnOf(event: TurnLogEvent): number | undefined {
  if (!isRecord(event.data)) return undefined
  const turn = event.data['turn']
  return typeof turn === 'number' && Number.isSafeInteger(turn) ? turn : undefined
}

/** Reason carried by one `turn/end` body. */
function turnReason(data: unknown): TurnEndReason {
  if (!isRecord(data)) return 'other'
  const reason = data['reason']
  if (!isRecord(reason)) return 'other'
  const kind = reason['kind']
  return kind === 'completed' || kind === 'aborted' || kind === 'error'
    || kind === 'blocked' || kind === 'forked'
    ? kind
    : 'other'
}

/** `user/message` sources that carry system prompt text and are not turn input. */
const SYSTEM_CONTEXT_SOURCES: ReadonlySet<string> = new Set([
  'agent-instructions',
  'runtime-context',
  'time-context',
  'skill-catalog',
  'system-prompt',
  'elysia-prompt-change',
  'workspace',
])

/** Whether one `user/message` body is a system prompt fragment. */
function isSystemContextMessage(data: unknown): boolean {
  if (!isRecord(data)) return false
  const message = isRecord(data['message']) ? data['message'] : data
  if (!isRecord(message['source'])) return false
  const kind = message['source']['kind']
  return typeof kind === 'string' && SYSTEM_CONTEXT_SOURCES.has(kind)
}

/** Label one user message by its source channel. */
function userSource(data: unknown): string {
  if (!isRecord(data)) return 'user'
  const message = isRecord(data['message']) ? data['message'] : data
  if (!isRecord(message['source'])) return 'user'
  const kind = message['source']['kind']
  return typeof kind === 'string' && kind !== 'user' ? `user:${kind}` : 'user'
}

/** Join the text blocks of one message body. */
function messageText(data: unknown): string {
  if (!isRecord(data)) return ''
  // A live Session event carries `{turn, step, message: {content}}`; some
  // reduced fixtures expose `content` directly. Accept both shapes.
  const message = isRecord(data['message']) ? data['message'] : data
  const content = message['content']
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (!isRecord(block) || block['type'] !== 'text' || typeof block['text'] !== 'string') continue
    const text = block['text'].trim()
    if (text !== '') parts.push(text)
  }
  return parts.join('\n').trim()
}