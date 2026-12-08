/**
 * Typed Host failures of the Channel-IM plugin.
 *
 * @module @elysium/channel-im/errors
 */

/** Stable error codes carried over the Remote channel. */
export type ChannelImErrorCode =
  | 'MANAGER_UNAVAILABLE'
  | 'ACCOUNT_UNKNOWN'
  | 'ACCOUNT_DUPLICATE'
  | 'ACCOUNT_INVALID'
  | 'CONFIG_INVALID'
  | 'CREDENTIAL_MISSING'
  | 'MODE_SWITCH_PENDING'
  | 'SUBSCRIPTION_UNKNOWN'
  | 'SESSION_UNKNOWN'
  | 'PLATFORM_CONNECT_FAILED'
  | 'PLATFORM_AUTH_FAILED'
  | 'PLATFORM_RATE_LIMITED'
  | 'MESSAGE_TOO_LARGE'
  | 'ATTACHMENT_FAILED'
  | 'QQ_WEBUI_UNAVAILABLE'
  | 'QQ_NOT_LOGGED_IN'
  | 'REPLY_TARGET_UNKNOWN'
  | 'REPLY_TARGET_DISABLED'
  | 'REPLY_CONTENT_EMPTY'
  | 'REPLY_DELIVERY_UNKNOWN'
  | 'STATE_INVALID'

/** A refusal with a stable code and optional JSON details. */
export class ChannelImError extends Error {
  /**
   * @param code - stable error code.
   * @param message - user-facing explanation.
   * @param details - optional structured details.
   */
  constructor(
    readonly code: ChannelImErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message)
    this.name = 'ChannelImError'
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'channelIm/MANAGER_UNAVAILABLE': Readonly<Record<string, unknown>> | undefined
    'channelIm/ACCOUNT_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    'channelIm/ACCOUNT_DUPLICATE': Readonly<Record<string, unknown>> | undefined
    'channelIm/ACCOUNT_INVALID': Readonly<Record<string, unknown>> | undefined
    'channelIm/CONFIG_INVALID': Readonly<Record<string, unknown>> | undefined
    'channelIm/CREDENTIAL_MISSING': Readonly<Record<string, unknown>> | undefined
    'channelIm/MODE_SWITCH_PENDING': Readonly<Record<string, unknown>> | undefined
    'channelIm/SUBSCRIPTION_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    'channelIm/SESSION_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    'channelIm/PLATFORM_CONNECT_FAILED': Readonly<Record<string, unknown>> | undefined
    'channelIm/PLATFORM_AUTH_FAILED': Readonly<Record<string, unknown>> | undefined
    'channelIm/PLATFORM_RATE_LIMITED': Readonly<Record<string, unknown>> | undefined
    'channelIm/MESSAGE_TOO_LARGE': Readonly<Record<string, unknown>> | undefined
    'channelIm/ATTACHMENT_FAILED': Readonly<Record<string, unknown>> | undefined
    'channelIm/QQ_WEBUI_UNAVAILABLE': Readonly<Record<string, unknown>> | undefined
    'channelIm/QQ_NOT_LOGGED_IN': Readonly<Record<string, unknown>> | undefined
    'channelIm/REPLY_TARGET_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    'channelIm/REPLY_TARGET_DISABLED': Readonly<Record<string, unknown>> | undefined
    'channelIm/REPLY_CONTENT_EMPTY': Readonly<Record<string, unknown>> | undefined
    'channelIm/REPLY_DELIVERY_UNKNOWN': Readonly<Record<string, unknown>> | undefined
    'channelIm/STATE_INVALID': Readonly<Record<string, unknown>> | undefined
  }
}
