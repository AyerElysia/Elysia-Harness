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
import { ContextGateStore } from '../src/state.ts'
import { SESSION_ENVELOPE_SECTION, SESSION_MESSAGE_KIND, TURN_ENVELOPE_SECTION, TURN_MESSAGE_KIND } from '../src/constants.ts'
import { RELAY_SOURCE } from '../src/context-bus.ts'
import { firePreStep, sleep } from './helpers.ts'

async function setup(): Promise<{
  readonly ctx: Context
  readonly stateDir: string
  readonly harness: Awaited<ReturnType<typeof mountAgentLoopTestHarness>>
}> {
  const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-communication-'))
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
  it('accepts timer, absence, and rule definitions for a known but offline member', async () => {
    const env = await setup()
    env.ctx.sessions.create(SessionId('s2'), { meta: { cwd: env.stateDir } })
    const group = await env.ctx.contextGate.createGroup('s1', '离线组')
    const groupId = group.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s1', groupId, 's2')

    const timer = await env.ctx.contextGate.createTimer('s1', {
      name: '离线定时', content: '离线提醒', afterSeconds: 0.1,
    }, 's2')
    expect(timer.ownerSessionId).toBe('s2')
    expect(timer.createdBySessionId).toBe('s1')

    const absence = await env.ctx.contextGate.createAbsence('s1', {
      name: '离线安静', kinds: ['*'], quietMs: 60_000,
    }, 's2')
    expect(absence.ownerSessionId).toBe('s2')
    expect(absence.createdBySessionId).toBe('s1')

    const rule = await env.ctx.contextGate.createRule('s1', {
      name: '离线规则', trigger: { kind: 'internal', event: 'turn/start' }, contentTemplate: 'x',
    }, 's2')
    expect(rule.ownerSessionId).toBe('s2')
    expect(rule.createdBySessionId).toBe('s1')

    // The timer fires even though no Agent is live; delivery waits in the queue.
    await sleep(400)
    const store = await ContextGateStore.open(env.stateDir)
    expect(store.timer(timer.id)?.firedCount).toBe(1)
    expect(store.queue('s2').events.some(event => event.kind === 'agent.timer')).toBe(true)
    expect(store.timer(timer.id)?.createdBySessionId).toBe('s1')
  })

  it('keeps a live-Agent requirement for a target session it does not know', async () => {
    const env = await setup()
    const group = await env.ctx.contextGate.createGroup('s1', '组')
    const groupId = group.groups[0]?.id as string
    // A target with no membership fails at the group boundary before any liveness check.
    await expect(env.ctx.contextGate.createTimer('s1', {
      name: '组外', content: 'x', afterSeconds: 60,
    }, 's-missing')).rejects.toMatchObject({ code: 'contextGate/TARGET_OUT_OF_GROUP' })
    expect(groupId).toBeTruthy()
  })
})

describe('cleanup preview ownership', () => {
  it('names the owning session of every previewed definition', async () => {
    const env = await setup()
    const timer = await env.ctx.contextGate.createTimer('s1', {
      name: '测试预览', content: 'x', afterSeconds: 600, tag: 'test-owner',
    })
    const preview = await env.ctx.contextGate.cleanup('s1', { tag: 'test-owner', dryRun: true })
    expect(preview.dryRun).toBe(true)
    const entry = preview.preview?.timer.find(item => item.id === timer.id)
    expect(entry?.ownerSessionId).toBe('s1')
  })
})

describe('turn subscription wiring', () => {
  it('delivers a completed source turn through the gate queue', async () => {
    const env = await setup()
    const source = await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.contextGate.createGroup('s1', 'turn 组')
    const groupId = group.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s1', groupId, 's2')

    const subscription = await env.ctx.contextGate.turnSubscribe('s1', ['s2'], false)
    expect(subscription.sources).toEqual([{ sessionId: 's2', cursor: { turn: 0, seq: 0 } }])
    const persisted = await ContextGateStore.open(env.stateDir)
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

    const store = await ContextGateStore.open(env.stateDir)
    const queued = store.queue('s1').events.find(event => event.kind === TURN_MESSAGE_KIND)
    expect(queued?.params).toMatchObject({
      envelope: {
        kind: 'turn', senderSessionId: 's2', targetSessionId: 's1',
        conversationId: groupId, turn: 1,
      },
      text: '完成的 turn 回答',
    })
    expect(queued?.content).toEqual([{ type: 'text', text: '完成的 turn 回答' }])

    const { injected } = await firePreStep(env.ctx, env.ctx.agents.get(SessionId('s1')) as never)
    const sourceInfo = injected[0]?.source as { sections?: readonly { name: string; text: string }[] } | undefined
    expect(sourceInfo?.sections?.some(section => section.name === TURN_ENVELOPE_SECTION)).toBe(true)
  })

  it('lists the subscription and lets the caller pause it', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.contextGate.createGroup('s1', 'turn 组 2')
    await env.ctx.contextGate.addGroupMember('s1', group.groups[0]?.id as string, 's2')
    const subscription = await env.ctx.contextGate.turnSubscribe('s1', ['s2'], false)
    const listed = await env.ctx.contextGate.turnList('s1')
    expect(listed.subscriptions.map(entry => entry.id)).toContain(subscription.id)
    const paused = await env.ctx.contextGate.turnSetEnabled('s1', subscription.id, false)
    expect(paused.enabled).toBe(false)
    const unsubscribed = await env.ctx.contextGate.turnUnsubscribe('s1', { subscriptionId: subscription.id })
    expect(unsubscribed.removedSubscriptionIds).toEqual([subscription.id])
  })
})

describe('model tool face', () => {
  it('registers context_events in the real tool registry', async () => {
    const env = await setup()
    await sleep(30)
    const names = env.ctx.tools.definitions().map(definition => definition.name)
    expect(names).toContain('context_events')
    expect(names).toContain('session_send')
    expect(names).toContain('session_create')
    expect(names).toContain('turn_subscribe')
    expect(names).toContain('turn_unsubscribe')
    expect(names).toContain('turn_list')
    expect(SESSION_MESSAGE_KIND).toBe('agent.session.message')
  })
})

describe('session_send through the ContextGate queue', () => {
  it('queues the envelope without prompting or renaming, and injects the envelope section', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-send-'))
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
    } as never)
    ctx.provide('sessionTitle', { get: () => undefined } as never)
    ctx.provide('workspaceRegistry', { get: () => undefined } as never)
    await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
    const s1 = await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
    const s2 = await harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    onTestFinished(async () => {
      await ctx.fiber.dispose()
      await rm(stateDir, { recursive: true, force: true })
    })
    const group = await ctx.contextGate.createGroup('s1', '发送组')
    const groupId = group.groups[0]?.id as string
    await ctx.contextGate.addGroupMember('s1', groupId, 's2')

    const signal = new AbortController().signal
    const results = await ctx.contextGate.sessionSend('s1', ['s2'], 'hello', signal, 'm-0')
    expect(results[0]).toMatchObject({ sessionId: 's2', accepted: true, offline: false })
    expect(results[0]?.messageId).toBeTypeOf('string')
    expect(renames).toEqual([])
    expect(prompts).toEqual([])

    const store = await ContextGateStore.open(stateDir)
    const queued = store.queue('s2').events.find(event => event.kind === SESSION_MESSAGE_KIND)
    expect(queued?.params).toMatchObject({
      text: 'hello',
      envelope: { senderSessionId: 's1', senderTitle: '发送者', targetSessionId: 's2', replyTo: 'm-0' },
    })

    const { injected } = await firePreStep(ctx, s2)
    const message = injected[0]
    const source = message?.source as { kind?: string; sections?: readonly { name: string; text: string }[] } | undefined
    expect(source?.kind).toBe(RELAY_SOURCE)
    const envelopeSection = source?.sections?.find(section => section.name === SESSION_ENVELOPE_SECTION)
    expect(envelopeSection).toBeDefined()
    const parsed = JSON.parse(envelopeSection?.text ?? '{}') as unknown
    expect(parsed).toMatchObject({ senderSessionId: 's1', targetSessionId: 's2', replyTo: 'm-0' })

    const created = await ctx.contextGate.sessionCreate('s1', { title: '新会话', initialMessage: '你好' }, signal)
    expect(created.createdBySessionId).toBe('s1')
    expect(created.initialMessageQueued).toBe(true)
    const reloaded = await ContextGateStore.open(stateDir)
    expect(reloaded.sessionCreatedBy(created.sessionId)).toBe('s1')
    const initial = reloaded.queue(created.sessionId).events.find(event => event.kind === SESSION_MESSAGE_KIND)
    expect(initial).toBeTruthy()
    expect(s1.session.id).toBe('s1')
  })
})
