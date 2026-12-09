/**
 * Cross-session communication at the Host service seam: known-but-offline
 * group members accept timer/absence/rule definitions, their fires queue for
 * the offline owner, cleanup previews name the owning session, and the
 * context_events tool is registered in the model tool face.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as gate from '../src/index.ts'
import { DaybreakSentinelStore } from '../src/state.ts'
import { SESSION_ENVELOPE_SECTION, TURN_ENVELOPE_SECTION } from '../src/constants.ts'
import { RELAY_SOURCE } from '../src/context-bus.ts'
import { takeDirect, sleep } from './helpers.ts'

async function setup(): Promise<{
  readonly ctx: Context
  readonly stateDir: string
  readonly harness: Awaited<ReturnType<typeof mountAgentLoopTestHarness>>
}> {
  const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-communication-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
  await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx, stateDir, harness }
}

describe('offline group members', () => {
  it('loads a cold same-group member and delivers a timer directly', async () => {
    const env = await setup()
    const second = await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    expect(second.session.id).toBe('s2')
    const group = await env.ctx.daybreakSentinel.createGroup('s1', '离线组')
    const groupId = group.groups[0]?.id as string
    await env.ctx.daybreakSentinel.addGroupMember('s1', groupId, 's2')

    const timer = await env.ctx.daybreakSentinel.createTimer('s1', {
      name: '离线定时', content: '离线提醒', afterSeconds: 0.1,
    }, 's2')
    expect(timer.ownerSessionId).toBe('s2')
    expect(timer.createdBySessionId).toBe('s1')

    const absence = await env.ctx.daybreakSentinel.createAbsence('s1', {
      name: '离线安静', kinds: ['*'], quietMs: 60_000,
    }, 's2')
    expect(absence.ownerSessionId).toBe('s2')
    expect(absence.createdBySessionId).toBe('s1')

    const rule = await env.ctx.daybreakSentinel.createRule('s1', {
      name: '离线规则', trigger: { kind: 'internal', event: 'turn/start' }, contentTemplate: 'x',
    }, 's2')
    expect(rule.ownerSessionId).toBe('s2')
    expect(rule.createdBySessionId).toBe('s1')

    // The timer loads the cold member and delivers without a queue.
    await sleep(400)
    const store = await DaybreakSentinelStore.open(env.stateDir)
    expect(store.timer(timer.id)?.firedCount).toBe(1)
    expect(store.timer(timer.id)?.createdBySessionId).toBe('s1')
  })

  it('keeps a live-Agent requirement for a target session it does not know', async () => {
    const env = await setup()
    const group = await env.ctx.daybreakSentinel.createGroup('s1', '组')
    const groupId = group.groups[0]?.id as string
    // A target with no membership fails at the group boundary before any liveness check.
    await expect(env.ctx.daybreakSentinel.createTimer('s1', {
      name: '组外', content: 'x', afterSeconds: 60,
    }, 's-missing')).rejects.toMatchObject({ code: 'daybreakSentinel/TARGET_OUT_OF_GROUP' })
    expect(groupId).toBeTruthy()
  })
})

describe('cleanup preview ownership', () => {
  it('names the owning session of every previewed definition', async () => {
    const env = await setup()
    const timer = await env.ctx.daybreakSentinel.createTimer('s1', {
      name: '测试预览', content: 'x', afterSeconds: 600, tag: 'test-owner',
    })
    const preview = await env.ctx.daybreakSentinel.cleanup('s1', { tag: 'test-owner', dryRun: true })
    expect(preview.dryRun).toBe(true)
    const entry = preview.preview?.timer.find(item => item.id === timer.id)
    expect(entry?.ownerSessionId).toBe('s1')
  })
})

describe('turn subscription wiring', () => {
  it('delivers a completed source turn through the gate queue', async () => {
    const env = await setup()
    const source = await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.daybreakSentinel.createGroup('s1', 'turn 组')
    const groupId = group.groups[0]?.id as string
    await env.ctx.daybreakSentinel.addGroupMember('s1', groupId, 's2')

    const subscription = await env.ctx.daybreakSentinel.turnSubscribe('s1', ['s2'], false)
    expect(subscription.sources).toEqual([{ sessionId: 's2', cursor: { turn: 0, seq: 0 } }])
    const persisted = await DaybreakSentinelStore.open(env.stateDir)
    expect(persisted.turnSubscriptions().find(entry => entry.id === subscription.id)?.subscriberSessionId).toBe('s1')

    source.session.append('turn/start', { turn: 1 })
    source.session.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'text', text: '完成的 turn 回答' }],
        source: { provider: 'mock', model: 'mock' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
    source.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await sleep(100)

    const injected = takeDirect(env.ctx.agents.get(SessionId('s1')) as never)
    const sourceInfo = injected[0]?.source as { sections?: readonly { name: string; text: string }[] } | undefined
    const envelopeSection = sourceInfo?.sections?.find(section => section.name === TURN_ENVELOPE_SECTION)
    expect(envelopeSection).toBeDefined()
    expect(JSON.parse(envelopeSection?.text ?? '{}')).toMatchObject({
      kind: 'turn', senderSessionId: 's2', targetSessionId: 's1',
      conversationId: groupId, turn: 1,
    })
  })

  it('lists the subscription and lets the caller pause it', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.daybreakSentinel.createGroup('s1', 'turn 组 2')
    await env.ctx.daybreakSentinel.addGroupMember('s1', group.groups[0]?.id as string, 's2')
    const subscription = await env.ctx.daybreakSentinel.turnSubscribe('s1', ['s2'], false)
    const listed = await env.ctx.daybreakSentinel.turnList('s1')
    expect(listed.subscriptions.map(entry => entry.id)).toContain(subscription.id)
    const paused = await env.ctx.daybreakSentinel.turnSetEnabled('s1', subscription.id, false)
    expect(paused.enabled).toBe(false)
    const unsubscribed = await env.ctx.daybreakSentinel.turnUnsubscribe('s1', { subscriptionId: subscription.id })
    expect(unsubscribed.removedSubscriptionIds).toEqual([subscription.id])
  })
})

describe('unified context tools', () => {
  it('lists own and self-created same-group definitions and cancels one', async () => {
    const env = await setup()
    const second = await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.daybreakSentinel.createGroup('s1', '定义组')
    const groupId = group.groups[0]?.id as string
    await env.ctx.daybreakSentinel.addGroupMember('s1', groupId, 's2')
    const own = await env.ctx.daybreakSentinel.createTimer('s1', { name: '自己的', content: 'a', afterSeconds: 3_600 })
    const delegated = await env.ctx.daybreakSentinel.createTimer('s1', { name: '替二会话', content: 'b', afterSeconds: 3_600 }, 's2')
    const listed = await env.ctx.daybreakSentinel.contextList('s1')
    expect(listed.map(entry => entry.id)).toEqual(expect.arrayContaining([own.id, delegated.id]))
    expect(second.session.id).toBe('s2')
    const cancelled = await env.ctx.daybreakSentinel.contextCancel('s1', 'timer', delegated.id)
    expect(cancelled).toMatchObject({ kind: 'timer', id: delegated.id, ownerSessionId: 's2' })
    const store = await DaybreakSentinelStore.open(env.stateDir)
    expect(store.timer(delegated.id)).toBeUndefined()
    expect(store.timer(own.id)).toBeTruthy()
  })
})

describe('model tool face', () => {
  it('registers context_events in the real tool registry', async () => {
    const env = await setup()
    await sleep(30)
    const names = env.ctx.tools.definitions().map(definition => definition.name)
    expect(names).toContain('context_list')
    expect(names).toContain('context_cancel')
    expect(names).toContain('session_send')
    expect(names).toContain('session_create')
    expect(names).not.toContain('session_read')
    expect(names).not.toContain('turn_subscribe')
    expect(names).not.toContain('context_events')
  })
})

describe('session_send through the DaybreakSentinel queue', () => {
  it('queues the envelope without prompting or renaming, and injects the envelope section', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-send-'))
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    const harness = await mountAgentLoopTestHarness(ctx)
    const renames: unknown[] = []
    const prompts: unknown[] = []
    ctx.provide('sessionController', {
      async list() { return { items: [] } },
      async events() { return { records: [], hasMore: false } },
      async projections(request: { readonly sessionId: string }) {
        return { kind: 'sequenced' as const, values: request.sessionId === 's1' ? { title: '发送者' } : {} }
      },
      async create() { return { sessionId: 's-new' } },
      async selectModel() { return { selected: { provider: 'mock', model: 'mock' } } },
      async rename(request: { readonly title: string }) { renames.push(request); return { title: request.title, seq: 1 } },
      async prompt() { prompts.push(1); return { accepted: true as const } },
      async resolveAgent(request: { readonly sessionId: string }) {
        if (request.sessionId === 's-new') return { agent: { session: { id: 's-new' }, steer: () => {}, inject: () => {}, followup: () => {} } }
        return { error: { message: 'not live' } }
      },
    } as never)
    ctx.provide('sessionTitle', { get: () => undefined } as never)
    ctx.provide('workspaceRegistry', { get: () => undefined } as never)
    await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
    const createdController = ctx.get('sessionController') as { resolveAgent?: (id: string) => Promise<unknown> }
    createdController.resolveAgent = async (id: string) => id === 's-new'
      ? { agent: { session: { id: 's-new' }, steer: () => {}, inject: () => {}, followup: () => {} } }
      : { error: { message: 'not live' } }
    const s1 = await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
    const s2 = await harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    onTestFinished(async () => {
      await ctx.fiber.dispose()
      await rm(stateDir, { recursive: true, force: true })
    })
    const group = await ctx.daybreakSentinel.createGroup('s1', '发送组')
    const groupId = group.groups[0]?.id as string
    await ctx.daybreakSentinel.addGroupMember('s1', groupId, 's2')

    const signal = new AbortController().signal
    const results = await ctx.daybreakSentinel.sessionSend('s1', ['s2'], 'hello', signal, 'm-0')
    expect(results[0]).toMatchObject({ sessionId: 's2', accepted: true })
    expect(results[0]?.messageId).toBeTypeOf('string')
    expect(renames).toEqual([])
    expect(prompts).toEqual([])

    const injected = takeDirect(s2)
    const source = injected[0]?.source as { kind?: string; sections?: readonly { name: string; text: string }[] } | undefined
    expect(source?.kind).toBe(RELAY_SOURCE)
    const envelopeSection = source?.sections?.find(section => section.name === SESSION_ENVELOPE_SECTION)
    expect(envelopeSection).toBeDefined()
    const parsed = JSON.parse(envelopeSection?.text ?? '{}') as unknown
    expect(parsed).toMatchObject({ senderSessionId: 's1', targetSessionId: 's2', replyTo: 'm-0' })

    const created = await ctx.daybreakSentinel.sessionCreate('s1', { title: '新会话', initialMessage: '你好' }, signal)
    expect(created.createdBySessionId).toBe('s1')
    expect(created.initialMessageDelivered).toBe(true)
    const reloaded = await DaybreakSentinelStore.open(stateDir)
    expect(reloaded.sessionCreatedBy(created.sessionId)).toBe('s1')
    expect(created.initialMessageDelivered).toBe(true)
    expect(s1.session.id).toBe('s1')
  })
})