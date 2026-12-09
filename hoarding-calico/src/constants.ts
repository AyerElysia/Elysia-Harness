/**
 * Constants shared by the Hoarding-Calico Host and client halves.
 *
 * @module @elysium/hoarding-calico/constants
 */

import type { Channel } from './types.ts'

/** Stable plugin id used by DaybreakSentinel sources and credential scopes. */
export const PLUGIN_ID = 'hoarding-calico'

/** Stable DaybreakSentinel source name. */
export const SOURCE = 'hoarding-calico'

/** Credential scope segment. */
export const CREDENTIAL_SCOPE = 'hoarding-calico'

/** State document version. */
export const STATE_VERSION = 1

/** The three managed event kinds. */
export const KIND_FEISHU = 'hoarding-calico.feishu.message'
export const KIND_KOOK = 'hoarding-calico.kook.message'
export const KIND_QQ = 'hoarding-calico.qq.message'

/** One managed event kind description. */
export interface KindDefinition {
  readonly kind: string
  readonly channel: Channel
  readonly nameZh: string
  readonly description: string
}

/** Managed kinds in registration order. */
export const KIND_DEFINITIONS: readonly KindDefinition[] = [
  {
    kind: KIND_FEISHU,
    channel: 'feishu',
    nameZh: '飞书消息',
    description: '飞书用户发给机器人的文字或图片消息；入站内容开头直接标明来源与回复对象。',
  },
  {
    kind: KIND_KOOK,
    channel: 'kook',
    nameZh: 'KOOK 消息',
    description: 'KOOK 私聊或频道中的文字、KMarkdown 或图片消息；入站内容开头直接标明来源与回复对象。',
  },
  {
    kind: KIND_QQ,
    channel: 'qq',
    nameZh: 'QQ 消息',
    description: 'NapCat OneBot 私聊或群聊中的文字或图片消息；入站内容开头直接标明来源与回复对象。',
  },
]

/** Map a channel to its managed kind. */
export function kindOf(channel: Channel): string {
  switch (channel) {
    case 'feishu': return KIND_FEISHU
    case 'kook': return KIND_KOOK
    case 'qq': return KIND_QQ
  }
}

/** Reply tool id. */
export const REPLY_TOOL = 'channel_reply'

/** Reply tool Chinese display name. */
export const REPLY_TOOL_NAME_ZH = '回复 IM 消息'

/** Default inbound retention in the pending queue. */
export const DEFAULT_PENDING_TTL_MS = 10 * 60_000

/** Default batch window in standalone mode. */
export const DEFAULT_BATCH_MS = 1_000

/** Default total wait ceiling for a standalone batch. */
export const DEFAULT_MAX_WAIT_MS = 5_000

/** Maximum accepted body bytes of one event. */
export const MAX_EVENT_BYTES = 65_536

/** Maximum text characters accepted from a platform. */
export const MAX_TEXT_CHARS = 16_384

/** Maximum images admitted from one message. */
export const MAX_IMAGES_PER_MESSAGE = 4

/** Default per-account reconnect cap. */
export const MAX_RECONNECT_DELAY_MS = 30_000

/** Default pending queue cap. */
export const DEFAULT_MAX_PENDING = 200

/** Default delivery queue cap. */
export const DEFAULT_MAX_DELIVERIES = 500

/** Default dedupe cap. */
export const DEFAULT_MAX_DEDUPE = 2_000

/** Default recent inbound cap. */
export const DEFAULT_MAX_RECENT_INBOUND = 500

/** Default recent conversation cap. */
export const DEFAULT_MAX_RECENT_CONVERSATIONS = 100

/** Reply target TTL. */
export const REPLY_TARGET_TTL_MS = 24 * 60 * 60_000
