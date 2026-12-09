/**
 * Wire and persistence types of the Hoarding-Calico plugin.
 *
 * Types only: no runtime code. Everything here is JSON-serializable because it
 * crosses the Remote channel or is written to the state document. Secrets are
 * never part of these types.
 *
 * @module @elysium/hoarding-calico/types
 */

/** Supported external channels. */
export type Channel = 'feishu' | 'kook' | 'qq'

/** The platform connection mode used by QQ/NapCat. */
export type QqConnectionMode = 'reverse' | 'direct'

/** How a message is delivered in standalone mode. */
export type DeliveryMode = 'direct' | 'queue'

/** Account lifecycle state shown in the settings page. */
export type AccountPhase =
  | 'disabled'
  | 'needs-credentials'
  | 'needs-login'
  | 'connecting'
  | 'connected'
  | 'error'
  | 'paused'

/** Live status of one account. */
export interface AccountStatus {
  readonly phase: AccountPhase
  /** Human-readable detail; never contains a secret. */
  readonly detail?: string
  /** Epoch milliseconds when this status was observed. */
  readonly since: number
  /** Epoch milliseconds of the latest accepted inbound message. */
  readonly lastInboundAt?: number
  /** Platform self id when known. */
  readonly selfId?: string
  /** QQ/NapCat WebUI login status when available. */
  readonly qqLogin?: QqLoginStatus
}

/** QQ/NapCat WebUI login state. */
export interface QqLoginStatus {
  readonly isLogin: boolean
  readonly isOffline: boolean
  readonly uin?: string
  readonly nick?: string
  readonly loginError?: string
}

/** Public Feishu account config. */
export interface FeishuAccountConfig {
  readonly appId: string
  readonly apiBaseUrl: string
}

/** Public KOOK account config. */
export interface KookAccountConfig {
  readonly apiBaseUrl: string
  readonly useKMarkdown: boolean
  readonly replyWithQuote: boolean
}

/** Public QQ/NapCat account config. */
export interface QqAccountConfig {
  readonly mode: QqConnectionMode
  readonly host: string
  readonly port: number
  readonly selfId?: string
  readonly webuiUrl?: string
}

/** One configured account. */
export interface FeishuAccount {
  readonly id: string
  readonly channel: 'feishu'
  readonly name: string
  readonly enabled: boolean
  readonly config: FeishuAccountConfig
  readonly createdAt: string
  readonly updatedAt: string
}

/** One configured KOOK account. */
export interface KookAccount {
  readonly id: string
  readonly channel: 'kook'
  readonly name: string
  readonly enabled: boolean
  readonly config: KookAccountConfig
  readonly createdAt: string
  readonly updatedAt: string
}

/** One configured QQ/NapCat account. */
export interface QqAccount {
  readonly id: string
  readonly channel: 'qq'
  readonly name: string
  readonly enabled: boolean
  readonly config: QqAccountConfig
  readonly createdAt: string
  readonly updatedAt: string
}

/** Any configured account. */
export type ChannelAccount = FeishuAccount | KookAccount | QqAccount

/** One account as shown to the Client; secret values are absent. */
export interface AccountView {
  readonly id: string
  readonly channel: Channel
  readonly name: string
  readonly enabled: boolean
  readonly config: FeishuAccountConfig | KookAccountConfig | QqAccountConfig
  readonly hasSecret: boolean
  readonly hasWebuiSecret: boolean
  readonly status: AccountStatus
}

/** Conversation identity used by subscription filters and reply targets. */
export interface ConversationRef {
  readonly id: string
  readonly type: 'private' | 'group'
  readonly title?: string
}

/** Sender and platform message metadata. */
export interface MessageMeta {
  readonly id: string
  readonly senderId: string
  readonly senderName: string
  readonly createdAt: number
  readonly replyTo?: string
  readonly mentions?: readonly { readonly id: string; readonly name?: string }[]
}

/** Source of one image to admit later. */
export type AttachmentSource =
  | {
    readonly kind: 'feishu-image'
    readonly messageId: string
    readonly imageKey: string
  }
  | {
    readonly kind: 'kook-image'
    readonly url: string
  }
  | {
    readonly kind: 'qq-image'
    readonly url: string
  }

/** One accepted inbound message before delivery. */
export interface InboundRecord {
  readonly id: string
  readonly accountId: string
  readonly channel: Channel
  readonly conversation: ConversationRef
  readonly message: MessageMeta
  readonly text: string
  readonly attachments: readonly AttachmentSource[]
  readonly receivedAt: number
  readonly expiresAt: number
}

/** One standalone subscription rule. */
export interface StandaloneSubscription {
  readonly id: string
  readonly name?: string
  readonly channel: Channel
  /** `*` means every account of the channel. */
  readonly accountId: string | '*'
  readonly scope: 'all' | 'private' | 'group' | 'specific'
  readonly conversationIds: readonly string[]
  readonly sessionId: string
  readonly enabled: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

/** One session-level batch waiting for standalone delivery. */
export interface PendingDelivery {
  readonly id: string
  readonly sessionId: string
  readonly subscriptionId: string
  readonly inboundIds: readonly string[]
  readonly createdAt: number
  /** Earliest time this batch may flush, including the quiet window. */
  readonly flushAt: number
  readonly nextAttemptAt: number
  readonly attempts: number
  readonly lastError?: string
}

/** One recent inbound target kept for reply validation. */
export interface RecentInbound {
  readonly channel: Channel
  readonly accountId: string
  readonly conversation: string
  readonly messageId: string
  readonly sessionIds: readonly string[]
  readonly at: number
}

/** One recent conversation shown in the settings page. */
export interface RecentConversation {
  readonly channel: Channel
  readonly accountId: string
  readonly conversation: string
  readonly type: 'private' | 'group'
  readonly title?: string
  readonly lastAt: number
}

/** Dedupe map key to first-seen epoch milliseconds. */
export type DedupeMap = Readonly<Record<string, number>>

/** Persistent state document. */
export interface HoardingCalicoState {
  readonly version: 1
  readonly mode: 'standalone' | 'managed'
  readonly accounts: readonly ChannelAccount[]
  readonly subscriptions: readonly StandaloneSubscription[]
  readonly cursors: Readonly<Record<string, unknown>>
  readonly pending: readonly InboundRecord[]
  readonly deliveries: readonly PendingDelivery[]
  readonly dedupe: DedupeMap
  readonly recentInbound: readonly RecentInbound[]
  readonly recentConversations: readonly RecentConversation[]
  readonly lastErrors: Readonly<Record<string, string>>
}

/** One NapCat WebSocket client entry from OneBot config. */
export interface NapCatOneBotClient {
  readonly name: string
  readonly url: string
  readonly enabled: boolean
}

/** One NapCat WebSocket server entry from OneBot config. */
export interface NapCatOneBotServer {
  readonly name: string
  readonly host: string
  readonly port: number
  readonly enabled: boolean
}

/** One discovered local NapCat instance. Token values are never included. */
export interface NapCatInstance {
  readonly id: string
  readonly configDir: string
  readonly webuiUrl: string
  readonly tokenAvailable: boolean
  readonly qq?: string
  readonly oneBotClients: readonly NapCatOneBotClient[]
  readonly oneBotServers: readonly NapCatOneBotServer[]
}

/** Reply target copied from the inbound context. */
export interface ReplyTarget {
  readonly channel: Channel
  readonly account: string
  readonly conversation: string
  readonly messageId?: string
}

/** Arguments accepted by the channel_reply tool. */
export interface ChannelReplyArguments {
  readonly target: ReplyTarget
  readonly content: string
}

/** Result of one channel_reply execution. */
export interface ChannelReplyResult {
  readonly ok: boolean
  readonly messageId?: string
  readonly error?: string
}

/** Snapshot returned to the settings page. */
export interface HoardingCalicoSnapshot {
  readonly mode: 'standalone' | 'managed'
  readonly managerAvailable: boolean
  readonly managerStatus: 'missing' | 'starting' | 'ready'
  readonly managedKindCount: number
  readonly gateDelivery?: DeliveryMode
  readonly accounts: readonly AccountView[]
  readonly subscriptions: readonly StandaloneSubscription[]
  readonly backlog: {
    readonly pending: number
    readonly deliveries: number
  }
  readonly recentConversations: readonly RecentConversation[]
  readonly lastError?: string
}

/** Account draft accepted by the settings page. */
export interface AccountDraft {
  readonly id?: string
  readonly channel: Channel
  readonly name: string
  readonly enabled: boolean
  readonly config: FeishuAccountConfig | KookAccountConfig | QqAccountConfig
  /** `null` clears the secret; absent keeps the stored value. */
  readonly secret?: string | null
  /** `null` clears the WebUI token; absent keeps the stored value. */
  readonly webuiSecret?: string | null
}

/** Subscription draft accepted by the settings page. */
export interface SubscriptionDraft {
  readonly id?: string
  readonly name?: string
  readonly channel: Channel
  readonly accountId: string | '*'
  readonly scope: 'all' | 'private' | 'group' | 'specific'
  readonly conversationIds: readonly string[]
  readonly sessionId: string
  readonly enabled: boolean
}

/** One selectable DSH session. */
export interface SessionOption {
  readonly id: string
  readonly title?: string
  readonly cwd?: string
  readonly running: boolean
}

/** Result of a NapCat discovery scan. */
export interface NapCatDiscovery {
  readonly instances: readonly NapCatInstance[]
  /** Human-readable paths that were scanned; no secrets. */
  readonly scannedPaths: readonly string[]
}

/** Result of starting a NapCat login. */
export interface QqLoginStart {
  readonly qrSvg: string
  readonly expiresAt?: number
  readonly loginError?: string
}

/** Result of one login wait. */
export interface QqLoginWait {
  readonly status: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error'
  readonly detail?: string
  readonly qqLogin?: QqLoginStatus
}

/** Result of one-click NapCat integration. */
export interface QqOneClickResult {
  readonly ok: boolean
  readonly detail: string
  readonly configDir?: string
  readonly clientName?: string
}
