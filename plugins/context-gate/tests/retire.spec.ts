/**
 * Deferred retirement: a definition that reaches `maxFires` with `autoDelete`
 * keeps its final event queued until the target consumes it; only then does the
 * definition disappear. Covers timers, absences, rules, cross-session targets,
 * and the TTL fallback.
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
import { ruleKind } from '../src/rules.ts'
import { ContextGateStore } from '../src/state.ts'
import { TimeEngine } from '../src/time-engine.ts'
import { firePreStep, sleep, textOf } from './helpers.ts'

interface Env {
  readonly ctx: Context
  readonly stateDir: string
  readonly agent: Agent
  readonly harness: Awaited<ReturnType<typeof mountAgentLoopTestHarness>>
  readonly fiber: { dispose(): Promise<void> }
}

async function setup(): Promise<Env> {
  const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-retire-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  const harness = await mountAgentLoopTestHarness(ctx)
  const fiber = await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
  const agent = await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx, stateDir, agent, harness, fiber }
}

function hasOutcome(events: readonly gate.EventLogEntry[], kind: string, outcome: gate.EventOutcome): boolean {
  return events.some(entry => entry.kind === kind && entry.outcome === outcome)
}

describe('deferred auto-delete', () => {
  it('keeps a timer until its final event is consumed, and logs consumed first', async () => {
    const env = await setup()
    const timer = await env.ctx.contextGate.createTimer('s1', {
      name: '一次性定时', content: '只此一次', afterSeconds: 0.1, maxFires: 1, autoDelete: true, wake: false,
    })
    await sleep(250)
    const before = await env.ctx.contextGate.timers('s1')
    const pending = before.timers.find(entry => entry.id === timer.id)
    expect(pending).toBeTruthy()
    expect(pending?.pendingRetire?.eventId).toBeTruthy()
    const logBefore = await env.ctx.contextGate.list('s1')
    expect(hasOutcome(logBefore.events, 'agent.timer', 'delivered')).toBe(true)
    expect(hasOutcome(logBefore.events, 'agent.timer', 'consumed')).toBe(false)

    const { injected } = await firePreStep(env.ctx, env.agent)
    expect(textOf(injected[0] as NonNullable<typeof injected[0]>)).toContain('只此一次')
    expect((await env.ctx.contextGate.timers('s1')).timers.find(entry => entry.id === timer.id)).toBeUndefined()
    const logAfter = await env.ctx.contextGate.list('s1')
    expect(hasOutcome(logAfter.events, 'agent.timer', 'consumed')).toBe(true)
  })

  it('keeps an absence watcher until its final reminder is consumed', async () => {
    const env = await setup()
    const absence = await env.ctx.contextGate.createAbsence('s1', {
      name: '一次性安静', kinds: ['demo.never'], quietMs: 80, maxFires: 1, autoDelete: true,
    })
    const deadline = Date.now() + 2_000
    let consumed = false
    while (Date.now() < deadline) {
      await sleep(40)
      consumed = hasOutcome((await env.ctx.contextGate.list('s1')).events, 'agent.absence', 'consumed')
      if (consumed) break
    }
    expect(consumed).toBe(true)
    const deadline2 = Date.now() + 1_000
    while (Date.now() < deadline2) {
      if ((await env.ctx.contextGate.timers('s1')).absences.every(entry => entry.id !== absence.id)) break
      await sleep(20)
    }
    expect((await env.ctx.contextGate.timers('s1')).absences.find(entry => entry.id === absence.id)).toBeUndefined()
  })

  it('keeps a rule until its final generated event is consumed, then unregisters its kind', async () => {
    const env = await setup()
    const rule = await env.ctx.contextGate.createRule('s1', {
      name: '一次性规则',
      trigger: { kind: 'time', schedule: { kind: 'after', afterMs: 120 } },
      contentTemplate: '一次性规则正文',
      maxFires: 1,
      autoDelete: true,
      wake: false,
    })
    const kind = ruleKind(rule.id)
    await sleep(350)
    const rulesBefore = await env.ctx.contextGate.rulesFor('s1')
    expect(rulesBefore.find(entry => entry.id === rule.id)?.pendingRetire?.eventId).toBeTruthy()
    const logBefore = await env.ctx.contextGate.list('s1')
    expect(hasOutcome(logBefore.events, kind, 'delivered')).toBe(true)
    expect(hasOutcome(logBefore.events, kind, 'consumed')).toBe(false)

    const { injected } = await firePreStep(env.ctx, env.agent)
    expect(textOf(injected[0] as NonNullable<typeof injected[0]>)).toContain('一次性规则正文')
    expect((await env.ctx.contextGate.rulesFor('s1')).find(entry => entry.id === rule.id)).toBeUndefined()
    const logAfter = await env.ctx.contextGate.list('s1')
    expect(hasOutcome(logAfter.events, kind, 'consumed')).toBe(true)
    expect(logAfter.contexts.some(entry => entry.kind === kind)).toBe(false)
  })

  it('delivers a cross-session final event before the targeted definition retires', async () => {
    const env = await setup()
    const second = await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.contextGate.createGroup('s1', '跨会话终局')
    const groupId = group.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s1', groupId, 's2')
    const timer = await env.ctx.contextGate.createTimer('s1', {
      name: '发给二会话', content: '跨会话终局正文', afterSeconds: 0.1, maxFires: 1, autoDelete: true, wake: false,
    }, 's2')
    await sleep(250)
    expect((await env.ctx.contextGate.timers('s2')).timers.find(entry => entry.id === timer.id)?.pendingRetire).toBeTruthy()
    const { injected } = await firePreStep(env.ctx, second)
    expect(textOf(injected[0] as NonNullable<typeof injected[0]>)).toContain('跨会话终局正文')
    expect((await env.ctx.contextGate.timers('s2')).timers.find(entry => entry.id === timer.id)).toBeUndefined()
    expect(hasOutcome((await env.ctx.contextGate.list('s2')).events, 'agent.timer', 'consumed')).toBe(true)
  })

  it('sweeps a pending retire when the event already left the queue', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-retire-sweep-'))
    const store = await ContextGateStore.open(stateDir)
    const engine = new TimeEngine({
      store,
      deliver: async () => 'evt-sweep',
      onError: () => {},
      maxTimersPerSession: 8,
      maxPresets: 8,
      maxAbsencesPerSession: 8,
    })
    onTestFinished(async () => { await rm(stateDir, { recursive: true, force: true }) })
    const timer = await engine.createTimer('s1', {
      name: '待回收', content: 'x', afterSeconds: 3_600, maxFires: 1, autoDelete: true,
    })
    await store.putTimer({ ...timer, pendingRetire: { eventId: 'evt-sweep', deadlineAt: Date.now() + 60_000 } })
    await engine.sweepPendingRetires(Date.now())
    expect(store.timer(timer.id)).toBeUndefined()
  })

  it('drops an unconsumed event at the retire deadline and removes its definition', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-retire-ttl-'))
    const store = await ContextGateStore.open(stateDir)
    const engine = new TimeEngine({
      store,
      deliver: async () => 'evt-ttl',
      onError: () => {},
      maxTimersPerSession: 8,
      maxPresets: 8,
      maxAbsencesPerSession: 8,
    })
    onTestFinished(async () => { await rm(stateDir, { recursive: true, force: true }) })
    const timer = await engine.createTimer('s1', {
      name: '过期回收', content: 'x', afterSeconds: 3_600, maxFires: 1, autoDelete: true,
    })
    const event: gate.ContextEvent = {
      id: 'evt-ttl', kind: 'agent.timer', source: 'context-gate.timer', summary: 'x',
      visibility: {}, active: true, dedupeKey: 'evt-ttl', createdAt: Date.now(), ttlMs: 1_000,
    }
    await store.mutateQueue('s1', queue => ({ events: [event], consumed: queue.consumed, dedupe: queue.dedupe }))
    await store.putTimer({ ...timer, pendingRetire: { eventId: 'evt-ttl', deadlineAt: Date.now() - 1 } })
    await engine.sweepPendingRetires(Date.now())
    expect(store.timer(timer.id)).toBeUndefined()
    expect(store.queue('s1').events.some(entry => entry.id === 'evt-ttl')).toBe(false)
  })
})
