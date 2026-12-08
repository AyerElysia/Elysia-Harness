/**
 * Stable refusal codes of the daybreak sentinel.
 *
 * The Remote layer prefixes each code with `daybreakSentinel/`, so the browser half
 * can tell a stale render (an unregistered kind) from a real failure.
 *
 * @module @elysium/daybreak-sentinel/errors
 */

/** Every refusal the Host answers with a stable code. */
export type DaybreakSentinelErrorCode =
  | 'CONTEXT_UNKNOWN'
  | 'SESSION_NOT_FOUND'
  | 'EVENT_INVALID'
  | 'EVENT_PAYLOAD_INVALID'
  | 'EVENT_TOO_LARGE'
  | 'STATE_INVALID'
  | 'STATE_WRITE_FAILED'
  | 'PARAM_UNKNOWN'
  | 'PARAM_INVALID'
  | 'TIMER_UNKNOWN'
  | 'TIMER_INVALID'
  | 'PRESET_UNKNOWN'
  | 'ABSENCE_UNKNOWN'
  | 'ABSENCE_INVALID'
  | 'RULE_UNKNOWN'
  | 'RULE_INVALID'
  | 'RULE_FAILED'
  | 'LIMIT_EXCEEDED'
  | 'WEBHOOK_INVALID'
  | 'GROUP_UNKNOWN'
  | 'GROUP_INVALID'
  | 'GROUP_FORBIDDEN'
  | 'TARGET_OUT_OF_GROUP'
  | 'SESSION_OUT_OF_GROUP'
  | 'CLEANUP_INVALID'
  | 'QUERY_INVALID'
  | 'TURN_INVALID'
  | 'TURN_UNGROUPED'
  | 'TURN_OUT_OF_GROUP'
  | 'TURN_GROUP_CHANGED'
  | 'TURN_UNKNOWN'
  | 'TURN_LIMIT'
  | 'TURN_READ_FAILED'

/** One refusal with its code and optional JSON details. */
export class DaybreakSentinelError extends Error {
  /**
   * @param code - stable refusal code.
   * @param message - human-readable explanation.
   * @param details - JSON-serializable context for the caller.
   */
  constructor(
    readonly code: DaybreakSentinelErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
    this.name = 'DaybreakSentinelError'
  }
}

/**
 * Render one caught value for a diagnostic message.
 * @param error - the caught value.
 * @returns its message, or its string form.
 */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A subscription named an unregistered context kind. */
    'daybreakSentinel/CONTEXT_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** The session has no live Agent. */
    'daybreakSentinel/SESSION_NOT_FOUND': Readonly<Record<string, unknown>> | undefined
    /** A publication carried an invalid field. */
    'daybreakSentinel/EVENT_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A publication payload could not be represented as JSON. */
    'daybreakSentinel/EVENT_PAYLOAD_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A publication exceeded its size ceiling. */
    'daybreakSentinel/EVENT_TOO_LARGE': Readonly<Record<string, unknown>> | undefined
    /** The state document could not be read. */
    'daybreakSentinel/STATE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** The state write failed. */
    'daybreakSentinel/STATE_WRITE_FAILED': Readonly<Record<string, unknown>> | undefined
    /** A subscription parameter key is not declared by the kind. */
    'daybreakSentinel/PARAM_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A subscription parameter value does not match its schema. */
    'daybreakSentinel/PARAM_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A timer id does not name a timer owned by the session. */
    'daybreakSentinel/TIMER_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A timer schedule or field is invalid. */
    'daybreakSentinel/TIMER_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A timer preset id does not name a preset. */
    'daybreakSentinel/PRESET_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** An absence id does not name a watcher owned by the session. */
    'daybreakSentinel/ABSENCE_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** An absence definition is invalid. */
    'daybreakSentinel/ABSENCE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A rule id does not name a rule owned by the session. */
    'daybreakSentinel/RULE_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A rule definition is invalid. */
    'daybreakSentinel/RULE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A rule script failed or timed out. */
    'daybreakSentinel/RULE_FAILED': Readonly<Record<string, unknown>> | undefined
    /** A collection exceeded its configured ceiling. */
    'daybreakSentinel/LIMIT_EXCEEDED': Readonly<Record<string, unknown>> | undefined
    /** A webhook call carried a wrong or missing secret. */
    'daybreakSentinel/WEBHOOK_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A session group id does not exist. */
    'daybreakSentinel/GROUP_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A session group name or membership is invalid. */
    'daybreakSentinel/GROUP_INVALID': Readonly<Record<string, unknown>> | undefined
    /** The caller may not manage the group. */
    'daybreakSentinel/GROUP_FORBIDDEN': Readonly<Record<string, unknown>> | undefined
    /** A cross-session target is outside the caller's group. */
    'daybreakSentinel/TARGET_OUT_OF_GROUP': Readonly<Record<string, unknown>> | undefined
    /** A session tool target is outside the caller's group. */
    'daybreakSentinel/SESSION_OUT_OF_GROUP': Readonly<Record<string, unknown>> | undefined
    /** A cleanup selector is invalid. */
    'daybreakSentinel/CLEANUP_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A read-only event-log query is invalid. */
    'daybreakSentinel/QUERY_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription request is invalid. */
    'daybreakSentinel/TURN_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription needs a session group. */
    'daybreakSentinel/TURN_UNGROUPED': Readonly<Record<string, unknown>> | undefined
    /** A turn source is outside the subscriber's group. */
    'daybreakSentinel/TURN_OUT_OF_GROUP': Readonly<Record<string, unknown>> | undefined
    /** The subscriber changed groups since subscribing. */
    'daybreakSentinel/TURN_GROUP_CHANGED': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription id is unknown. */
    'daybreakSentinel/TURN_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription exceeds its source ceiling. */
    'daybreakSentinel/TURN_LIMIT': Readonly<Record<string, unknown>> | undefined
    /** A completed turn could not be read. */
    'daybreakSentinel/TURN_READ_FAILED': Readonly<Record<string, unknown>> | undefined
  }
}