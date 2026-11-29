/**
 * Session tools: group-scoped listing, history, send, and create against a
 * structural Session Controller; no live DSH Agent is required here.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { ContextGateStore } from '../src/state.ts'
import { GroupService } from '../src/groups.ts'
import { SessionTools } from '../src/session-tools.ts'

describe('session tools', () => {
  it('lists, reads, sends, and creates inside one group only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'context-gate-session-tools-'))
    onTestFinished(async () => { await rm(dir, { recursive: true, force: true }) })
    const store = await ContextGateStore.open(dir)
    const groups = new GroupService(store)
    const group = await groups.create('s1', '团队')
    await groups.addMember('s1', group.id, 's2')
    const prompts: { sessionId: string, text: string }[] = []
    const controller = {
      async list() {
        return {
          items: ['s1', 's2', 's3'].map((sessionId, index) => ({
            sessionId, updatedAt: index, running: true, blank: false, cwd: '/tmp',
          })),
        }
      },
      async events(request: { address: { sessionId: string } }) {
        return {
          records: [{
            type: 'event' as const,
            event: {
              type: 'user/message', seq: 1, time: 1,
              data: { content: [{ type: 'text', text: `history of ${request.address.sessionId}` }] },
            },
          }],
          hasMore: false,
        }
      },
      async projections() { return { kind: 'sequenced' as const, values: { title: 'T' } } },
      async create() { return { sessionId: 's4', agentPreset: 'mock-preset' } },
      async selectModel() { return { selected: { provider: 'mock', model: 'mock' } } },
      async prompt(request: { sessionId: string, content: readonly { text: string }[] }) {
        prompts.push({ sessionId: request.sessionId, text: request.content[0]?.text ?? '' })
        return { accepted: true as const }
      },
      async rename() { return { title: 'named', seq: 2 } },
    }
    const services: Record<string, unknown> = {
      sessionController: controller,
      workspaceRegistry: { get: () => undefined },
      llm: { async resolveCallConfig() { return {} } },
      sessions: { get: () => undefined },
      sessionTitle: { get: () => undefined, rename: () => ({ title: 'x' }) },
    }
    const ctx = { get: (name: string) => services[name] } as unknown as Context
    const tools = new SessionTools(ctx, store, groups)
    const signal = new AbortController().signal
    const listed = await tools.list('s1', signal)
    expect(listed.map(item => item.sessionId)).toEqual(['s1', 's2'])
    const read = await tools.read('s1', 's2', 10, signal)
    expect(read.messages[0]?.text).toBe('history of s2')
    await expect(tools.read('s1', 's3', 10, signal)).rejects.toMatchObject({ code: 'SESSION_OUT_OF_GROUP' })
    const sent = await tools.send('s1', ['s2'], 'hello', signal)
    expect(sent).toEqual([{ sessionId: 's2', title: 'T', accepted: true }])
    expect(prompts).toEqual([{ sessionId: 's2', text: 'hello' }])
    await expect(tools.send('s1', ['s3'], 'x', signal)).rejects.toMatchObject({ code: 'SESSION_OUT_OF_GROUP' })
    const created = await tools.create('s1', { title: '新会话' }, signal)
    expect(created.sessionId).toBe('s4')
    expect(created.groupId).toBe(group.id)
    expect(store.groupOf('s4')).toBe(group.id)
  })
})