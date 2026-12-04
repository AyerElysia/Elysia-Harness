import { WebSocketServer, type WebSocket } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { QqAdapter } from '../src/platforms/qq.ts'
import type { AdapterOptions, RawInbound } from '../src/platforms/base.ts'

const servers: WebSocketServer[] = []
const adapters: QqAdapter[] = []

afterEach(async () => {
  for (const adapter of adapters.splice(0)) await adapter.stop()
  for (const server of servers.splice(0)) await new Promise<void>(resolve => server.close(() => resolve()))
})

describe('QqAdapter', () => {
  it('normalizes an inbound group message and sends a reply', async () => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    servers.push(server)
    const address = await new Promise<{ port: number }>((resolve) => {
      server.once('listening', () => resolve(server.address() as { port: number }))
    })
    let peer: WebSocket | undefined
    const received: RawInbound[] = []
    server.on('connection', (socket) => {
      peer = socket
      socket.on('message', (data) => {
        const frame = JSON.parse(data.toString()) as { action?: string; echo?: string }
        if (frame.echo === undefined) return
        if (frame.action === 'get_login_info') {
          socket.send(JSON.stringify({ echo: frame.echo, status: 'ok', retcode: 0, data: { user_id: 10001 } }))
        } else if (frame.action === 'send_group_msg') {
          socket.send(JSON.stringify({ echo: frame.echo, status: 'ok', retcode: 0, data: { message_id: 9001 } }))
        }
      })
    })
    const options: AdapterOptions = {
      account: {
        id: 'qq-test', channel: 'qq', name: 'QQ test', enabled: true,
        createdAt: '', updatedAt: '', config: { mode: 'direct', host: '127.0.0.1', port: address.port },
      },
      secrets: {},
      callbacks: { onInbound: message => received.push(message), onStatus: () => {} },
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    }
    const adapter = new QqAdapter(options)
    adapters.push(adapter)
    await adapter.start()
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (peer !== undefined) {
          clearInterval(timer)
          resolve()
        }
      }, 10)
    })
    peer?.send(JSON.stringify({
      post_type: 'message', message_type: 'group', self_id: 10001, group_id: 20002,
      message_id: 'm1', user_id: 30003, sender: { user_id: 30003, nickname: 'A' },
      message: [{ type: 'text', data: { text: 'hello' } }],
    }))
    await new Promise<void>((resolve) => setTimeout(resolve, 50))
    expect(received).toHaveLength(1)
    expect(received[0]?.conversation).toEqual({ id: 'qq:group:20002', type: 'group' })
    expect(received[0]?.text).toBe('hello')
    const receipt = await adapter.sendText({
      channel: 'qq', account: 'qq-test', conversation: 'qq:group:20002', messageId: 'm1',
    }, 'world', new AbortController().signal)
    expect(receipt).toEqual({ messageId: '9001' })
  })
})