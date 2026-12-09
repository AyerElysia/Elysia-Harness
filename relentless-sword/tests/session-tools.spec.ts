/**
 * Model-facing session tool view/update: activation is limited to sessions with
 * 工具编辑模式 on, the view mirrors the rows a human sees, and the update only
 * accepts switchable dynamic rows from that same page.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  mountAgentLoopTestDependencies, mountAgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import * as relentlessSword from '../src/index.ts'
import {
  SESSION_TOOLS_LIST_TOOL, SESSION_TOOLS_UPDATE_TOOL,
} from '../src/session-tools.ts'
import type { SessionToolUpdate, SessionToolView } from '../src/types.ts'

const text = (value: string): { type: 'text'; text: string }[] => [{ type: 'text', text: value }]

function testTool(name: string, result: string): ToolDefinition {
  return defineTool({
    name,
    description: `${name} test operation.`,
    parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => text(String(value)) },
    async execute() { return result },
  })
}

interface Env {
  readonly ctx: Context
  readonly stateDir: string
  readonly fiber: { dispose(): Promise<void> }
  readonly agent: Awaited<ReturnType<Awaited<ReturnType<typeof mountAgentLoopTestHarness>>['create']>>
  readonly second: Awaited<ReturnType<Awaited<ReturnType<typeof mountAgentLoopTestHarness>>['create']>>
}

async function setup(): Promise<Env> {
  const stateDir = await mkdtemp(join(tmpdir(), 'relentless-sword-session-tools-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  const harness = await mountAgentLoopTestHarness(ctx)
  ctx.tools.register(testTool('alpha_tool', 'alpha'))
  ctx.tools.register(testTool('beta_tool', 'beta'))
  const fiber = await ctx.plugin(relentlessSword, { stateDir })
  const agent = await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
  const second = await harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx, stateDir, fiber, agent, second }
}

async function enableControlTool(env: Env, sessionId: string, toolId: string): Promise<void> {
  await env.ctx.relentlessSword.setMode(sessionId, true)
  await env.ctx.relentlessSword.setTool(sessionId, toolId, true)
}

async function callTool(
  env: Env,
  agent: Env['agent'],
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly isError: boolean; readonly code?: string; readonly value?: unknown }> {
  const signal = new AbortController().signal
  const toolSet = await env.ctx.tools.resolve({
    agent,
    modelSelection: { provider: 'mock', model: 'mock' },
    signal,
  })
  const result = await env.ctx.tools.execute({
    agent,
    signal,
    toolSet,
    calls: [{
      type: 'tool-call', id: ToolCallId(`${name}-${String(Date.now())}`), name,
      arguments: JSON.stringify(args),
    }],
  })
  const settled = result.results[0]?.result
  if (settled === undefined) throw new Error('tool call produced no result')
  if (settled.isError) {
    const code = settled.error.info?.code
    return { isError: true, ...(code === undefined ? {} : { code }) }
  }
  return { isError: false, value: settled.value }
}

describe('session tool activation', () => {
  it('hides both tools while the calling session is not in 工具编辑模式', async () => {
    const env = await setup()
    const signal = new AbortController().signal
    const offSet = await env.ctx.tools.resolve({
      agent: env.agent, modelSelection: { provider: 'mock', model: 'mock' }, signal,
    })
    const offNames = env.ctx.tools.schemas(env.agent, offSet).map(schema => schema.name)
    expect(offNames).not.toContain(SESSION_TOOLS_LIST_TOOL)
    expect(offNames).not.toContain(SESSION_TOOLS_UPDATE_TOOL)
  })

  it('refuses to switch a control tool while the mode is off', async () => {
    const env = await setup()
    await expect(env.ctx.relentlessSword.setTool('s1', SESSION_TOOLS_LIST_TOOL, true))
      .rejects.toMatchObject({ code: 'relentlessSword/MODE_REQUIRED' })
  })

  it('shows only the control tool a human enabled in the session', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    const signal = new AbortController().signal
    const toolSet = await env.ctx.tools.resolve({
      agent: env.agent, modelSelection: { provider: 'mock', model: 'mock' }, signal,
    })
    const names = env.ctx.tools.schemas(env.agent, toolSet).map(schema => schema.name)
    expect(names).toContain(SESSION_TOOLS_LIST_TOOL)
    expect(names).not.toContain(SESSION_TOOLS_UPDATE_TOOL)

    await env.ctx.relentlessSword.setMode('s1', false)
    const offSet = await env.ctx.tools.resolve({
      agent: env.agent, modelSelection: { provider: 'mock', model: 'mock' }, signal,
    })
    const offNames = env.ctx.tools.schemas(env.agent, offSet).map(schema => schema.name)
    expect(offNames).not.toContain(SESSION_TOOLS_LIST_TOOL)
    expect(env.ctx.tools.schemas(env.agent).map(schema => schema.name)).toContain(SESSION_TOOLS_LIST_TOOL)
  })

  it('fails a stale admitted call after the mode is switched off', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    const signal = new AbortController().signal
    const staleSet = await env.ctx.tools.resolve({
      agent: env.agent, modelSelection: { provider: 'mock', model: 'mock' }, signal,
    })
    await env.ctx.relentlessSword.setMode('s1', false)
    const result = await env.ctx.tools.execute({
      agent: env.agent,
      signal,
      toolSet: staleSet,
      calls: [{
        type: 'tool-call', id: ToolCallId('stale-session-tools-list'), name: SESSION_TOOLS_LIST_TOOL,
        arguments: JSON.stringify({ sessionId: 's1' }),
      }],
    })
    expect(result.results[0]?.result.error?.info?.code).toBe('UNKNOWN_TOOL')
  })
})

describe('session tool lifecycle', () => {
  it('unregisters both tools when the plugin unloads', async () => {
    const env = await setup()
    const names = env.ctx.tools.definitions().map(definition => definition.name)
    expect(names).toContain(SESSION_TOOLS_LIST_TOOL)
    expect(names).toContain(SESSION_TOOLS_UPDATE_TOOL)
    await env.fiber.dispose()
    const remaining = env.ctx.tools.definitions().map(definition => definition.name)
    expect(remaining).not.toContain(SESSION_TOOLS_LIST_TOOL)
    expect(remaining).not.toContain(SESSION_TOOLS_UPDATE_TOOL)
  })
})

describe('session_tools_list', () => {
  it('returns the exact tool page rows and updatable ids', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    await env.ctx.relentlessSword.setTool('s1', 'alpha_tool', true)
    await env.agent.ctx.plugin({
      name: 'test-session-static',
      inject: ['tools'],
      apply(scope: Context) {
        scope.tools.register(testTool('preset_tool', 'preset'))
      },
    })
    const result = await callTool(env, env.agent, SESSION_TOOLS_LIST_TOOL, { sessionId: 's1' })
    expect(result.isError).toBe(false)
    const view = result.value as SessionToolView
    expect(view.sessionId).toBe('s1')
    expect(view.orchestrated).toBe(true)
    expect(view.tools.find(tool => tool.id === 'preset_tool')).toMatchObject({
      origin: 'static', locked: true, enabled: true,
    })
    expect(view.tools.find(tool => tool.id === 'alpha_tool')).toMatchObject({
      origin: 'dynamic', locked: false, enabled: true,
    })
    expect(view.updatableToolIds).toContain('alpha_tool')
    expect(view.updatableToolIds).not.toContain('preset_tool')
    expect(view.updatableToolIds).not.toContain(SESSION_TOOLS_LIST_TOOL)
    expect(view.updatableToolIds).not.toContain(SESSION_TOOLS_UPDATE_TOOL)
  })

  it('renders no rows while the target session has the mode off', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    const result = await callTool(env, env.agent, SESSION_TOOLS_LIST_TOOL, { sessionId: 's2' })
    expect(result.isError).toBe(false)
    const view = result.value as SessionToolView
    expect(view.orchestrated).toBe(false)
    expect(view.tools).toEqual([])
    expect(view.updatableToolIds).toEqual([])
    expect(view.notice).toContain('工具编辑模式未开启')
  })

  it('refuses a non-live session', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    const result = await callTool(env, env.agent, SESSION_TOOLS_LIST_TOOL, { sessionId: 'missing' })
    expect(result.isError).toBe(true)
    expect(result.code).toBe('SESSION_NOT_FOUND')
  })
})

describe('session_tools_update', () => {
  it('updates a switchable dynamic tool and returns the refreshed page', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    await env.ctx.relentlessSword.setTool('s1', 'alpha_tool', true)
    const result = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's1',
      changes: [{ toolId: 'alpha_tool', enabled: false }],
    })
    expect(result.isError).toBe(false)
    const update = result.value as SessionToolUpdate
    expect(update.applied).toEqual([{ toolId: 'alpha_tool', enabled: false }])
    expect(update.tools.find(tool => tool.id === 'alpha_tool')?.enabled).toBe(false)
    await expect(env.ctx.relentlessSword.list('s1')).resolves.toBeDefined()
    const signal = new AbortController().signal
    const toolSet = await env.ctx.tools.resolve({
      agent: env.agent, modelSelection: { provider: 'mock', model: 'mock' }, signal,
    })
    expect(env.ctx.tools.schemas(env.agent, toolSet).map(schema => schema.name)).not.toContain('alpha_tool')
  })

  it('turns on the target session tool editing mode without a tool change', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    const result = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's2',
      editingMode: true,
    })
    expect(result.isError).toBe(false)
    const update = result.value as SessionToolUpdate
    expect(update.orchestrated).toBe(true)
    expect(update.applied).toEqual([])
    await expect(env.ctx.relentlessSword.getMode('s2')).resolves.toBe(true)
  })

  it('turns on the mode and applies tool changes in one call', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    const result = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's2',
      editingMode: true,
      changes: [{ toolId: 'alpha_tool', enabled: false }],
    })
    expect(result.isError).toBe(false)
    const update = result.value as SessionToolUpdate
    expect(update.orchestrated).toBe(true)
    expect(update.applied).toEqual([{ toolId: 'alpha_tool', enabled: false }])
    expect(update.tools.find(tool => tool.id === 'alpha_tool')?.enabled).toBe(false)
  })

  it('rejects tool changes while turning the mode off', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    await env.ctx.relentlessSword.setMode('s2', true)
    const result = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's2',
      editingMode: false,
      changes: [{ toolId: 'alpha_tool', enabled: false }],
    })
    expect(result.isError).toBe(true)
    expect(result.code).toBe('TOOL_CHANGE_INVALID')
  })

  it('rejects a static preset tool and a control tool', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    await env.agent.ctx.plugin({
      name: 'test-session-static',
      inject: ['tools'],
      apply(scope: Context) {
        scope.tools.register(testTool('preset_tool', 'preset'))
      },
    })
    const staticResult = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's1',
      changes: [{ toolId: 'preset_tool', enabled: false }],
    })
    expect(staticResult.isError).toBe(true)
    expect(staticResult.code).toBe('TOOL_NOT_EDITABLE')

    const controlResult = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's1',
      changes: [{ toolId: SESSION_TOOLS_LIST_TOOL, enabled: false }],
    })
    expect(controlResult.isError).toBe(true)
    expect(controlResult.code).toBe('TOOL_NOT_EDITABLE')
  })

  it('rejects the whole batch when one id is outside the page', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    await env.ctx.relentlessSword.setTool('s1', 'alpha_tool', true)
    const result = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's1',
      changes: [
        { toolId: 'alpha_tool', enabled: false },
        { toolId: 'ghost_tool', enabled: false },
      ],
    })
    expect(result.isError).toBe(true)
    expect(result.code).toBe('TOOL_NOT_EDITABLE')
    const snapshot = await env.ctx.relentlessSword.list('s1')
    expect(snapshot.tools.find(tool => tool.id === 'alpha_tool')?.enabledBy?.['session:s1']).toBe(true)
  })

  it('requires the target session to have the mode on', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    const result = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's2',
      changes: [{ toolId: 'alpha_tool', enabled: false }],
    })
    expect(result.isError).toBe(true)
    expect(result.code).toBe('MODE_REQUIRED')
  })

  it('can update another live session without touching the caller', async () => {
    const env = await setup()
    await enableControlTool(env, 's1', SESSION_TOOLS_LIST_TOOL)
    await enableControlTool(env, 's1', SESSION_TOOLS_UPDATE_TOOL)
    await env.ctx.relentlessSword.setTool('s1', 'alpha_tool', true)
    await env.ctx.relentlessSword.setMode('s2', true)
    await env.ctx.relentlessSword.setTool('s2', 'alpha_tool', true)
    const result = await callTool(env, env.agent, SESSION_TOOLS_UPDATE_TOOL, {
      sessionId: 's2',
      changes: [{ toolId: 'alpha_tool', enabled: false }],
    })
    expect(result.isError).toBe(false)
    const first = await env.ctx.relentlessSword.list('s1')
    const second = await env.ctx.relentlessSword.list('s2')
    expect(first.tools.find(tool => tool.id === 'alpha_tool')?.enabledBy?.['session:s1']).toBe(true)
    expect(second.tools.find(tool => tool.id === 'alpha_tool')?.enabledBy?.['session:s2']).toBe(false)
  })
})
