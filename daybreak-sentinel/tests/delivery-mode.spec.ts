/**
 * Delivery-path configuration: every definition family chooses direct insertion
 * (the default) or the queue buffer, and an external-event subscription stores
 * its own delivery path.
 *
 * Direct insertion writes the event body into the target's next step: an active
 * event also wakes an idle Agent, a passive event waits without waking it. The
 * queue buffer never enters a running turn: it merges several events into one
 * snapshot once the Agent is idle, whose body is rendered once.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Context } from '@deepseek-ai/cordis'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as gate from '../src/index.ts'
import { ContextBus, type ContextAgent } from '../src/context-bus.ts'
import { DaybreakSentinelStore } from '../src/state.ts'
import { ruleKind } from '../src/rules.ts'
import { firePreStep, newSession, sleep, takeDirect, testAgent, textOf } from './helpers.ts'

interface Env {
  readonly ctx: Context
  readonly stateDir: string
  readonly agent: Agent
  readonly harness: Awaited<ReturnType<typeof mountAgentLoopTestHarness>>
}

async function setup(): Promise<Env> {
  const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-delivery-'))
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

interface DirectEnv {
  readonly ctx: Context
  readonly bus: ContextBus
  readonly session: Session
  readonly store: DaybreakSentinelStore
  readonly steers: UserMessage[]
  readonly injects: UserMessage[]
  readonly followups: UserMessage[]
}

/**
 * A structural Agent whose step and turn sinks are observable. `steer` is the
 * next-step insert that also wakes an idle Agent, `inject` is the same insert
 * without the wake, and `followup` is the next-turn list direct delivery must
 * no longer use.
 */
async function setupDirectBus(batchMs = 20, maxWaitMs = 100): Promise<DirectEnv> {
  const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-delivery-direct-'))
  const store = await DaybreakSentinelStore.open(stateDir)
  const ctx = new Context()
  const session = newSession('s-direct')
  const steers: UserMessage[] = []
  const injects: UserMessage[] = []
  const followups: UserMessage[] = []
  const agent: ContextAgent = {
    session,
    status: 'idle',
    steer(message) { steers.push(message) },
    inject(message) { injects.push(message) },
    followup(message) { followups.push(message) },
  }
  const bus = new ContextBus({
    ctx,
    store,
    agentOf: () => agent,
    candidates: () => [session.id],
    defaults: { ttlMs: 15 * 60_000, maxBytes: 65_536, maxQueueDepth: 64 },
    maxEventsPerSnapshot: 16,
    maxSnapshotBytes: 8_192,
    batchMs,
    maxWaitMs,
  })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx, bus, session, store, steers, injects, followups }
}

interface MergeEnv {
  readonly ctx: Context
  readonly bus: ContextBus
  readonly session: Session
  readonly agent: Agent
  readonly injects: UserMessage[]
}

/** A bus that closes its quiet window on an idle Agent without a real turn. */
async function setupMergeBus(): Promise<MergeEnv> {
  const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-delivery-merge-'))
  const store = await DaybreakSentinelStore.open(stateDir)
  const ctx = new Context()
  const session = newSession('s-merge')
  const injects: UserMessage[] = []
  const { agent } = testAgent(session, () => {}, message => injects.push(message))
  const bus = new ContextBus({
    ctx,
    store,
    agentOf: () => agent,
    candidates: () => [session.id],
    defaults: { ttlMs: 15 * 60_000, maxBytes: 65_536, maxQueueDepth: 64 },
    maxEventsPerSnapshot: 16,
    maxSnapshotBytes: 8_192,
    batchMs: 20,
    maxWaitMs: 100,
  })
  await store.setContext(session.id, 'demo.merge', true)
  bus.registerKind({
    kind: 'demo.merge',
    nameZh: '合并事件',
    description: 'Queue merge fixture.',
    activeByDefault: false,
  })
  bus.attach()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx, bus, session, agent, injects }
}

describe('direct event insertion', () => {
  it('steers an active direct event into the next step, not the next turn', async () => {
    const env = await setupDirectBus()
    await env.bus.deliverNow(env.session.id, {
      kind: 'agent.timer',
      source: 'test',
      summary: '活动直接事件',
      content: [{ type: 'text', text: '活动事件正文' }],
      active: true,
    })
    expect(env.steers).toHaveLength(1)
    expect(env.injects).toHaveLength(0)
    expect(env.followups).toHaveLength(0)
    expect(textOf(env.steers[0] as UserMessage)).toContain('活动事件正文')
    expect(textOf(env.steers[0] as UserMessage)).toContain('活动直接事件')
    // The summary block ends with a newline so a text renderer that joins
    // blocks without a separator keeps the body on its own line.
    expect((env.steers[0] as UserMessage).content[0]).toMatchObject({ type: 'text', text: '[context] 活动直接事件\n' })
  })

  it('injects a passive direct event without waking the Agent', async () => {
    const env = await setupDirectBus()
    await env.bus.deliverNow(env.session.id, {
      kind: 'agent.timer',
      source: 'test',
      summary: '被动直接事件',
      content: [{ type: 'text', text: '被动事件正文' }],
      active: false,
    })
    expect(env.injects).toHaveLength(1)
    expect(env.steers).toHaveLength(0)
    expect(env.followups).toHaveLength(0)
    expect(textOf(env.injects[0] as UserMessage)).toContain('被动事件正文')
  })
})

describe('queue merge', () => {
  it('merges queued events into one snapshot whose body appears once', async () => {
    const env = await setupMergeBus()
    await env.bus.publish({
      kind: 'demo.merge',
      source: 'test',
      summary: '第一条',
      params: { body: '合并正文甲' },
      content: [{ type: 'text', text: '合并正文甲' }],
    })
    await env.bus.publish({
      kind: 'demo.merge',
      source: 'test',
      summary: '第二条',
      params: { body: '合并正文乙' },
      content: [{ type: 'text', text: '合并正文乙' }],
    })
    // Both events are passive, so the idle Agent receives one merged snapshot
    // after the quiet window closes instead of a pre-step drain.
    await sleep(120)
    expect(env.injects).toHaveLength(1)
    const merged = textOf(env.injects[0] as UserMessage)
    expect(merged).toContain('第一条')
    expect(merged).toContain('第二条')
    expect(merged.match(/合并正文甲/g)).toHaveLength(1)
    expect(merged.match(/合并正文乙/g)).toHaveLength(1)
    // The body is carried by the content block, so the visible section omits
    // params; the source sections keep the full render for reconstruction.
    expect(merged).not.toContain('params:')
    expect(JSON.stringify(env.injects[0]?.source)).toContain('params:')
  })
})

describe('queue lifetime', () => {
  it('keeps an owner-only queued event for at least the context TTL', async () => {
    // Long windows keep the wake timer from draining the queue before the
    // assertions; the test disposes the bus itself to cancel that timer.
    const env = await setupDirectBus(60_000, 60_000)
    try {
      await env.bus.deliver(env.session.id, {
        kind: 'agent.timer',
        source: 'test',
        summary: '短 TTL 定时器',
        active: false,
        ttlMs: 60_000,
      }, 'queue')
      await env.bus.deliver(env.session.id, {
        kind: 'agent.absence',
        source: 'test',
        summary: '长 TTL 事件',
        active: false,
        ttlMs: 30 * 60_000,
      }, 'queue')
      const events = env.store.queue(env.session.id).events
      expect(events.find(event => event.summary === '短 TTL 定时器')?.ttlMs).toBe(15 * 60_000)
      expect(events.find(event => event.summary === '长 TTL 事件')?.ttlMs).toBe(30 * 60_000)
    } finally {
      env.bus.dispose()
    }
  })
})

describe('cold queue target', () => {
  it('loads a cold target so a queued event still wakes it', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-delivery-cold-'))
    const store = await DaybreakSentinelStore.open(stateDir)
    const ctx = new Context()
    const session = newSession('s-cold')
    const followups: UserMessage[] = []
    const agent: ContextAgent = {
      session,
      status: 'idle',
      steer() {},
      inject() {},
      followup(message) { followups.push(message) },
    }
    let loaded: ContextAgent | undefined
    const bus = new ContextBus({
      ctx,
      store,
      agentOf: () => loaded,
      ensureAgent: async () => {
        loaded = agent
        return agent
      },
      candidates: () => [session.id],
      defaults: { ttlMs: 15 * 60_000, maxBytes: 65_536, maxQueueDepth: 64 },
      maxEventsPerSnapshot: 16,
      maxSnapshotBytes: 8_192,
      batchMs: 20,
      maxWaitMs: 100,
    })
    onTestFinished(async () => {
      bus.dispose()
      await ctx.fiber.dispose()
      await rm(stateDir, { recursive: true, force: true })
    })
    await bus.deliver(session.id, {
      kind: 'agent.session.message',
      source: 'test',
      summary: '冷会话消息',
      active: true,
    }, 'queue')
    await sleep(80)
    expect(loaded).toBe(agent)
    expect(followups).toHaveLength(1)
    expect(textOf(followups[0] as UserMessage)).toContain('are queued for this session')
    expect(store.queue(session.id).events).toHaveLength(1)
  })
})

describe('startup queue recovery', () => {
  it('re-arms a persisted queue whose target is cold', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-delivery-restart-'))
    const ctx = new Context()
    const session = newSession('s-restart')
    const defaults = { ttlMs: 15 * 60_000, maxBytes: 65_536, maxQueueDepth: 64 }
    const firstStore = await DaybreakSentinelStore.open(stateDir)
    const first = new ContextBus({
      ctx,
      store: firstStore,
      agentOf: () => undefined,
      candidates: () => [session.id],
      defaults,
      maxEventsPerSnapshot: 16,
      maxSnapshotBytes: 8_192,
      batchMs: 20,
      maxWaitMs: 100,
    })
    await first.deliver(session.id, {
      kind: 'agent.session.message',
      source: 'test',
      summary: '重启前排队',
      active: true,
    }, 'queue')
    first.dispose()

    const store = await DaybreakSentinelStore.open(stateDir)
    const followups: UserMessage[] = []
    let loaded: ContextAgent | undefined
    const agent: ContextAgent = {
      session,
      status: 'idle',
      steer() {},
      inject() {},
      followup(message) { followups.push(message) },
    }
    const bus = new ContextBus({
      ctx,
      store,
      agentOf: () => loaded,
      ensureAgent: async () => {
        loaded = agent
        return agent
      },
      candidates: () => [session.id],
      defaults,
      maxEventsPerSnapshot: 16,
      maxSnapshotBytes: 8_192,
      batchMs: 20,
      maxWaitMs: 100,
    })
    onTestFinished(async () => {
      bus.dispose()
      await ctx.fiber.dispose()
      await rm(stateDir, { recursive: true, force: true })
    })
    expect(followups).toHaveLength(0)
    bus.recover()
    await sleep(80)
    expect(followups).toHaveLength(1)
    expect(textOf(followups[0] as UserMessage)).toContain('are queued for this session')
  })
})

describe('definition delivery path', () => {
  it('inserts a timer directly by default and buffers a queued timer until idle', async () => {
    const env = await setup()
    const direct = await env.ctx.daybreakSentinel.createTimer('s1', {
      name: '直接', content: '直接插入正文', afterSeconds: 0.1,
    })
    await sleep(240)
    expect(insertedText(env.agent)).toContain('直接插入正文')
    expect((await env.ctx.daybreakSentinel.timers('s1')).timers.find(entry => entry.id === direct.id)?.delivery).toBeUndefined()

    const queued = await env.ctx.daybreakSentinel.createTimer('s1', {
      name: '排队', content: '排队缓冲正文', afterSeconds: 0.1, delivery: 'queue', wake: false,
    })
    await sleep(240)
    // The passive buffer closes while the Agent is idle: the merged snapshot is
    // inserted into the pending surface, and the queue no longer holds it.
    expect(insertedText(env.agent)).toContain('排队缓冲正文')
    const store = await DaybreakSentinelStore.open(env.stateDir)
    expect(store.queue('s1').events.some(event => event.kind === 'agent.timer')).toBe(false)
    expect(store.timer(queued.id)?.delivery).toBe('queue')

    const { injected } = await firePreStep(env.ctx, env.agent)
    expect(injected).toHaveLength(0)
  })

  it('keeps a queued absence reminder buffered and inserts a direct one', async () => {
    const env = await setup()
    await env.ctx.daybreakSentinel.createAbsence('s1', {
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

    await env.ctx.daybreakSentinel.createAbsence('s1', {
      name: '排队安静', kinds: ['demo.never2'], quietMs: 60, delivery: 'queue',
    })
    // The buffer is the deterministic evidence: an active queued event may be
    // drained by a real turn the wake-up opens, so the stored path and the log
    // outcome are what distinguish queue from direct insertion.
    await sleep(120)
    const store = await DaybreakSentinelStore.open(env.stateDir)
    expect(store.absences().find(entry => entry.name === '排队安静')?.delivery).toBe('queue')
    expect(store.events('s1').some(entry => entry.kind === 'agent.absence' && (entry.detail ?? '').startsWith('queue accepted')))
      .toBe(true)
  })

  it('publishes a direct rule into the owner without waiting for a pre-step', async () => {
    const env = await setup()
    const rule = await env.ctx.daybreakSentinel.createRule('s1', {
      name: '直接规则',
      trigger: { kind: 'internal', event: 'turn/start' },
      contentTemplate: '直接规则正文',
      delivery: 'direct',
    })
    await env.ctx.daybreakSentinel.setContext('s1', ruleKind(rule.id), true)
    env.agent.session.append('turn/start', { turn: 3 })
    await sleep(160)
    expect(insertedText(env.agent)).toContain('直接规则正文')
    expect((await env.ctx.daybreakSentinel.rulesFor('s1')).find(entry => entry.id === rule.id)?.fireCount).toBe(1)
  })

  it('inserts a queued rule event into the idle Agent without waking a turn', async () => {
    const env = await setup()
    const rule = await env.ctx.daybreakSentinel.createRule('s1', {
      name: '排队规则',
      trigger: { kind: 'internal', event: 'turn/start' },
      contentTemplate: '排队规则正文',
      delivery: 'queue',
      wake: false,
    })
    await env.ctx.daybreakSentinel.setContext('s1', ruleKind(rule.id), true)
    env.agent.session.append('turn/start', { turn: 4 })
    await sleep(160)
    // The buffer closes its quiet window while the Agent is idle, so the merged
    // snapshot is inserted into the pending surface without opening a turn.
    expect(insertedText(env.agent)).toContain('排队规则正文')
    const store = await DaybreakSentinelStore.open(env.stateDir)
    expect(store.queue('s1').events.some(event => event.kind === ruleKind(rule.id))).toBe(false)
    const { injected } = await firePreStep(env.ctx, env.agent)
    expect(injected).toHaveLength(0)
  })
})

describe('cross-session delivery path', () => {
  it('reports the path per target and buffers a queued send', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-delivery-send-'))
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
    const group = await ctx.daybreakSentinel.createGroup('s1', '投递组')
    const groupId = group.groups[0]?.id as string
    await ctx.daybreakSentinel.addGroupMember('s1', groupId, 's2')

    const signal = new AbortController().signal
    const direct = await ctx.daybreakSentinel.sessionSend('s1', ['s2'], '直接消息', signal, undefined, 'direct')
    expect(direct[0]).toMatchObject({ sessionId: 's2', accepted: true, delivery: 'direct' })
    expect(insertedText(second)).toContain('直接消息')

    const queued = await ctx.daybreakSentinel.sessionSend('s1', ['s2'], '排队消息', signal, undefined, 'queue')
    expect(queued[0]).toMatchObject({ sessionId: 's2', accepted: true, delivery: 'queue' })
    expect(insertedText(second)).not.toContain('排队消息')
    const store = await DaybreakSentinelStore.open(stateDir)
    expect(store.queue('s2').events.some(event => event.kind === 'agent.session.message')).toBe(true)
    // The summary identifies the reply; the body is carried only by the content
    // block, so it is not repeated in the visible section.
    const sessionEvent = store.queue('s2').events.find(event => event.kind === 'agent.session.message')
    expect(sessionEvent?.summary).toBe(`跨会话消息 ${queued[0]?.messageId}`)
    expect(sessionEvent?.summary).not.toContain('排队消息')
  })
})

describe('external publication path', () => {
  it('uses each subscription delivery path for daybreakSentinel.publish()', async () => {
    const env = await setup()
    const second = await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const dispose = env.ctx.daybreakSentinel.registerContextKind({
      kind: 'demo.external',
      nameZh: '外部事件',
      description: 'external channel fixture',
    })
    onTestFinished(() => { dispose() })
    await env.ctx.daybreakSentinel.setContext('s1', 'demo.external', true)
    await env.ctx.daybreakSentinel.setContext('s2', 'demo.external', true)

    await env.ctx.daybreakSentinel.setSubscriptionDelivery('s1', 'demo.external', 'queue')
    await env.ctx.daybreakSentinel.setSubscriptionDelivery('s2', 'demo.external', 'direct')
    const snapshot = await env.ctx.daybreakSentinel.list('s1')
    expect(snapshot.contexts.find(entry => entry.kind === 'demo.external')?.delivery).toBe('queue')

    await env.ctx.daybreakSentinel.publish({ kind: 'demo.external', source: 'channel', summary: '分订阅投递', active: false })
    expect(insertedText(env.agent)).not.toContain('分订阅投递')
    expect(insertedText(second)).toContain('分订阅投递')

    const store = await DaybreakSentinelStore.open(env.stateDir)
    expect(store.queue('s1').events.some(event => event.kind === 'demo.external')).toBe(true)
    expect(store.queue('s2').events.some(event => event.kind === 'demo.external')).toBe(false)
  })
})

describe('turn subscription delivery path', () => {
  it('stores the selected path on the subscription', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.daybreakSentinel.createGroup('s1', 'turn 投递组')
    await env.ctx.daybreakSentinel.addGroupMember('s1', group.groups[0]?.id as string, 's2')

    const subscription = await env.ctx.daybreakSentinel.turnSubscribe('s1', ['s2'], true, 'queue')
    expect(subscription.delivery).toBe('queue')
    const persisted = await DaybreakSentinelStore.open(env.stateDir)
    expect(persisted.turnSubscriptions().find(entry => entry.id === subscription.id)?.delivery).toBe('queue')

    const listed = await env.ctx.daybreakSentinel.turnList('s1')
    expect(listed.subscriptions.find(entry => entry.id === subscription.id)?.delivery).toBe('queue')
  })
})
