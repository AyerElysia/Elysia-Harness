/**
 * Read-only event-log query: group-scoped filtering, session/kind/outcome
 * filters, limit metadata, and failure reasons without mutating state.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as gate from '../src/index.ts'
import { DOCUMENT_FILE_NAME } from '../src/state.ts'

interface Env {
  readonly ctx: Context
  readonly stateDir: string
  readonly agent: Agent
  readonly harness: Awaited<ReturnType<typeof mountAgentLoopTestHarness>>
  readonly fiber: { dispose(): Promise<void> }
}

async function setup(stateDir?: string): Promise<Env> {
  const dir = stateDir ?? await mkdtemp(join(tmpdir(), 'daybreak-sentinel-events-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  const harness = await mountAgentLoopTestHarness(ctx)
  const fiber = await ctx.plugin(gate, { stateDir: dir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
  const agent = await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  return { ctx, stateDir: dir, agent, harness, fiber }
}

function register(env: Env): () => void {
  return env.ctx.daybreakSentinel.registerContextKind({
    kind: 'demo.query', nameZh: '查询事件', description: 'event query fixture',
  })
}

describe('context event query', () => {
  it('filters recent logs by kind, outcome, and session without mutating them', async () => {
    const env = await setup()
    const dispose = register(env)
    onTestFinished(() => { dispose() })
    await env.ctx.daybreakSentinel.setContext('s1', 'demo.query', true)
    await env.ctx.daybreakSentinel.publish({ kind: 'demo.query', source: 'test', summary: 'first', params: { n: 1 } })
    await env.ctx.daybreakSentinel.publish({ kind: 'demo.query', source: 'test', summary: 'second', params: { n: 2 } })

    const byKind = await env.ctx.daybreakSentinel.queryEvents('s1', { kind: 'demo.query', limit: 100 })
    expect(byKind.rows.length).toBeGreaterThanOrEqual(2)
    expect(byKind.rows.every(row => row.kind === 'demo.query')).toBe(true)
    expect(byKind.rows.every(row => row.sessionId === 's1')).toBe(true)
    expect(byKind.truncated).toBe(false)

    const delivered = await env.ctx.daybreakSentinel.queryEvents('s1', { kind: 'demo.query', outcome: 'delivered' })
    expect(delivered.rows.length).toBeGreaterThanOrEqual(2)
    expect(delivered.rows.every(row => row.outcome === 'delivered')).toBe(true)

    const limited = await env.ctx.daybreakSentinel.queryEvents('s1', { kind: 'demo.query', limit: 1 })
    expect(limited.rows).toHaveLength(1)
    expect(limited.truncated).toBe(true)

    // The query is read-only: the retained log is unchanged.
    const snapshot = await env.ctx.daybreakSentinel.list('s1')
    expect(snapshot.events.filter(entry => entry.kind === 'demo.query').length).toBeGreaterThanOrEqual(delivered.rows.length)
  })

  it('rejects a session outside the caller group', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
    await env.harness.create(SessionId('s3'), { provider: 'mock', model: 'mock' })
    const group = await env.ctx.daybreakSentinel.createGroup('s1', '查询组')
    const groupId = group.groups[0]?.id as string
    await env.ctx.daybreakSentinel.addGroupMember('s1', groupId, 's2')
    // A group member is allowed.
    await expect(env.ctx.daybreakSentinel.queryEvents('s1', { sessionId: 's2' })).resolves.toBeTruthy()
    await expect(env.ctx.daybreakSentinel.queryEvents('s1', { sessionId: 's3' }))
      .rejects.toMatchObject({ code: 'daybreakSentinel/SESSION_OUT_OF_GROUP' })
  })

  it('exposes a failure reason on failed log rows', async () => {
    const first = await setup()
    const disposeKind = register(first)
    await first.ctx.daybreakSentinel.setContext('s1', 'demo.query', true)
    disposeKind()
    await first.fiber.dispose()
    const file = join(first.stateDir, DOCUMENT_FILE_NAME)
    const document = JSON.parse(await readFile(file, 'utf8')) as {
      sessions: Record<string, { events?: Record<string, unknown>[] }>
    }
    const session = document.sessions['s1'] ?? { events: [] }
    session.events = [{
      id: 'failed-row-1', eventId: 'event-1', kind: 'demo.query', outcome: 'failed', at: Date.now(),
      detail: 'publish failed: queue locked',
    }, ...(session.events ?? [])]
    document.sessions['s1'] = session
    await writeFile(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8')

    const second = await setup(first.stateDir)
    const result = await second.ctx.daybreakSentinel.queryEvents('s1', { outcome: 'failed' })
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]?.failureReason).toContain('queue locked')
    expect(result.rows[0]?.sessionId).toBe('s1')
  })
})
