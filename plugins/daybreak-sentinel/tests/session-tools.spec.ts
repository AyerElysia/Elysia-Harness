/**
 * Session tools: group-scoped listing, history, queue-backed send, and create
 * against a structural Session Controller; no live DSH Agent is required here.
 *
 * `session_send` deliberately does not call `sessionController.prompt`. These
 * specs assert the envelope, per-target receipts, offline acceptance, reply
 * traceability, title preservation, and human-vs-cross-session history reads.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { DaybreakSentinelStore } from '../src/state.ts'
import { GroupService } from '../src/groups.ts'
import { SessionTools, type SessionDeliveryRequest } from '../src/session-tools.ts'
import { RELAY_SOURCE } from '../src/context-bus.ts'
import { SESSION_ENVELOPE_SECTION } from '../src/constants.ts'

interface FakeController {
  list(request: { readonly cursor?: string }): Promise<{ readonly items: readonly Record<string, unknown>[] }>
  events(request: { readonly address: { readonly sessionId: string } }): Promise<{
    readonly records: readonly {
      readonly type: 'event'
      readonly event: { readonly type: string; readonly seq: number; readonly time: number; readonly data: unknown }
    }[]
    readonly hasMore: boolean
  }>
  projections(request: { readonly sessionId: string }): Promise<{ readonly kind: 'sequenced'; readonly values: { readonly title?: string } }>
  create(): Promise<{ readonly sessionId: string; readonly agentPreset?: string }>
  selectModel(): Promise<{ readonly selected: { readonly provider: string; readonly model: string } }>
  rename(request: { readonly sessionId: string; readonly title: string }): Promise<{ readonly title: string; readonly seq: number }>
  prompt(): Promise<{ readonly accepted: true }>
}

interface HarnessOptions {
  readonly blankTargets?: readonly string[]
  readonly events?: (sessionId: string) => readonly {
    readonly type: 'event'
    readonly event: { readonly type: string; readonly seq: number; readonly time: number; readonly data: unknown }
  }[]
  readonly failTargets?: readonly string[]
}

function makeHarness(options: HarnessOptions = {}) {
  const delivered: SessionDeliveryRequest[] = []
  const prompts: unknown[] = []
  const renames: unknown[] = []
  const blank = new Set(options.blankTargets ?? [])
  const fail = new Set(options.failTargets ?? [])
  const controller: FakeController = {
    async list() {
      return {
        items: ['s1', 's2', 's3'].map((sessionId, index) => ({
          sessionId, updatedAt: index, running: true, blank: false, cwd: '/tmp',
        })),
      }
    },
    async events(request) {
      return { records: options.events?.(request.address.sessionId) ?? [], hasMore: false }
    },
    async projections() {
      return { kind: 'sequenced' as const, values: { title: 'T' } }
    },    async create() { return { sessionId: 's4', agentPreset: 'mock-preset' } },
    async selectModel() { return { selected: { provider: 'mock', model: 'mock' } } },
    async prompt() { prompts.push(true); return { accepted: true as const } },
    async rename(request) { renames.push(request); return { title: request.title, seq: 2 } },
  }
  const services: Record<string, unknown> = {
    sessionController: controller,
    workspaceRegistry: { get: () => undefined },
    llm: { async resolveCallConfig() { return {} } },
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
  }
  const ctx = { get: (name: string) => services[name] } as unknown as Context
  return { ctx, delivered, prompts, renames, blank, fail }
}

async function makeTools(options: HarnessOptions = {}, titles: Readonly<Record<string, string | undefined>> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-session-tools-'))
  onTestFinished(async () => { await rm(dir, { recursive: true, force: true }) })
  const store = await DaybreakSentinelStore.open(dir)
  const groups = new GroupService(store)
  const group = await groups.create('s1', '团队')
  for (const member of ['s2', 's3']) await groups.addMember('s1', group.id, member)
  const harness = makeHarness(options)
  // A per-session title map keeps the blank-target case observable.
  const controller = harness.ctx.get('sessionController') as FakeController
  controller.projections = async (request) => {
    const title = titles[request.sessionId]
    return { kind: 'sequenced' as const, values: title === undefined ? {} : { title } }
  }
  const originalEvents = controller.events.bind(controller)
  controller.events = async request => ({
    ...(await originalEvents(request)),
    records: options.events?.(request.address.sessionId) ?? [],
  })
  const tools = new SessionTools(harness.ctx, store, groups, {
    deliver: async (request) => {
      if (harness.fail.has(request.targetSessionId)) throw new Error('目标队列不可用')
      harness.delivered.push(request)
      return { delivered: true }
    },
  })
  return { tools, store, group, ...harness }
}

describe('session tools', () => {
  it('allows a direct self target inside the caller group', async () => {
    const env = await makeTools({}, { s1: 'T' })
    const signal = new AbortController().signal
    const sent = await env.tools.send('s1', ['s1'], 'self note', signal)
    expect(sent[0]).toMatchObject({ sessionId: 's1', accepted: true })
    expect(env.delivered.at(-1)?.envelope.targetSessionId).toBe('s1')
  })

  it('lists, reads, sends directly, and creates inside one group only', async () => {
    const env = await makeTools({}, { s1: 'T' })
    const signal = new AbortController().signal
    const listed = await env.tools.list('s1', signal)
    expect(listed.map(item => item.sessionId)).toEqual(['s1', 's2', 's3'])

    const read = await env.tools.read('s1', 's2', 10, signal)
    expect(read.messages).toEqual([])
    await expect(env.tools.read('s1', 's4', 10, signal)).rejects.toMatchObject({ code: 'SESSION_OUT_OF_GROUP' })

    const sent = await env.tools.send('s1', ['s2'], 'hello', signal)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      sessionId: 's2', accepted: true,
    })
    expect(sent[0]?.messageId).toBeTypeOf('string')
    expect(env.prompts).toEqual([])
    expect(env.renames).toEqual([])
    const envelope = env.delivered[0]?.envelope
    expect(envelope).toMatchObject({
      senderSessionId: 's1',
      senderTitle: 'T',
      targetSessionId: 's2',
      conversationId: env.delivered[0]?.envelope.messageId,
    })
    expect(envelope?.messageId).toBe(sent[0]?.messageId)
    expect(envelope?.replyTo).toBeUndefined()

    const replied = await env.tools.send('s1', ['s2'], 'reply', signal, sent[0]?.messageId as string)
    expect(replied[0]?.accepted).toBe(true)
    const replyEnvelope = env.delivered[1]?.envelope
    expect(replyEnvelope?.conversationId).toBe(sent[0]?.messageId)
    expect(replyEnvelope?.replyTo).toBe(sent[0]?.messageId)

    await expect(env.tools.send('s1', ['s4'], 'x', signal)).rejects.toMatchObject({ code: 'SESSION_OUT_OF_GROUP' })

    const created = await env.tools.create('s1', { title: '新会话', initialMessage: '你好' }, signal)
    expect(created.sessionId).toBe('s4')
    expect(created.groupId).toBe(env.group.id)
    expect(created.createdBySessionId).toBe('s1')
    expect(created.initialMessageDelivered).toBe(true)
    expect(env.store.groupOf('s4')).toBe(env.group.id)
    expect(env.store.sessionCreatedBy('s4')).toBe('s1')
    const initial = env.delivered.find(entry => entry.targetSessionId === 's4')
    expect(initial?.text).toBe('你好')
    expect(initial?.envelope.senderSessionId).toBe('s1')
  })

  it('creates a session without an initial message', async () => {
    const env = await makeTools({}, { s1: 'T' })
    const signal = new AbortController().signal
    const created = await env.tools.create('s1', { title: '空白会话' }, signal)
    expect(created.sessionId).toBe('s4')
    expect(created.createdBySessionId).toBe('s1')
    expect(created.initialMessageDelivered).toBeUndefined()
    expect(env.delivered.find(entry => entry.targetSessionId === 's4')).toBeUndefined()
    expect(env.store.sessionCreatedBy('s4')).toBe('s1')
  })

  it('preserves a blank target title on a same-group target', async () => {
    const env = await makeTools({ blankTargets: ['s2'] }, { s1: '发送者' })
    const signal = new AbortController().signal
    const results = await env.tools.send('s1', ['s2'], '一段很长很长的正文'.repeat(20), signal)
    expect(results[0]).toMatchObject({ accepted: true })
    expect(results[0]?.title).toBeUndefined()
    expect(env.renames).toEqual([])
    expect(env.prompts).toEqual([])
  })

  it('carries replyTo through the envelope', async () => {
    const env = await makeTools({}, { s1: '发送者' })
    const signal = new AbortController().signal
    const results = await env.tools.send('s1', ['s2'], '回复你', signal, 'msg-0')
    expect(results[0]?.accepted).toBe(true)
    expect(env.delivered[0]?.envelope.replyTo).toBe('msg-0')
  })

  it('returns one receipt per target with partial failures', async () => {
    const env = await makeTools({ failTargets: ['s3'] }, { s1: '发送者' })
    const results = await env.tools.send('s1', ['s2', 's3'], '群发', new AbortController().signal)
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ sessionId: 's2', accepted: true })
    expect(results[1]).toMatchObject({ sessionId: 's3', accepted: false, error: '目标队列不可用' })
  })

  it('reads every message and distinguishes human input from a cross-session envelope', async () => {
    const envelope = {
      senderSessionId: 's1', senderTitle: '发送者', targetSessionId: 's2',
      messageId: 'm-1', conversationId: 'g-1', replyTo: 'm-0',
    }
    const env = await makeTools({
      events: () => [
        { type: 'event', event: { type: 'user/message', seq: 1, time: 10, data: { content: [{ type: 'text', text: '人类输入' }] } } },
        {
          type: 'event',
          event: {
            type: 'user/message', seq: 2, time: 20,
            data: {
              content: [{ type: 'text', text: '跨会话正文' }],
              source: { kind: RELAY_SOURCE, form: 'snapshot', sections: [{ name: SESSION_ENVELOPE_SECTION, text: JSON.stringify(envelope) }] },
            },
          },
        },
        { type: 'event', event: { type: 'assistant/message', seq: 3, time: 30, data: { content: [{ type: 'text', text: '回答' }] } } },
      ],
    }, { s1: '发送者' })
    const read = await env.tools.read('s1', 's2', 10, new AbortController().signal)
    expect(read.messages).toHaveLength(3)
    expect(read.messages.map(message => message.source)).toEqual(['human', 'cross-session', 'assistant'])
    expect(read.messages[1]?.envelope).toEqual(envelope)
    expect(read.messages[2]?.text).toBe('回答')
  })
})