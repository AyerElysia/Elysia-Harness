/**
 * KOOK Gateway adapter and text sender.
 *
 * @module @elysium/hoarding-calico/platforms/kook
 */

import type { AccountStatus, AttachmentSource, ConversationRef, KookAccount, MessageMeta, ReplyTarget } from '../types.ts'
import type { AdapterOptions, DownloadedImage, PlatformAdapter, RawInbound } from './base.ts'
import { downloadImage, statusOf } from './base.ts'
import { HoardingCalicoError } from '../errors.ts'
import { MAX_TEXT_CHARS } from '../constants.ts'
import { clampText } from '../inbound.ts'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

interface KookSocket {
  send(data: string): void
  close(): void
  on(event: 'message', listener: (data: unknown) => void): void
  on(event: 'close', listener: () => void): void
  once(event: 'open' | 'error', listener: (error?: Error) => void): void
}

interface WsModule {
  WebSocket: new (url: string) => KookSocket
}

function loadWs(): WsModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('ws') as WsModule
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

/** One KOOK gateway connection. */
export class KookAdapter implements PlatformAdapter {
  private socket: KookSocket | undefined
  private readonly lifetime = new AbortController()
  private current: AccountStatus
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private reconnect: ReturnType<typeof setTimeout> | undefined
  private awaitingPong = false
  private stopped = false
  private selfId = ''
  private sn = 0
  private chain: Promise<void> = Promise.resolve()
  private reconnectDelay = 1_000

  /**
   * @param options - account, secrets, callbacks, and logger.
   * @param fetchImpl - HTTP implementation for tests.
   */
  constructor(
    private readonly options: AdapterOptions,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.current = statusOf('connecting', undefined, undefined)
  }

  /** Current status. */
  status(): AccountStatus {
    return this.current
  }

  private account(): KookAccount {
    return this.options.account as KookAccount
  }

  private setStatus(phase: AccountStatus['phase'], detail?: string, extra: Partial<Pick<AccountStatus, 'lastInboundAt' | 'selfId' | 'qqLogin'>> = {}): void {
    this.current = statusOf(phase, detail, this.current, extra)
    this.options.callbacks.onStatus(this.current)
  }

  /** Open the gateway and keep reconnecting. */
  async start(): Promise<void> {
    if (this.options.secrets.botToken === undefined || this.options.secrets.botToken === '') {
      this.setStatus('needs-credentials', '缺少 KOOK Bot Token')
      return
    }
    this.stopped = false
    this.setStatus('connecting')
    try {
      const identity = await this.identity()
      this.selfId = identity.id
      this.setStatus('connecting', undefined, { selfId: identity.id })
      await this.connect()
    } catch (error: unknown) {
      this.setStatus('error', error instanceof Error ? error.message : String(error))
      this.scheduleReconnect()
    }
  }

  /** Close the socket and stop reconnecting. */
  async stop(): Promise<void> {
    this.stopped = true
    this.lifetime.abort()
    this.clearHeartbeat()
    if (this.reconnect !== undefined) clearTimeout(this.reconnect)
    this.reconnect = undefined
    this.socket?.close()
    this.socket = undefined
    this.setStatus('disabled')
  }

  private async connect(): Promise<void> {
    const url = await this.gatewayUrl()
    const { WebSocket } = loadWs()
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url)
      let opened = false
      const timer = setTimeout(() => {
        socket.close()
        if (!opened) reject(new Error('等待 KOOK Gateway 超时'))
      }, 15_000)
      socket.once('error', (error) => {
        if (!opened) {
          clearTimeout(timer)
          reject(error ?? new Error('KOOK Gateway 连接失败'))
        }
      })
      socket.on('close', () => {
        if (this.socket !== socket) return
        this.socket = undefined
        this.clearHeartbeat()
        if (!this.stopped) {
          this.setStatus('connecting', 'KOOK Gateway 已断开，正在重连')
          this.scheduleReconnect()
        }
      })
      socket.on('message', (data) => {
        let frame: unknown
        try {
          frame = JSON.parse(String(data)) as unknown
        } catch {
          return
        }
        const signal = Number(record(frame)['s'])
        if (signal === 1) {
          const body = record(record(frame)['d'])
          if (Number(body['code'] ?? 0) !== 0) {
            if (!opened) {
              clearTimeout(timer)
              reject(new Error(`KOOK HELLO 失败: ${String(body['code'])}`))
            }
            return
          }
          opened = true
          clearTimeout(timer)
          this.socket = socket
          this.reconnectDelay = 1_000
          this.armHeartbeat(socket)
          this.setStatus('connected', undefined, { selfId: this.selfId })
          resolve()
          return
        }
        if (signal === 6) {
          opened = true
          clearTimeout(timer)
          this.socket = socket
          this.armHeartbeat(socket)
          this.setStatus('connected', undefined, { selfId: this.selfId })
          resolve()
          return
        }
        if (signal === 3) {
          this.awaitingPong = false
          return
        }
        if (signal === 5) {
          this.sn = 0
          socket.close()
          return
        }
        if (signal === 0) {
          const sn = Number(record(frame)['sn'] ?? 0)
          if (Number.isFinite(sn) && sn > this.sn) this.sn = sn
          this.handleEvent(record(frame)['d'])
        }
      })
    })
  }

  private armHeartbeat(socket: KookSocket): void {
    this.clearHeartbeat()
    this.heartbeat = setInterval(() => {
      if (this.awaitingPong) {
        socket.close()
        return
      }
      try {
        this.awaitingPong = true
        socket.send(JSON.stringify({ s: 2, sn: this.sn }))
      } catch {
        socket.close()
      }
    }, 30_000)
  }

  private clearHeartbeat(): void {
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat)
    this.heartbeat = undefined
    this.awaitingPong = false
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnect !== undefined) return
    const delay = this.reconnectDelay
    this.reconnectDelay = Math.min(30_000, this.reconnectDelay * 2)
    this.reconnect = setTimeout(() => {
      this.reconnect = undefined
      if (this.stopped) return
      void this.connect().catch((error: unknown) => {
        this.setStatus('error', error instanceof Error ? error.message : String(error))
        this.scheduleReconnect()
      })
    }, delay)
  }

  private handleEvent(raw: unknown): void {
    if (!isRecord(raw)) return
    const type = Number(raw['type'])
    if (type !== 1 && type !== 2 && type !== 9) return
    const author = record(raw['extra'])
    const authorInfo = record(author['author'])
    if (authorInfo['bot'] === true) return
    const senderId = str(raw['author_id']).trim()
    if (senderId === '' || senderId === this.selfId) return
    const content = str(raw['content']).trim()
    if (content === '') return
    const messageId = str(raw['msg_id']).trim()
    if (messageId === '') return
    const target = str(raw['target_id']).trim()
    const conversation: ConversationRef = str(raw['channel_type']) === 'PERSON'
      ? { id: `kook:direct:${senderId}`, type: 'private' }
      : { id: `kook:channel:${target}`, type: 'group' }
    const attachments: AttachmentSource[] = type === 2 ? [{ kind: 'kook-image', url: content }] : []
    const meta: MessageMeta = {
      id: messageId,
      senderId,
      senderName: str(authorInfo['username']) || senderId,
      createdAt: Date.now(),
      ...(str(raw['quote']) === '' ? {} : { replyTo: str(raw['quote']) }),
    }
    const inbound: RawInbound = {
      accountId: this.options.account.id,
      channel: 'kook',
      conversation,
      message: meta,
      text: type === 2 ? '' : clampText(content, MAX_TEXT_CHARS),
      attachments,
    }
    this.current = statusOf('connected', undefined, this.current, { lastInboundAt: Date.now(), selfId: this.selfId })
    this.options.callbacks.onStatus(this.current)
    this.chain = this.chain.then(() => this.options.callbacks.onInbound(inbound)).catch((error: unknown) => {
      this.options.logger.error('KOOK 入站处理失败', error instanceof Error ? error.message : String(error))
    })
  }

  private async identity(): Promise<{ id: string; name: string }> {
    const data = await this.request('GET', '/user/me')
    return { id: str(data['id']), name: str(data['username']) }
  }

  private async gatewayUrl(): Promise<string> {
    const data = await this.request('GET', '/gateway/index?compress=0')
    const url = str(data['url'])
    if (url === '') throw new HoardingCalicoError('PLATFORM_CONNECT_FAILED', 'KOOK Gateway 返回空地址')
    return url
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
    const response = await this.fetchImpl(`${this.account().config.apiBaseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bot ${this.options.secrets.botToken ?? ''}`,
        'content-type': 'application/json; charset=utf-8',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(20_000)]),
    })
    const payload = await response.json() as unknown
    const data = record(payload)
    const code = Number(data['code'] ?? 0)
    if (!response.ok || code !== 0) {
      throw new HoardingCalicoError('PLATFORM_AUTH_FAILED', `KOOK 接口失败: ${String(code)} ${str(data['message'])}`.trim())
    }
    return record(data['data'])
  }

  /** Download one KOOK image. */
  async download(source: AttachmentSource): Promise<DownloadedImage> {
    if (source.kind !== 'kook-image') throw new HoardingCalicoError('ATTACHMENT_FAILED', '不是 KOOK 图片')
    return await downloadImage(source.url, 8 * 1024 * 1024, this.lifetime.signal)
  }

  /** Send one text reply. */
  async sendText(target: ReplyTarget, content: string, signal: AbortSignal): Promise<{ messageId?: string }> {
    const conversation = target.conversation
    const direct = conversation.startsWith('kook:direct:')
    const channel = conversation.startsWith('kook:channel:')
    if (!direct && !channel) throw new HoardingCalicoError('REPLY_TARGET_UNKNOWN', `无法识别的 KOOK 会话: ${conversation}`)
    const body: Record<string, unknown> = {
      target_id: direct ? conversation.slice('kook:direct:'.length) : conversation.slice('kook:channel:'.length),
      content,
      type: this.account().config.useKMarkdown ? 9 : 1,
    }
    if (this.account().config.replyWithQuote && target.messageId !== undefined && target.messageId !== '') {
      body['quote'] = target.messageId
    }
    const data = await this.request('POST', direct ? '/direct-message/create' : '/message/create', body)
    signal.throwIfAborted()
    const messageId = str(data['msg_id'])
    return messageId === '' ? {} : { messageId }
  }
}
