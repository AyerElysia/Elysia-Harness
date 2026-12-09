/**
 * Wire and persistence types of the daybreak sentinel.
 *
 * Types only: no runtime code, so the browser half can import this module
 * without pulling Host dependencies, and every value here is JSON-serializable
 * because it crosses the Remote channel or is written to the state document.
 * Registration-only fields may carry callbacks; those never reach the wire.
 *
 * @module @elysium/daybreak-sentinel/types
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { TurnSubscriptionRecord, TurnWatcherView } from './turn-subscriptions.ts'

/** Map key of the session scope in the Host's per-session records. */
export type ScopeKey = string

/** How one delivery enters the target session. */
export type DeliveryMode = 'direct' | 'queue'

/** Input for one named event subscription. */
export interface EventSubscriptionDraft {
  /** Event kind this subscription watches. */
  readonly kind: string
  /** Operator-facing name. */
  readonly name: string
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** True wakes the subscriber when the event arrives. */
  readonly wake?: boolean
  /** Source-defined parameters for an external context kind. */
  readonly params?: EventParameterValues
}

/** Partial change to one named event subscription. */
export interface EventSubscriptionPatch {
  readonly name?: string
  readonly delivery?: DeliveryMode
  readonly wake?: boolean
  readonly enabled?: boolean
  readonly params?: EventParameterValues
}

/** One event subscription, shared by external kinds, turn messages, and rule events. */
export interface EventSubscriptionRecord {
  /** Stable subscription identity. */
  readonly id: string
  /** Session that receives the deliveries. */
  readonly subscriberSessionId: string
  /** Event kind this subscription watches. */
  readonly kind: string
  /** Operator-facing name; several subscriptions may watch one kind. */
  readonly name?: string
  /** False pauses delivery without removing the record. */
  readonly enabled: boolean
  /** True wakes the subscriber when the event arrives. */
  readonly wake: boolean
  /** Delivery path for this subscription. */
  readonly delivery?: DeliveryMode
  /** Source-defined subscription parameters. */
  readonly params?: EventParameterValues
  /** Rule definition whose generated event is subscribed, for rule-event kinds. */
  readonly ruleId?: string
  /** ElyH session group both ends must still share, for turn subscriptions. */
  readonly groupId?: string
  /** Watched turn sources and their cursors, for turn-message subscriptions. */
  readonly sources?: readonly EventSourceCursor[]
  /** Creation time in epoch milliseconds. */
  readonly createdAt: number
  /** Last change in epoch milliseconds. */
  readonly updatedAt: number
}

/** One watched turn source and its cursor inside a generic subscription record. */
export interface EventSourceCursor {
  readonly sessionId: string
  readonly cursor: { readonly turn: number; readonly seq: number }
}

/**
 * What one session sees of a registered context kind.
 *
 * `enabledBy` is keyed by session id so the snapshot stays useful to a Host
 * that renders more than one session later; the current Remote API asks for
 * exactly one.
 */
export interface ContextEntry {
  /** Event kind, such as `app.message`. */
  readonly kind: string
  /** Chinese display name supplied by the provider. */
  readonly nameZh: string
  /** One line describing what the kind carries. */
  readonly description: string
  /** Age ceiling for an undelivered event of this kind. */
  readonly ttlMs: number
  /** Events of this kind already queued for the session. */
  readonly backlog: number
  /** Subscription state for the session; a missing key means off. */
  readonly enabledBy: Readonly<Record<ScopeKey, boolean>>
  /** Source-defined subscription parameters, when the provider declared any. */
  readonly parameters?: readonly EventParameterSchema[]
  /** Stored parameter values for this session. */
  readonly params?: EventParameterValues
  /** Delivery path stored on this session's subscription; omitted means the Host default. */
  readonly delivery?: DeliveryMode
  /** Independent named subscriptions this session has for the kind. */
  readonly contextSubscriptions?: readonly EventSubscriptionRecord[]
  /** True when the subscription comes from a future-session rule rather than an explicit switch. */
  readonly subscribed?: boolean
}

/** How one context event ended up. */
export type EventOutcome = 'published' | 'delivered' | 'consumed' | 'failed' | 'dropped'

/** One row of the session's recent context-event log. */
export interface EventLogEntry {
  /** Stable row identity; one publication or delivery step can produce several rows. */
  readonly id: string
  /** Event id the row belongs to, when the row names one publication. */
  readonly eventId?: string
  /** Event kind the entry was published as. */
  readonly kind: string
  /** Producer id of the event, for attribution. */
  readonly source?: string
  /** Structured provenance of the event, when the publisher supplied one. */
  readonly origin?: ContextOrigin
  /** One-line publication summary, when the row belongs to one event. */
  readonly summary?: string
  /** Causation chain link, when the publisher supplied one. */
  readonly causationId?: string
  /** What happened to it. */
  readonly outcome: EventOutcome
  /** Epoch milliseconds of the outcome. */
  readonly at: number
  /** Host explanation: a failure reason, a dedupe or TTL drop, or the target count. */
  readonly detail?: string
}

/** Turn-subscription panel data for one session and its group. */
export interface TurnListSnapshot {
  readonly subscriptions: readonly TurnSubscriptionRecord[]
  readonly watchers: readonly TurnWatcherView[]
  readonly members: readonly SessionInfo[]
}

/** What `daybreakSentinel/list` answers for one session. */
export interface ContextSnapshot {
  /** Registered kinds, with this session's subscription and backlog. */
  readonly contexts: readonly ContextEntry[]
  /** Recent context-event log, newest first. */
  readonly events: readonly EventLogEntry[]
  /** Custom event rules owned where the session is the owner. */
  readonly rules?: readonly EventRule[]
  /** Named subscriptions to events generated by this session's rules. */
  readonly ruleSubscriptions?: readonly RuleSubscriptionRecord[]
}

/** Publisher-side restriction on the sessions one event may reach. */
export interface ContextVisibility {
  /** Allowed session ids; omission allows every subscribed session. */
  readonly sessionIds?: readonly string[]
}

/**
 * Structured provenance of one publication.
 *
 * `source` stays the compatibility producer id; `origin` carries the
 * optional channel/instance context a source plugin already knows. Neither
 * field filters delivery: a subscriber receives every event of a subscribed
 * kind that visibility allows, regardless of which source published it.
 */
export interface ContextOrigin {
  /** Plugin that produced the event. */
  readonly plugin: string
  /** Plugin instance, account, or connection identity. */
  readonly instance?: string
  /** Session the event originated from, when it describes a session event. */
  readonly sessionId?: string
  /** Channel identity, such as `qq`, `kook`, `feishu`, or `ayla`. */
  readonly channel?: string
  /** Conversation identity inside the channel. */
  readonly conversation?: string
}

/** One stored context event. */
export interface ContextEvent {
  /** Stable event identity. */
  readonly id: string
  /** Registered kind. */
  readonly kind: string
  /** Producer identity, for the event log. */
  readonly source: string
  /** Structured provenance, when the publisher supplied one. */
  readonly origin?: ContextOrigin
  /** One line shown to the model and in the panel. */
  readonly summary: string
  /** Structured body. JSON-serializable and bounded by `maxBytes`. */
  readonly params?: unknown
  /**
   * Compatibility alias for {@link ContextEvent.params}.
   * @deprecated Use `params`; kept so existing providers keep working.
   */
  readonly payload?: unknown
  /** Source-admitted content blocks injected into the snapshot message. */
  readonly content?: readonly ContentBlock[]
  /** Hard upper bound the publisher places on the target set. */
  readonly visibility: ContextVisibility
  /** True opens a turn after the batch window; false waits for the next step. */
  readonly active: boolean
  /** Suppresses a repeat of the same key within the event's TTL. */
  readonly dedupeKey: string
  /** Age after which an undelivered event is dropped. */
  readonly ttlMs?: number
  /** Per-event size ceiling; an oversized event is refused, not truncated. */
  readonly maxBytes?: number
  /** Event that caused this one, for causal chains. */
  readonly causationId?: string
  /** Publication time in milliseconds since the epoch. */
  readonly createdAt: number
}

/** What a provider submits to `publish()`. */
export interface ContextEventInput {
  /** Caller-chosen identity, for idempotent republishing. */
  readonly id?: string
  /** Registered kind; an unregistered kind is refused. */
  readonly kind: string
  /** Producer identity. */
  readonly source: string
  /** Structured provenance; metadata only, never a delivery filter. */
  readonly origin?: ContextOrigin
  /** One line shown to the model and in the panel. */
  readonly summary: string
  /** Structured, JSON-serializable body. */
  readonly params?: unknown
  /**
   * Compatibility alias for {@link ContextEventInput.params}.
   * @deprecated Use `params`; kept so existing providers keep working.
   */
  readonly payload?: unknown
  /** Source-admitted content blocks injected into the snapshot message. */
  readonly content?: readonly ContentBlock[]
  /** Publisher-side restriction; defaults to no restriction. */
  readonly visibility?: ContextVisibility
  /** Defaults to the kind's `activeByDefault`. */
  readonly active?: boolean
  /** Dedupe key; defaults to the event id. */
  readonly dedupeKey?: string
  /** Age after which an undelivered event is dropped. */
  readonly ttlMs?: number
  /** Per-event size ceiling. */
  readonly maxBytes?: number
  /** Event that caused this one, for causal chains. */
  readonly causationId?: string
  /** Publication time; defaults to now. */
  readonly createdAt?: number
}

/** Delivery accounting for one publication. */
export interface PublishReceipt {
  /** Identity of the published event. */
  readonly eventId: string
  /** Sessions whose queue accepted the event. */
  readonly delivered: number
  /** Sessions excluded by subscription, visibility, or dedupe. */
  readonly suppressed: number
  /** Sessions whose enqueue failed. */
  readonly failed: number
}

/** One value option a source plugin offers for an enum-style subscription parameter. */
export interface EventParameterOption {
  /** Stored value. */
  readonly value: string
  /** Chinese label. */
  readonly labelZh: string
  /** Optional English label. */
  readonly labelEn?: string
}

/** Kinds of values a source plugin's subscription parameter accepts. */
export type EventParameterType = 'session' | 'source' | 'enum' | 'boolean' | 'number' | 'string'

/**
 * One source-defined subscription parameter schema.
 *
 * DaybreakSentinel renders and stores the values; the source plugin interprets
 * them. It never turns these parameters into a generic delivery filter.
 */
export interface EventParameterSchema {
  /** Stable key inside the kind's parameter object. */
  readonly key: string
  /** Chinese label rendered by the panel. */
  readonly labelZh: string
  /** Optional English label. */
  readonly labelEn?: string
  /** Value kind. */
  readonly type: EventParameterType
  /** Whether a non-empty array is expected. */
  readonly multiple?: boolean
  /** Whether the value may select every current session. */
  readonly allowAll?: boolean
  /** Whether the value may cover sessions created later. */
  readonly allowFuture?: boolean
  /** Allowed values for `enum`. */
  readonly options?: readonly EventParameterOption[]
  /** One line explaining how the source plugin interprets the parameter. */
  readonly description?: string
}

/**
 * A parameter declaration at registration time. `optionsProvider` is a Host
 * callback that fills `options` per session; it never crosses the Remote
 * channel.
 */
export interface EventParameterRegistration extends EventParameterSchema {
  /**
   * Supply the current options for one session.
   * @param sessionId - session whose panel is rendered.
   * @returns the options the panel offers.
   */
  readonly optionsProvider?: (sessionId: string) => readonly EventParameterOption[]
}

/** Stored parameter values keyed by schema key. */
export type EventParameterValues = Readonly<Record<string, unknown>>

/** One provider's declaration of a publishable kind. */
export interface ContextKindRegistration {
  /** Kind name, `<plugin>.<event>`. */
  readonly kind: string
  /** Required Chinese display name. */
  readonly nameZh: string
  /** One line describing what the event carries. */
  readonly description: string
  /** Whether publications default to opening a turn; false is the safe default. */
  readonly activeByDefault?: boolean
  /** Default age ceiling for undelivered events. */
  readonly ttlMs?: number
  /** Default per-event size ceiling. */
  readonly maxBytes?: number
  /** Default undelivered events retained per session. */
  readonly maxQueueDepth?: number
  /** Source-defined subscription parameter schema. */
  readonly parameters?: readonly EventParameterRegistration[]
}

/** One kind resolved against the Host's traffic defaults. */
export interface ResolvedContextKind {
  readonly kind: string
  readonly nameZh: string
  readonly description: string
  readonly activeByDefault: boolean
  readonly ttlMs: number
  readonly maxBytes: number
  readonly maxQueueDepth: number
  readonly parameters: readonly EventParameterRegistration[]
}

/** Undelivered events and delivery cursors of one session. */
export interface QueueRecord {
  /** Undelivered events, oldest first. */
  readonly events: readonly ContextEvent[]
  /** Recently consumed event ids, bounded. */
  readonly consumed: readonly string[]
  /** Dedupe token to the publication time that set it. */
  readonly dedupe: Readonly<Record<string, number>>
}

/** One session's gate state. */
export interface SessionRecord {
  /** Context kind to explicit subscription on/off. */
  readonly contexts: Readonly<Record<string, boolean>>
  /** Recent context-event log, newest first. */
  readonly events: readonly EventLogEntry[]
  /** Source-defined subscription parameter values keyed by kind. */
  readonly params?: Readonly<Record<string, EventParameterValues>>
  /** Per-kind delivery paths selected for this session's subscriptions. */
  readonly deliveries?: Readonly<Record<string, DeliveryMode>>
  /** Independent subscriptions to external context kinds. */
  readonly contextSubscriptions?: readonly EventSubscriptionRecord[]
  /** Session that created this session through DaybreakSentinel, when known. */
  readonly createdBySessionId?: string
  /** First time this session was observed by the gate; future rules compare against it. */
  readonly firstSeenAt?: number
}

/** A rule that subscribes every session observed after its creation. */
export interface FutureSubscription {
  /** Stable rule identity. */
  readonly id: string
  /** Kind the future sessions subscribe. */
  readonly kind: string
  /** Source-defined parameter values applied to the future subscription. */
  readonly params: EventParameterValues
  /** Creation time; only sessions first seen later are matched. */
  readonly createdAt: number
  /** Group scope; omitted means globally future-scoped (legacy). */
  readonly groupId?: string
}

/** Absolute, relative, recurring, or second-interval firing rule. */
export type TimerSchedule =
  | { readonly kind: 'once'; readonly at: number }
  | { readonly kind: 'after'; readonly afterMs: number }
  | { readonly kind: 'rrule'; readonly rrule: string; readonly timeZone?: string }
  | { readonly kind: 'seconds'; readonly everySeconds: number }

/**
 * Deferred removal of a definition that reached `maxFires` with `autoDelete`.
 * The final event stays queued until it is consumed; only then does the
 * definition disappear. `deadlineAt` is the TTL fallback that retires the
 * definition when the event can never be consumed.
 */
export interface PendingRetire {
  /** Event id whose settlement retires the definition. */
  readonly eventId: string
  /** Instant after which the TTL fallback may retire the definition. */
  readonly deadlineAt: number
}

/** One per-session timer. */
export interface TimerInstance {
  /** Stable identity. */
  readonly id: string
  /** Session that owns the timer and receives its injections. */
  readonly ownerSessionId: string
  /** Session that requested creation; differs from the owner for a cross-session target. */
  readonly createdBySessionId?: string
  /** Preset the timer was adopted from, when any. */
  readonly presetId?: string
  /** Operator-facing name. */
  readonly name: string
  /** Firing schedule. */
  readonly schedule: TimerSchedule
  /** Text injected into the owner on fire. */
  readonly content: string
  /** True opens a turn after the batch window. */
  readonly wake: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** Schedule anchor fixed when the schedule was created or last replaced. */
  readonly anchorAt: number
  /** False pauses firing without losing the schedule. */
  readonly enabled: boolean
  /** Next absolute due time, or null when the schedule is exhausted. */
  readonly nextDueAt: number | null
  /** Last firing time. */
  readonly lastFiredAt?: number
  /** Number of completed firings. */
  readonly firedCount: number
  /** Number of missed rounds collapsed into one firing at restart. */
  readonly missedCount?: number
  /** Last scheduling failure, if any. */
  readonly lastError?: string
  /** Creation time. */
  readonly createdAt: number
  /** Last definition change. */
  readonly updatedAt: number
  /** Optional expiry; no firing happens after it. */
  readonly expiresAt?: number
  /** Searchable cleanup tag. */
  readonly tag?: string
  /** Maximum firings; 0 means unlimited. */
  readonly maxFires?: number
  /** Remove the definition after `maxFires` when true. */
  readonly autoDelete?: boolean
  /** Set after the final firing; the definition is removed once its event settles. */
  readonly pendingRetire?: PendingRetire
}

/** A reusable timer template; adoption creates an independent instance. */
export interface TimerPreset {
  /** Stable identity. */
  readonly id: string
  /** Session that created the template. */
  readonly ownerSessionId: string
  /** Session that requested creation; normally the owner. */
  readonly createdBySessionId?: string
  /** Operator-facing name. */
  readonly name: string
  /** Template schedule. */
  readonly schedule: TimerSchedule
  /** Template content. */
  readonly content: string
  /** Default wake flag of an adopted instance. */
  readonly wake: boolean
  /** Default delivery path of an adopted instance; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** Creation time. */
  readonly createdAt: number
  /** Last template change; adopted instances are unaffected. */
  readonly updatedAt?: number
  /** Searchable cleanup tag. */
  readonly tag?: string
}

/** A global quiet-period watcher owned by one session. */
export interface AbsenceTimer {
  /** Stable identity. */
  readonly id: string
  /** Session that receives the injection. */
  readonly ownerSessionId: string
  /** Session that requested creation; differs from the owner for a cross-session target. */
  readonly createdBySessionId?: string
  /** Optional operator-facing name. */
  readonly name?: string
  /** Watched kinds; a single `*` watches every kind. */
  readonly kinds: readonly string[]
  /** Quiet period in milliseconds. */
  readonly quietMs: number
  /** Latest time one watched kind was published, or the creation time baseline. */
  readonly lastSeenAt: number
  /** True after firing; a later watched publication re-arms it. */
  readonly fired: boolean
  /** False pauses the watcher. */
  readonly enabled: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** Creation time. */
  readonly createdAt: number
  /** Last update time. */
  readonly updatedAt: number
  /** Last firing time. */
  readonly lastFiredAt?: number
  /** Completed firings. */
  readonly firedCount?: number
  /** Searchable cleanup tag. */
  readonly tag?: string
  /** Maximum firings; 0 means unlimited. */
  readonly maxFires?: number
  /** Remove the watcher after `maxFires` when true. */
  readonly autoDelete?: boolean
  /** Set after the final firing; the watcher is removed once its event settles. */
  readonly pendingRetire?: PendingRetire
}

/** Input for one timer creation. */
export interface TimerDraft {
  /** Operator-facing name. */
  readonly name: string
  /** Text injected into the owner on fire. */
  readonly content: string
  /** True wakes the owner; false waits for the next step. */
  readonly wake?: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** Absolute ISO-8601 instant for a `once` timer. */
  readonly at?: string
  /** Relative seconds for a `after` timer. */
  readonly afterSeconds?: number
  /** Two-line DTSTART/RRULE expression, or a bare RRULE line. */
  readonly rrule?: string
  /** IANA zone used when `rrule` omits DTSTART. */
  readonly timeZone?: string
  /** Interval seconds for a `seconds` timer. */
  readonly everySeconds?: number
  /** Optional expire instant. */
  readonly expiresAt?: string
  /** Searchable cleanup tag. */
  readonly tag?: string
  /** Maximum firings; 0 means unlimited. */
  readonly maxFires?: number
  /** Delete the timer after `maxFires`. */
  readonly autoDelete?: boolean
  /** Target session; defaults to the caller, must share its group. */
  readonly targetSession?: string
}

/** Partial timer change; a schedule field replaces the whole schedule. */
export interface TimerPatch {
  readonly name?: string
  readonly content?: string
  readonly wake?: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  readonly enabled?: boolean
  readonly at?: string
  readonly afterSeconds?: number
  readonly rrule?: string
  readonly timeZone?: string
  readonly everySeconds?: number
  readonly expiresAt?: string | null
  readonly tag?: string | null
  readonly maxFires?: number
  readonly autoDelete?: boolean
}

/** Input for one absence watcher. */
export interface AbsenceDraft {
  /** Optional operator-facing name. */
  readonly name?: string
  /** Watched kinds; a single `*` watches every kind. */
  readonly kinds: readonly string[]
  /** Quiet period in milliseconds. */
  readonly quietMs: number
  /** Searchable cleanup tag. */
  readonly tag?: string
  /** Maximum firings; 0 means unlimited. */
  readonly maxFires?: number
  /** Delete the watcher after `maxFires`. */
  readonly autoDelete?: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** Target session; defaults to the caller, must share its group. */
  readonly targetSession?: string
}

/** Partial absence change. */
export interface AbsencePatch {
  readonly name?: string
  readonly kinds?: readonly string[]
  readonly quietMs?: number
  readonly enabled?: boolean
  readonly tag?: string | null
  readonly maxFires?: number
  readonly autoDelete?: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
}

/** Internal DSH events a rule may observe. Raw payloads are never exposed to subscribers. */
export type InternalEventName =
  | 'session/event'
  | 'tool/call'
  | 'tool/result'
  | 'turn/start'
  | 'turn/end'
  | 'job/registered'
  | 'job/settled'
  | 'subagent/start'
  | 'subagent/end'

/** One declarative condition evaluated against the trigger context. */
export interface RuleCondition {
  /** Dot path into the trigger context, such as `params.messageId` or `toolName`. */
  readonly field: string
  /** Comparison to perform. */
  readonly op: 'eq' | 'neq' | 'contains' | 'matches' | 'gt' | 'lt' | 'exists'
  /** Right-hand side; absent for `exists`. */
  readonly value?: unknown
}

/** An isolated script used as an extra rule condition. */
export interface RuleScript {
  /** Async function body; its return value is the condition, and a throw means no fire. */
  readonly source: string
  /** Hard wall-clock budget; defaults to 1500 ms. */
  readonly timeoutMs?: number
  /** Worker heap ceiling; defaults to 16 MB. */
  readonly memoryMb?: number
}

/** One custom-event rule trigger. */
export type RuleTrigger =
  | { readonly kind: 'time'; readonly schedule: TimerSchedule }
  | { readonly kind: 'absence'; readonly kinds: readonly string[]; readonly quietMs: number }
  | { readonly kind: 'internal'; readonly event: InternalEventName }
  | {
    readonly kind: 'http-poll'
    readonly url: string
    readonly intervalMs: number
    /** Dot path selecting the JSON value that becomes `params`. */
    readonly jsonPath?: string
  }
  | { readonly kind: 'webhook' }
  | {
    readonly kind: 'composite'
    readonly op: 'all' | 'any' | 'not' | 'sequence'
    readonly triggers: readonly RuleTrigger[]
    /** Satisfaction window for `all` and `sequence`; defaults to 60000 ms. */
    readonly windowMs?: number
  }

/** One stored custom-event rule. */
export interface EventRule {
  /** Stable identity. */
  readonly id: string
  /** Session that owns the rule and its generated events. */
  readonly ownerSessionId: string
  /** Session that requested creation; differs from the owner for a cross-session target. */
  readonly createdBySessionId?: string
  /** Operator-facing name. */
  readonly name: string
  /** Firing trigger. */
  readonly trigger: RuleTrigger
  /** Conditions ANDed before firing. */
  readonly where: readonly RuleCondition[]
  /** Content template; `{{path}}` is replaced from the trigger context. */
  readonly contentTemplate: string
  /** Optional isolated script condition. */
  readonly script?: RuleScript
  /** True wakes the owner; false waits for the next step. */
  readonly wake: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** Publisher-side restriction of the generated event. */
  readonly visibility: ContextVisibility
  /** Minimum time between two firings. */
  readonly cooldownMs: number
  /** Maximum number of firings; 0 means unlimited. */
  readonly maxFires: number
  /** Remove the rule after `maxFires` when true. */
  readonly autoDelete?: boolean
  /** Subscribe the owner to the generated kind automatically; defaults to true. */
  readonly autoSubscribe?: boolean
  /** Searchable cleanup tag. */
  readonly tag?: string
  /** Optional expiry instant. */
  readonly expiresAt?: number
  /** False pauses the rule without losing it. */
  readonly enabled: boolean
  /** SHA-256 of the webhook secret; the secret itself is never stored. */
  readonly webhookTokenHash?: string
  /** Number of completed firings. */
  readonly fireCount: number
  /** Last firing time. */
  readonly lastFiredAt?: number
  /** Last evaluation/registration failure. */
  readonly lastError?: string
  /** Next due time for a time trigger. */
  readonly nextDueAt?: number
  /** Schedule anchor fixed when the trigger was created or last replaced. */
  readonly anchorAt?: number
  /** Time a one-shot time trigger completed, including a failed publication attempt. */
  readonly completedAt?: number
  /** Creation time. */
  readonly createdAt: number
  /** Last definition change. */
  readonly updatedAt: number
  /** Set after the final firing; the rule is removed once its event settles. */
  readonly pendingRetire?: PendingRetire
}

/** Input for one rule creation. */
export interface EventRuleDraft {
  readonly name: string
  readonly trigger: RuleTrigger
  readonly where?: readonly RuleCondition[]
  readonly contentTemplate: string
  readonly script?: RuleScript
  readonly wake?: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  readonly visibility?: ContextVisibility
  readonly cooldownMs?: number
  readonly maxFires?: number
  readonly autoDelete?: boolean
  readonly autoSubscribe?: boolean
  readonly tag?: string
  /** Target session; defaults to the caller, must share its group. */
  readonly targetSession?: string
  readonly expiresAt?: string
  /** Plain secret for a webhook rule; only its hash is stored. */
  readonly webhookSecret?: string
}

/** Partial rule change. */
export interface EventRulePatch {
  readonly name?: string
  readonly trigger?: RuleTrigger
  readonly where?: readonly RuleCondition[]
  readonly contentTemplate?: string
  readonly script?: RuleScript | null
  readonly wake?: boolean
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  readonly visibility?: ContextVisibility
  readonly cooldownMs?: number
  readonly maxFires?: number
  readonly autoDelete?: boolean
  readonly autoSubscribe?: boolean
  readonly tag?: string | null
  readonly expiresAt?: string | null
  readonly webhookSecret?: string
}

/** Input for one named subscription to a rule-generated event. */
export interface RuleSubscriptionDraft {
  /** Operator-facing name; multiple subscriptions may share one definition. */
  readonly name: string
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  /** True wakes the subscriber when the event arrives. */
  readonly wake?: boolean
}

/** Partial change to one named rule-event subscription. */
export interface RuleSubscriptionPatch {
  readonly name?: string
  readonly delivery?: DeliveryMode
  readonly wake?: boolean
  readonly enabled?: boolean
}

/** One named subscription to a custom rule's generated event. */
export interface RuleSubscriptionRecord extends EventSubscriptionRecord {
  /** Stable subscription identity. */
  readonly id: string
  /** Session that receives the generated events. */
  readonly subscriberSessionId: string
  /** Rule definition whose event is subscribed. */
  readonly ruleId: string
  /** Generated event kind. */
  readonly kind: string
  /** Operator-facing subscription name. */
  readonly name: string
  /** False pauses delivery without removing the subscription. */
  readonly enabled: boolean
  /** Delivery path selected for this subscription. */
  readonly delivery: DeliveryMode
  /** True wakes the subscriber when the event arrives. */
  readonly wake: boolean
  /** Creation time in epoch milliseconds. */
  readonly createdAt: number
  /** Last definition change in epoch milliseconds. */
  readonly updatedAt: number
}

/** What `daybreakSentinel/timers` answers for one session. */
export interface TimerSnapshot {
  /** Timers owned by the session. */
  readonly timers: readonly TimerInstance[]
  /** Every timer preset visible to the session. */
  readonly presets: readonly TimerPreset[]
  /** Absence watchers owned by the session. */
  readonly absences: readonly AbsenceTimer[]
  /** Server time the snapshot was built. */
  readonly now: number
  /** Persistent Host settings shown in the timer view. */
  readonly settings: GateSettings
}

/** What a rule test run reports. */
export interface RuleTestResult {
  /** Whether the trigger matched and conditions passed. */
  readonly matched: boolean
  /** Whether the rule would publish (cooldown, limits, and expiry included). */
  readonly fired: boolean
  /** Human-readable explanation. */
  readonly detail: string
  /** Rendered content the rule would publish. */
  readonly content?: string
}

/** One rule's evaluation context. Internal payloads stay Host-side; a rule only sees its declared fields. */
export interface RuleTriggerContext {
  /** Internal event name or `time`/`absence`/`http-poll`/`webhook`. */
  readonly event: string
  /** Session the trigger belongs to, when any. */
  readonly sessionId?: string
  /** Tool name for a tool event. */
  readonly toolName?: string
  /** Short publication summary of the internal event. */
  readonly summary?: string
  /** Structured body; bounded and JSON-serializable. */
  readonly params?: unknown
  /** Event kind for a session/event trigger. */
  readonly kind?: string
  /** Turn number for turn events. */
  readonly turn?: number
}

/** One ElyH session group; a session belongs to at most one. Groups are global and ownerless. */
export interface SessionGroup {
  readonly id: string
  readonly name: string
  readonly memberSessionIds: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
}

/** Session-group state. */
export interface GroupDocument {
  readonly groups: readonly SessionGroup[]
  /** Session id to group id. */
  readonly sessionGroup: Readonly<Record<string, string>>
}

/** Host-owned runtime settings that survive restarts. */
export interface GateSettings {
  /** UI-controlled delivery path for external context publications. */
  readonly publishDelivery?: DeliveryMode
  /** Hostnames the HTTP-poll trigger may reach; empty denies every URL. */
  readonly httpPollAllowedHosts: readonly string[]
  readonly updatedAt: number
}

/** One group plus its resolved members for the management page. */
export interface GroupSnapshot {
  readonly groups: readonly (SessionGroup & { readonly members: readonly SessionInfo[] })[]
  readonly sessionGroup: Readonly<Record<string, string>>
}

/** One joinable group identity shown by the new-conversation picker. */
export interface GroupOption {
  readonly id: string
  readonly name: string
}

/** New-conversation picker data: every group name and the caller's membership. */
export interface GroupPickerSnapshot {
  readonly options: readonly GroupOption[]
  readonly selectedGroupId?: string
}

/** One member shown by the session tools. */
export interface SessionInfo {
  readonly sessionId: string
  readonly title?: string
  readonly cwd?: string
  readonly running: boolean
  readonly blank: boolean
  readonly updatedAt: number
  readonly groupId?: string
  readonly groupName?: string
  /** Session that created this one through `session_create`, when known. */
  readonly createdBySessionId?: string
}

/**
 * Traceability envelope of one cross-session message.
 *
 * Every direct `session_send` and every `session_create.initialMessage`
 * carries one. `conversationId` is the root message id: a first message uses
 * its own `messageId`, and a reply inherits the root it answers. This makes a
 * thread independent of the session group and gives the model a stable key.
 */
export interface SessionMessageEnvelope {
  /** `turn` marks a completed-turn delivery; omitted for a direct send. */
  readonly kind?: 'turn'
  /** Session that sent the message. */
  readonly senderSessionId: string
  /** Sender title captured at send time, when readable. */
  readonly senderTitle?: string
  /** Session that receives the message. */
  readonly targetSessionId: string
  /** Stable per-target message identity. */
  readonly messageId: string
  /** Durable conversation identity shared by request and reply. */
  readonly conversationId: string
  /** `messageId` of the message this one answers, when it is a reply. */
  readonly replyTo?: string
}

/** Where one visible history message came from. */
export type SessionMessageSource = 'human' | 'assistant' | 'tool' | 'cross-session' | 'turn' | 'context'

/** One visible historical message. */
export interface SessionMessage {
  readonly seq: number
  readonly time: number
  readonly role: 'user' | 'assistant' | 'tool' | 'other'
  readonly text: string
  /** Human input vs a cross-session message vs a context injection. */
  readonly source?: SessionMessageSource
  /** Envelope of a cross-session message, when one produced this message. */
  readonly envelope?: SessionMessageEnvelope
}

/** Result of one direct cross-session send. */
export interface SessionSendResult {
  readonly sessionId: string
  readonly title?: string
  readonly accepted: boolean
  readonly error?: string
  /** Envelope identity of the delivered message, when accepted. */
  readonly messageId?: string
  /** Delivery path used for this target. */
  readonly delivery?: DeliveryMode
}

/** Result of one session creation. */
export interface SessionCreateResult {
  readonly sessionId: string
  readonly groupId?: string
  readonly agentPreset?: string
  readonly workspace?: string
  readonly provider?: string
  readonly model?: string
  readonly reasoningEffort?: string
  readonly title?: string
  /** Session that requested the creation. */
  readonly createdBySessionId?: string
  /** True when the required initial message was handed to the new session. */
  readonly initialMessageDelivered?: boolean
  readonly warnings?: readonly string[]
}

/** Definition kinds bulk cleanup may remove. */
export type ContextDefinitionKind = 'timer' | 'absence' | 'rule'

/** One timer/absence/rule visible through the unified context tools. */
export interface ContextDefinitionSummary {
  readonly id: string
  readonly kind: ContextDefinitionKind
  readonly name: string
  readonly enabled: boolean
  /** Human-readable state, including pending retirement when present. */
  readonly status: string
  /** One-line scheduling/trigger summary. */
  readonly summary: string
  readonly nextDueAt?: number
  readonly firedCount?: number
  readonly remainingFires?: number
  readonly tag?: string
  /** Delivery path; omitted means direct. */
  readonly delivery?: DeliveryMode
  readonly ownerSessionId: string
  readonly createdBySessionId?: string
}

/** Result of cancelling exactly one context definition. */
export interface ContextCancelResult {
  readonly kind: ContextDefinitionKind
  readonly id: string
  readonly ownerSessionId: string
}

export type CleanupKind = 'timer' | 'preset' | 'absence' | 'rule'

/** Cleanup selector. Empty filters remove nothing unless `testData` is true. */
export interface CleanupFilter {
  readonly kinds?: readonly CleanupKind[]
  readonly name?: string
  readonly tag?: string
  /** Remove definitions whose tag starts with `test`; explicit destructive clear. */
  readonly testData?: boolean
  /** Report the matches without mutating anything. */
  readonly dryRun?: boolean
}

/** One definition a cleanup run matched. */
export interface CleanupPreviewEntry {
  readonly id: string
  readonly name: string
  readonly tag?: string
  /** Session that owns the definition. */
  readonly ownerSessionId?: string
  /** Display title of the owning session, when readable. */
  readonly ownerTitle?: string
}

/** Definitions removed (or matched) by one cleanup call. */
export interface CleanupResult {
  readonly removed: Readonly<Record<CleanupKind, readonly string[]>>
  /** True when this call was a preview and changed nothing. */
  readonly dryRun?: boolean
  /** Matched definitions (names and ids) on a dry run. */
  readonly preview?: Readonly<Record<CleanupKind, readonly CleanupPreviewEntry[]>>
}

/** Read-only filter over the retained context-event log. */
export interface EventQueryFilter {
  /** Restrict to one session; must be inside the caller's session group. */
  readonly sessionId?: string
  /** Restrict to one event kind. */
  readonly kind?: string
  /** Restrict to one rule's generated kind. */
  readonly ruleId?: string
  /** Restrict to one outcome. */
  readonly outcome?: EventOutcome
  /** Only rows at or after this ISO instant. */
  readonly since?: string
  /** Only rows at or before this ISO instant. */
  readonly until?: string
  /** Maximum rows returned; defaults to 50. */
  readonly limit?: number
}

/** One log row with its owning session id. */
export interface EventQueryRow extends EventLogEntry {
  readonly sessionId: string
  /** Failure reason when the row is a failure. */
  readonly failureReason?: string
}

/** Result of one read-only log query. */
export interface EventQueryResult {
  readonly rows: readonly EventQueryRow[]
  /** Number of log rows examined before filtering. */
  readonly scanned: number
  /** True when more rows matched than `limit`. */
  readonly truncated: boolean
}

/** The whole state document. */
export interface GateDocument {
  /** Document generation this build writes. Version 1 documents are migrated on read. */
  readonly version: 2
  /** Per-session subscriptions, parameter values, and event log. */
  readonly sessions: Readonly<Record<string, SessionRecord>>
  /** Per-session context queues. */
  readonly queues: Readonly<Record<string, QueueRecord>>
  /** Future-session subscription rules. */
  readonly futureSubscriptions: readonly FutureSubscription[]
  /** Timer instances, presets, absence watchers, and global last-seen times. */
  readonly timers: TimerDocument
  /** Custom-event rule definitions. */
  readonly rules: RuleDocument
  /** ElyH session groups. */
  readonly groups?: GroupDocument
  /** Persistent Host settings. */
  readonly settings?: GateSettings
  /** Group-scoped turn subscriptions and their per-source cursors. */
  readonly turnSubscriptions?: readonly TurnSubscriptionRecord[]
  /** Named subscriptions to rule-generated events, independent of rule definitions. */
  readonly ruleSubscriptions?: readonly RuleSubscriptionRecord[]
  /** Message-id to root-message-id map for cross-session reply threads. */
  readonly messageRoots?: Readonly<Record<string, string>>
  /** ISO timestamp of the last committed write. */
  readonly updatedAt: string
}

/** Persisted timer section. */
export interface TimerDocument {
  /** Per-session timer instances. */
  readonly instances: readonly TimerInstance[]
  /** Reusable timer templates. */
  readonly presets: readonly TimerPreset[]
  /** Absence watchers. */
  readonly absence: readonly AbsenceTimer[]
  /** Latest publication time of each kind, including kinds without a subscriber. */
  readonly lastSeenByKind: Readonly<Record<string, number>>
}

/** Persisted rule section. */
export interface RuleDocument {
  /** Rule definitions and their runtime counters. */
  readonly definitions: readonly EventRule[]
}