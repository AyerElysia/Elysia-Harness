/**
 * context_cleanup dry-run: preview matched ids/names without mutating; the
 * confirmed call then removes exactly those definitions.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as gate from '../src/index.ts'

async function setup(): Promise<{ readonly ctx: Context }> {
  const stateDir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-cleanup-preview-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  const harness = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
  await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx }
}

describe('cleanup preview', () => {
  it('previews test data ids and names without mutating, then removes them on confirm', async () => {
    const env = await setup()
    const timer = await env.ctx.daybreakSentinel.createTimer('s1', {
      name: '测试预览定时', content: 'x', afterSeconds: 600, tag: 'test-preview',
    })
    const preset = await env.ctx.daybreakSentinel.createTimerPreset('s1', {
      name: '测试预览预设', content: 'x', afterSeconds: 600, tag: 'test-preview',
    })
    const absence = await env.ctx.daybreakSentinel.createAbsence('s1', {
      name: '测试预览安静', kinds: ['*'], quietMs: 60_000, tag: 'test-preview',
    })
    const rule = await env.ctx.daybreakSentinel.createRule('s1', {
      name: '测试预览规则', trigger: { kind: 'internal', event: 'turn/start' }, contentTemplate: 'x', tag: 'test-preview',
    })

    const preview = await env.ctx.daybreakSentinel.cleanup('s1', { testData: true, dryRun: true })
    expect(preview.dryRun).toBe(true)
    expect(preview.preview?.timer.map(entry => entry.id)).toEqual([timer.id])
    expect(preview.preview?.preset.map(entry => entry.id)).toEqual([preset.id])
    expect(preview.preview?.absence.map(entry => entry.id)).toEqual([absence.id])
    expect(preview.preview?.rule.map(entry => entry.id)).toEqual([rule.id])
    expect(preview.preview?.timer[0]?.name).toBe('测试预览定时')

    // Nothing changed.
    const still = await env.ctx.daybreakSentinel.timers('s1')
    expect(still.timers.find(entry => entry.id === timer.id)).toBeTruthy()
    expect(still.presets.find(entry => entry.id === preset.id)).toBeTruthy()
    expect(still.absences.find(entry => entry.id === absence.id)).toBeTruthy()
    expect((await env.ctx.daybreakSentinel.rulesFor('s1')).find(entry => entry.id === rule.id)).toBeTruthy()

    const removed = await env.ctx.daybreakSentinel.cleanup('s1', { testData: true })
    expect(removed.dryRun).toBeUndefined()
    expect(removed.removed.timer).toEqual([timer.id])
    expect(removed.removed.preset).toEqual([preset.id])
    expect(removed.removed.absence).toEqual([absence.id])
    expect(removed.removed.rule).toEqual([rule.id])
    expect((await env.ctx.daybreakSentinel.timers('s1')).timers.find(entry => entry.id === timer.id)).toBeUndefined()
  })
})
