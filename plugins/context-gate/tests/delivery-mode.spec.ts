/**
 * Delivery-path configuration: every definition family chooses direct insertion
 * (the default) or the queue buffer, and the external-publish path is a Host
 * setting.
 *
 * Direct insertion writes the event body into the target Session immediately.
 * The queue buffer keeps the body until the target's next pre-step, so only a
 * wake-up placeholder appears before that step.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as gate from '../src/index.ts'
import { ContextGateStore } from '../src/state.ts'
import { ruleKind } from '../src/rules.ts'
import { firePreStep, takeDirect, sleep, textOf } from './helpers.ts'

interface Env {
  readonly ctx: Context
  readonly stateDir: string
  readonly agent: Agent
  readonly harness: Awaited<ReturnType<typeof mountAgentLoopTestHarness>>
}

async function setup(): Promise<Env> {
  const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-delivery-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
  const agent = await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx, stateDir, agent, harness }
}

/** Concatenated text of every relay message the target already holds. */
function insertedText(agent: Agent): string {
  return takeDirect(agent).map(textOf).join('\n')
}

describe('definition delivery path', () => {
  it('inserts a timer directly by default and keeps a queued timer buffered', async () => {
    const env = await setup()
    const direct = await env.ctx.contextGate.createTimer('s1', {
      name: '直接', content: '直接插入正文', afterSeconds: 0.1,
    })
    await sleep(240)
    expect(insertedText(env.agent)).toContain('直接插入正文')
    expect((await env.ctx.contextGate.timers('s1')).timers.find(entry => entry.id === direct.id)?.delivery).toBeUndefined()

    const queued = await env.ctx.contextGate.createTimer('s1', {
      name: '排队', content: '排队缓冲正文', afterSeconds: 0.1, delivery: 'queue', wake: false,
    })
    await sleep(240)
    expect(insertedText(env.agent)).not.toContain('排队缓冲正文')
    const store = await ContextGateStore.open(env.stateDir)
    expect(store.queue('s1').events.some(event => event.kind === 'agent.timer')).toBe(true)
    expect(store.timer(queued.id)?.delivery).toBe('queue')

    const { injected } = await firePreStep(env.ctx, env.agent)
    expect(injected.map(message => textOf(message)).join('\n')).toContain('排队缓冲正文')
  })

  it('keeps a queued absence reminder buffered and inserts a direct one', async () => {
    const env = await setup()
    await env.ctx.contextGate.createAbsence('s1', {
      name: '直接安静', kinds: ['demo.never'], quietMs: 60, delivery: 'direct',
    })
    const deadline = Date.now() + 2_000
    let text = ''
    while (Date.now() < deadline) {
      await sleep(60)
      text = insertedText(env.agent)
      if (text.includes('安静提醒')) break
    }
    expect(text).toContain('安静提醒')

    await env.ctx.contextGate.createAbsence('s1', {
      name: '排队安静', kinds: ['demo.never2'], quietMs: 60, delivery: 'queue',
    })
    // The buffer is the deterministic evidence: an active queued event may be
    // drained by a real turn the wake-up opens, so the stored path and the log
    // outcome are what distinguish queue from direct insertion.
    await sleep(120)
    const store = await ContextGateStore.open(env.stateDir)
    expect(store.absences().find(entry => entry.name === '排队安静')?.delivery).toBe('queue')
    expect(store.events('s1').some(entry => entry.kind === 'agent.absence' && (entry.detail ?? '').startsWith('queue accepted')))
      .toBe(true)
  })

  it('publishes a direct rule into the owner without waiting for a pre-step', async () => {
    const env = await setup()
    const rule = await env.ctx.contextGate.createRule('s1', {
      name: '直接规则',
      trigger: { kind: 'internal', event: 'turn/start' },
      contentTemplate: '直接规则正文',
      delivery: 'direct',
    })
    await env.ctx.contextGate.setContext('s1', ruleKind(rule.id), true)
    env.agent.session.append('turn/start', { turn: 3 })
    await sleep(160)
    expect(insertedText(env.agent)).toContain('直接规则正文')
    expect((await env.ctx.contextGate.rulesFor('s1')).find(entry => entry.id === rule.id)?.fireCount).toBe(1)
  })

  it('keeps a queued rule event in the buffer until the next pre-step', async () => {
    const env = await setup()
    const rule = await env.ctx.contextGate.createRule('s1', {
      name: '排队规则',
      trigger: { kind: 'internal', event: 'turn/start' },
      contentTemplate: '排队规则正文',
      delivery: 'queue',
      wake: false,
    })
    await env.ctx.contextGate.setContext('s1', ruleKind(rule.id), true)
    env.agent.session.append('turn/start', { turn: 4 })
    await sleep(160)
    expect(insertedText(env.agent)).not.toContain('排队规则正文')
    const { injected } = await firePreStep(env.ctx, env.agent)
    expect(injected.map(message => textOf(message)).join('\n')).toContain('排队规则正文')
  })
})

describe('cross-session delivery path', () => {
  it('reports the path per target and buffers a queued send', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-delivery-send-'))
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    const harness = await mountAgentLoopTestHarness(ctx)
    // Session tools mount only when the Session-facing services exist; provide
    // the structural faces the group listing and title reads need.
    ctx.provide('sessionController', {
      async list() { return { items: [] } },
      async events() { return { records: [], hasMore: false } },
      async projections() { return { kind: 'sequenced' as const, values: {} } },
      async create() { return { sessionId: 's-new' } },
      async selectModel() { return { selected: { provider: 'mock', model: 'mock' } } },
      async rename(request: { readonly title: string }) { return { title: request.title, seq: 1 } },
      async prompt() { return { accepted: true as const } },
      async resolveAgent() { return { error: { message: 'not live' } } },
    } as never)
    ctx.provide('sessionTitle', { get: () => undefined } as never)
    ctx.provide('workspaceRegistry', { get: () => undefined } as never)
    await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
    await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
    const second = await harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    onTestFinished(async () => {
      await ctx.fiber.dispose()
      await rm(stateDir, { recursive: true, force: true })
    })
    const group = await ctx.contextGate.createGroup('s1', '投递组')
    const groupId = group.groups[0]?.id as string
    await ctx.contextGate.addGroupMember('s1', groupId, 's2')

    const signal = new AbortController().signal
    const direct = await ctx.contextGate.sessionSend('s1', ['s2'], '直接消息', signal, undefined, 'direct')
    expect(direct[0]).toMatchObject({ sessionId: 's2', accepted: true, delivery: 'direct' })
    expect(insertedText(second)).toContain('直接消息')

    const queued = await ctx.contextGate.sessionSend('s1', ['s2'], '排队消息', signal, undefined, 'queue')
    expect(queued[0]).toMatchObject({ sessionId: 's2', accepted: true, delivery: 'queue' })
    expect(insertedText(second)).not.toContain('排队消息')
    const store = await ContextGateStore.open(stateDir)
    expect(store.queue('s2').events.some(event => event.kind === 'agent.session.message')).toBe(true)
  })
})

describe('external publication path', () => {
  it('uses the Host setting for contextGate.publish()', async () => {
    const env = await setup()
    const dispose = env.ctx.contextGate.registerContextKind({
      kind: 'demo.external',
      nameZh: '外部事件',
      description: 'external channel fixture',
    })
    onTestFinished(() => { dispose() })
    await env.ctx.contextGate.setContext('s1', 'demo.external', true)

    expect((await env.ctx.contextGate.settings()).publishDelivery).toBe('direct')
    await env.ctx.contextGate.publish({ kind: 'demo.external', source: 'channel', summary: '默认直接', active: false })
    expect(insertedText(env.agent)).toContain('默认直接')

    await env.ctx.contextGate.updateSettings('s1', [], 'queue')
    expect((await env.ctx.contextGate.settings()).publishDelivery).toBe('queue')
    await env.ctx.contextGate.publish({ kind: 'demo.external', source: 'channel', summary: '切换排队', active: false })
    expect(insertedText(env.agent)).not.toContain('切换排队')
    const store = await ContextGateStore.open(env.stateDir)
    expect(store.queue('s1').events.some(event => event.kind === 'demo.external')).toBe(true)
  })
})

describe('turn subscription delivery path', () => {
  it('stores the selected path on the subscription', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.contextGate.createGroup('s1', 'turn 投递组')
    await env.ctx.contextGate.addGroupMember('s1', group.groups[0]?.id as string, 's2')

    const subscription = await env.ctx.contextGate.turnSubscribe('s1', ['s2'], true, 'queue')
    expect(subscription.delivery).toBe('queue')
    const persisted = await ContextGateStore.open(env.stateDir)
    expect(persisted.turnSubscriptions().find(entry => entry.id === subscription.id)?.delivery).toBe('queue')

    const listed = await env.ctx.contextGate.turnList('s1')
    expect(listed.subscriptions.find(entry => entry.id === subscription.id)?.delivery).toBe('queue')
  })
})
