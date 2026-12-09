/**
 * Shared platform-adapter contracts and bounded image download.
 *
 * @module @elysium/hoarding-calico/platforms/base
 */

import type { ChannelAccount } from '../types.ts'
import type { HoardingCalicoSecrets } from '../credentials.ts'
import type { Channel, ConversationRef, MessageMeta, AttachmentSource, AccountStatus, ReplyTarget } from '../types.ts'

/** Minimal logger face used by adapters; Host logger implements it. */
export interface LoggerLike {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

/** One normalized platform message before persistence. */
export interface RawInbound {
  readonly accountId: string
  readonly channel: Channel
  readonly conversation: ConversationRef
  readonly message: MessageMeta
  readonly text: string
  readonly attachments: readonly AttachmentSource[]
}

/** Callbacks an adapter uses to report accepted messages and status changes. */
export interface AdapterCallbacks {
  readonly onInbound: (message: RawInbound) => void
  readonly onStatus: (status: AccountStatus) => void
}

/** One running platform connection. */
export interface PlatformAdapter {
  /** Current status snapshot. */
  status(): AccountStatus
  /** Start connecting; resolves when the initial attempt settles. */
  start(): Promise<void>
  /** Close every socket, timer, and listener. */
  stop(): Promise<void>
  /** Send one text reply. */
  sendText(target: ReplyTarget, content: string, signal: AbortSignal): Promise<{ messageId?: string }>
  /** Download one platform image source for attachment admission. */
  download(source: AttachmentSource): Promise<DownloadedImage>
}

/** Everything an adapter needs at construction. */
export interface AdapterOptions {
  readonly account: ChannelAccount
  readonly secrets: HoardingCalicoSecrets
  readonly callbacks: AdapterCallbacks
  readonly logger: LoggerLike
}

/** One downloaded image ready for attachment admission. */
export interface DownloadedImage {
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  readonly data: string
  readonly bytes: number
}

/** Image byte ceiling used by all platform downloads. */
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024

/** Download one image URL with protocol and type checks. */
export async function downloadImage(
  url: string,
  maxBytes: number,
  signal: AbortSignal,
  allowHttp = false,
): Promise<DownloadedImage> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('图片地址不是合法 URL')
  }
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new Error('图片地址必须使用 HTTPS')
  }
  const timeout = AbortSignal.timeout(20_000)
  const response = await fetch(parsed, { signal: AbortSignal.any([signal, timeout]) })
  if (!response.ok) throw new Error(`图片下载失败: HTTP ${String(response.status)}`)
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`图片超过 ${String(maxBytes)} 字节上限`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength === 0) throw new Error('图片内容为空')
  if (bytes.byteLength > maxBytes) throw new Error(`图片超过 ${String(maxBytes)} 字节上限`)
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg' && mediaType !== 'image/webp' && mediaType !== 'image/gif') {
    throw new Error(`图片类型不受支持: ${mediaType ?? '未声明'}`)
  }
  return { mediaType, data: Buffer.from(bytes).toString('base64'), bytes: bytes.byteLength }
}

/** Make one status snapshot. */
export function statusOf(
  phase: AccountStatus['phase'],
  detail: string | undefined,
  previous: AccountStatus | undefined,
  extra: Partial<Pick<AccountStatus, 'lastInboundAt' | 'selfId' | 'qqLogin'>> = {},
): AccountStatus {
  const lastInboundAt = extra.lastInboundAt ?? previous?.lastInboundAt
  const selfId = extra.selfId ?? previous?.selfId
  const qqLogin = extra.qqLogin ?? previous?.qqLogin
  return {
    phase,
    ...(detail === undefined ? {} : { detail }),
    since: Date.now(),
    ...(lastInboundAt === undefined ? {} : { lastInboundAt }),
    ...(selfId === undefined ? {} : { selfId }),
    ...(qqLogin === undefined ? {} : { qqLogin }),
  }
}

/** Sleep with cancellation. */
export async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'))
      return
    }
    const timer = setTimeout(resolve, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
