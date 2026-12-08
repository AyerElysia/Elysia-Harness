/**
 * Stable refusal codes of the context gate.
 *
 * The Remote layer prefixes each code with `contextGate/`, so the browser half
 * can tell a stale render (an unregistered kind) from a real failure.
 *
 * @module @elysium/context-gate/errors
 */

/** Every refusal the Host answers with a stable code. */
export type ContextGateErrorCode =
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
export class ContextGateError extends Error {
  /**
   * @param code - stable refusal code.
   * @param message - human-readable explanation.
   * @param details - JSON-serializable context for the caller.
   */
  constructor(
    readonly code: ContextGateErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
    this.name = 'ContextGateError'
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
    'contextGate/CONTEXT_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** The session has no live Agent. */
    'contextGate/SESSION_NOT_FOUND': Readonly<Record<string, unknown>> | undefined
    /** A publication carried an invalid field. */
    'contextGate/EVENT_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A publication payload could not be represented as JSON. */
    'contextGate/EVENT_PAYLOAD_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A publication exceeded its size ceiling. */
    'contextGate/EVENT_TOO_LARGE': Readonly<Record<string, unknown>> | undefined
    /** The state document could not be read. */
    'contextGate/STATE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** The state write failed. */
    'contextGate/STATE_WRITE_FAILED': Readonly<Record<string, unknown>> | undefined
    /** A subscription parameter key is not declared by the kind. */
    'contextGate/PARAM_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A subscription parameter value does not match its schema. */
    'contextGate/PARAM_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A timer id does not name a timer owned by the session. */
    'contextGate/TIMER_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A timer schedule or field is invalid. */
    'contextGate/TIMER_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A timer preset id does not name a preset. */
    'contextGate/PRESET_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** An absence id does not name a watcher owned by the session. */
    'contextGate/ABSENCE_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** An absence definition is invalid. */
    'contextGate/ABSENCE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A rule id does not name a rule owned by the session. */
    'contextGate/RULE_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A rule definition is invalid. */
    'contextGate/RULE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A rule script failed or timed out. */
    'contextGate/RULE_FAILED': Readonly<Record<string, unknown>> | undefined
    /** A collection exceeded its configured ceiling. */
    'contextGate/LIMIT_EXCEEDED': Readonly<Record<string, unknown>> | undefined
    /** A webhook call carried a wrong or missing secret. */
    'contextGate/WEBHOOK_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A session group id does not exist. */
    'contextGate/GROUP_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A session group name or membership is invalid. */
    'contextGate/GROUP_INVALID': Readonly<Record<string, unknown>> | undefined
    /** The caller may not manage the group. */
    'contextGate/GROUP_FORBIDDEN': Readonly<Record<string, unknown>> | undefined
    /** A cross-session target is outside the caller's group. */
    'contextGate/TARGET_OUT_OF_GROUP': Readonly<Record<string, unknown>> | undefined
    /** A session tool target is outside the caller's group. */
    'contextGate/SESSION_OUT_OF_GROUP': Readonly<Record<string, unknown>> | undefined
    /** A cleanup selector is invalid. */
    'contextGate/CLEANUP_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A read-only event-log query is invalid. */
    'contextGate/QUERY_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription request is invalid. */
    'contextGate/TURN_INVALID': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription needs a session group. */
    'contextGate/TURN_UNGROUPED': Readonly<Record<string, unknown>> | undefined
    /** A turn source is outside the subscriber's group. */
    'contextGate/TURN_OUT_OF_GROUP': Readonly<Record<string, unknown>> | undefined
    /** The subscriber changed groups since subscribing. */
    'contextGate/TURN_GROUP_CHANGED': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription id is unknown. */
    'contextGate/TURN_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A turn subscription exceeds its source ceiling. */
    'contextGate/TURN_LIMIT': Readonly<Record<string, unknown>> | undefined
    /** A completed turn could not be read. */
    'contextGate/TURN_READ_FAILED': Readonly<Record<string, unknown>> | undefined
  }
}