/**
 * Wire types of the session-group board. Types only: both the Host projector
 * and the browser half import this module, so a field rename cannot drift
 * between the two programs. Every value is JSON-serializable.
 *
 * @module @elysium/daybreak-sentinel/group-board-types
 */

import type { DeliveryMode, GroupOption, SessionGroup, SessionInfo } from './types.ts'

/** JSON value accepted by a board entry's raw detail payload. */
export type GroupBoardJson =
  | null
  | boolean
  | number
  | string
  | readonly GroupBoardJson[]
  | { readonly [key: string]: GroupBoardJson }

/** One session identity shown as a board peer. */
export interface GroupBoardPeer {
  /** Session id. */
  readonly sessionId: string
  /** Durable display title, when known. */
  readonly title?: string
}

/** How one board entry can be re-read for its full detail. */
export type GroupBoardDetailRef =
  | { readonly kind: 'session-event'; readonly sessionId: string; readonly seq: number }
  | {
    readonly kind: 'definition'
    readonly sessionId: string
    readonly definitionKind: 'timer' | 'absence' | 'rule'
    readonly definitionId: string
  }
  | { readonly kind: 'event-log'; readonly sessionId: string; readonly eventId: string }

/** One visible dynamic in a session column. */
export type GroupBoardEntryKind =
  | 'human-input'
  | 'external-input'
  | 'cross-session-input'
  | 'turn-input'
  | 'time-event'
  | 'trigger-event'
  | 'system-input'
  | 'assistant-output'
  | 'session-send'
  | 'session-create'
  | 'definition-create'
  | 'turn-end'
  | 'event-created'

/** One dynamic row in a session column. */
export interface GroupBoardEntry {
  /** Stable identity within the board snapshot. */
  readonly id: string
  /** Session column that owns the row. */
  readonly sessionId: string
  /** Epoch milliseconds of the underlying event. */
  readonly at: number
  /** Semantic row kind; the browser owns the localized label. */
  readonly kind: GroupBoardEntryKind
  /** Short visible text for the collapsed row. */
  readonly preview: string
  /** Sender of an inbound event or creator of a definition. */
  readonly source?: GroupBoardPeer
  /** Every sender merged into this queue input. */
  readonly sources?: readonly GroupBoardPeer[]
  /** Targets of a session send or a cross-session definition creation. */
  readonly targets?: readonly GroupBoardPeer[]
  /** Delivery or tool-result state. */
  readonly status?: 'ok' | 'pending' | 'failed'
  /** Exact source used by the detail drawer. */
  readonly detailRef: GroupBoardDetailRef
}

/** One rendered data-flow edge between two entries. */
export type GroupBoardFlowKind = 'session-send' | 'turn' | 'event-create' | 'session-create'

/** One entry-to-entry data-flow edge. */
export interface GroupBoardFlow {
  /** Stable identity within the board snapshot. */
  readonly id: string
  /** Semantic edge family. */
  readonly kind: GroupBoardFlowKind
  /** Source session column. */
  readonly fromSessionId: string
  /** Target session column. */
  readonly toSessionId: string
  /** Source entry anchor. */
  readonly fromEntryId: string
  /** Target entry anchor. */
  readonly toEntryId: string
  /** Epoch milliseconds of the flow. */
  readonly at: number
  /** False when the originating action failed. */
  readonly ok?: boolean
}

/** A time-based definition shown at the bottom of one column. */
export interface GroupBoardSchedule {
  /** Stable definition id. */
  readonly id: string
  /** Definition family. */
  readonly kind: 'timer' | 'rule' | 'absence'
  /** Operator-facing name. */
  readonly name: string
  /** Next due time, when one is known. */
  readonly dueAt?: number
  /** Compact schedule text rendered by the Host. */
  readonly scheduleText: string
  /** Short content preview. */
  readonly contentPreview?: string
  /** Whether the definition is enabled. */
  readonly enabled: boolean
}

/** One enabled trigger subscription shown in the expanded event drawer. */
export interface GroupBoardTriggerSubscription {
  /** Stable definition or subscription id. */
  readonly id: string
  /** Subscription family. */
  readonly kind: 'context' | 'rule' | 'turn'
  /** Operator-facing name. */
  readonly name: string
  /** One-line description, when available. */
  readonly description?: string
  /** Stored delivery path. */
  readonly delivery?: DeliveryMode
  /** Whether arrival wakes the session. */
  readonly wake?: boolean
  /** The subscription is enabled. */
  readonly enabled: boolean
  /** Source sessions of a turn or rule subscription. */
  readonly sources?: readonly GroupBoardPeer[]
}

/** One received trigger event shown as the column's last-trigger summary. */
export interface GroupBoardTrigger {
  /** Stable event id. */
  readonly id: string
  /** Context kind. */
  readonly kind: string
  /** Display name of the kind. */
  readonly name: string
  /** One-line summary. */
  readonly summary: string
  /** Epoch milliseconds of the receipt. */
  readonly at: number
  /** Sender, when the trigger came from another session. */
  readonly source?: GroupBoardPeer
  /** Delivery state. */
  readonly status?: 'ok' | 'failed'
}

/** One session column of the board. */
export interface GroupBoardColumn {
  /** Session represented by this column. */
  readonly sessionId: string
  /** Durable display title. */
  readonly title: string
  /** Whether the session currently runs an Agent turn. */
  readonly running: boolean
  /** Latest activity timestamp used for left-to-right ordering. */
  readonly latestActivityAt: number
  /** Newest-first visible entries. */
  readonly entries: readonly GroupBoardEntry[]
  /** Whether older entries remain available. */
  readonly hasMore: boolean
  /** Subscription and backlog summary shown in the column header. */
  readonly context?: { readonly subscribed: number; readonly backlog: number }
  /** Next upcoming time-based definition, when one exists. */
  readonly nextTimeEvent?: GroupBoardSchedule
  /** Last received trigger event, when one exists. */
  readonly lastTriggerEvent?: GroupBoardTrigger
  /** Enabled trigger subscriptions in the expanded drawer. */
  readonly triggerEvents: readonly GroupBoardTriggerSubscription[]
  /** Enabled time-based definitions in the expanded drawer. */
  readonly timeEvents: readonly GroupBoardSchedule[]
}

/** Complete read-only board snapshot for one group. */
export interface GroupBoardSnapshot {
  /** Every group offered by the group selector. */
  readonly groups: readonly GroupOption[]
  /** Currently selected group; absent when no group exists. */
  readonly group?: SessionGroup
  /** One column per group member, newest activity first. */
  readonly columns: readonly GroupBoardColumn[]
  /** Entry-to-entry data-flow edges. */
  readonly flows: readonly GroupBoardFlow[]
  /** Monotonic revision advanced by any activity or group mutation. */
  readonly revision: number
  /** Host clock used for relative times and countdowns. */
  readonly serverNow: number
}

/** One older page of entries loaded from a single column. */
export interface GroupBoardColumnPage {
  /** Session column the page belongs to. */
  readonly sessionId: string
  /** Older entries, newest first within the page. */
  readonly entries: readonly GroupBoardEntry[]
  /** Whether even older entries remain. */
  readonly hasMore: boolean
  /** Cursor for the next older page; absent when exhausted. */
  readonly next?: string
}

/** Candidate sessions available to the add-member dialog. */
export interface GroupBoardCandidates {
  /** Group receiving the members. */
  readonly groupId: string
  /** Known sessions outside the group, with their current group metadata. */
  readonly sessions: readonly SessionInfo[]
}

/** Full detail of one board entry. */
export interface GroupBoardEntryDetail {
  /** The entry the detail belongs to. */
  readonly entry: GroupBoardEntry
  /** Full visible text, when the entry carries text. */
  readonly text?: string
  /** Raw event or definition body, when available. */
  readonly raw?: GroupBoardJson
}
