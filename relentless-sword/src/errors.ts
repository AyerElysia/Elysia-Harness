/**
 * Stable refusal codes of the tool panel Host.
 *
 * The Remote layer prefixes each code with `relentlessSword/`, so a browser half can
 * tell a stale render (a locked static tool) from a real failure.
 *
 * @module @elysium/relentless-sword/errors
 */

/** Every refusal the Host answers with a stable code. */
export type RelentlessSwordErrorCode =
  | 'TOOL_UNKNOWN'
  | 'TOOL_STATIC_LOCKED'
  | 'TOOL_NOT_EDITABLE'
  | 'TOOL_CHANGE_INVALID'
  | 'MODE_REQUIRED'
  | 'SESSION_NOT_FOUND'
  | 'STATE_INVALID'
  | 'STATE_WRITE_FAILED'

/** One refusal with its code and optional JSON details. */
export class RelentlessSwordError extends Error {
  /**
   * @param code - stable refusal code.
   * @param message - human-readable explanation.
   * @param details - JSON-serializable context for the caller.
   */
  constructor(
    readonly code: RelentlessSwordErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
    this.name = 'RelentlessSwordError'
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
    /** A switch named a tool no provider registered. */
    'relentlessSword/TOOL_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    /** A switch targeted a preset static tool. */
    'relentlessSword/TOOL_STATIC_LOCKED': Readonly<Record<string, unknown>> | undefined
    /** A model-facing update named a tool outside the target session's editable page. */
    'relentlessSword/TOOL_NOT_EDITABLE': Readonly<Record<string, unknown>> | undefined
    /** A model-facing update carried no change or conflicting changes. */
    'relentlessSword/TOOL_CHANGE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** The target session has 工具编辑模式 off, so its tool page renders no tools. */
    'relentlessSword/MODE_REQUIRED': Readonly<Record<string, unknown>> | undefined
    /** The session has no live Agent. */
    'relentlessSword/SESSION_NOT_FOUND': Readonly<Record<string, unknown>> | undefined
    /** The state document could not be read. */
    'relentlessSword/STATE_INVALID': Readonly<Record<string, unknown>> | undefined
    /** The state write failed. */
    'relentlessSword/STATE_WRITE_FAILED': Readonly<Record<string, unknown>> | undefined
  }
}
