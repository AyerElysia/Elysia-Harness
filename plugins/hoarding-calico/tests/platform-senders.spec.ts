import { describe, expect, it, vi } from 'vitest'
import { FeishuAdapter } from '../src/platforms/feishu.ts'
import { KookAdapter } from '../src/platforms/kook.ts'
import type { AdapterOptions } from '../src/platforms/base.ts'

const logger = { info: () => {}, warn: () => {}, error: () => {} }

function feishuOptions(): AdapterOptions {
  return {
    account: {
      id: 'feishu-work', channel: 'feishu', name: 'Feishu', enabled: true,
      createdAt: '', updatedAt: '', config: { appId: 'cli_1', apiBaseUrl: 'https://open.feishu.cn' },
    },
    secrets: { appSecret: 'secret' },
    callbacks: { onInbound: () => {}, onStatus: () => {} },
    logger,
  }
}

function kookOptions(): AdapterOptions {
  return {
    account: {
      id: 'kook-main', channel: 'kook', name: 'KOOK', enabled: true,
      createdAt: '', updatedAt: '', config: { apiBaseUrl: 'https://www.kookapp.cn/api/v3', useKMarkdown: true, replyWithQuote: true },
    },
    secrets: { botToken: 'token' },
    callbacks: { onInbound: () => {}, onStatus: () => {} },
    logger,
  }
}

describe('platform text senders', () => {
  it('sends a Feishu text reply to the inbound message', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) })
      if (url.includes('/auth/v3/tenant_access_token/internal')) {
        return new Response(JSON.stringify({ code: 0, tenant_access_token: 'tenant', expire: 7200 }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_reply' } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const adapter = new FeishuAdapter(feishuOptions(), fetchImpl)
    const receipt = await adapter.sendText({ channel: 'feishu', account: 'feishu-work', conversation: 'feishu:chat:oc_1', messageId: 'om_1' }, '你好', new AbortController().signal)
    expect(receipt).toEqual({ messageId: 'om_reply' })
    expect(calls[1]?.url).toContain('/open-apis/im/v1/messages/om_1/reply')
  })

  it('sends a KOOK direct text with KMarkdown type', async () => {
    const calls: Array<{ url: string; body: unknown }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) })
      return new Response(JSON.stringify({ code: 0, data: { msg_id: 'kook_reply' } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const adapter = new KookAdapter(kookOptions(), fetchImpl)
    const receipt = await adapter.sendText({ channel: 'kook', account: 'kook-main', conversation: 'kook:direct:1', messageId: 'k1' }, 'hi', new AbortController().signal)
    expect(receipt).toEqual({ messageId: 'kook_reply' })
    expect(calls[0]?.url).toContain('/direct-message/create')
    expect(calls[0]?.body).toMatchObject({ target_id: '1', type: 9, quote: 'k1' })
  })
})
