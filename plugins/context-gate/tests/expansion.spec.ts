/**
 * Expansion behavior beyond the original timer/rule surface: session groups,
 * cross-session targets, auto-delete, persistent HTTP-poll settings, cleanup,
 * and generated-kind subscriptions.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as gate from '../src/index.ts'
import { ContextGateStore } from '../src/state.ts'
import { GroupService } from '../src/groups.ts'
import { ContextGateError } from '../src/errors.ts'
import { parseRRule } from '../src/time-engine.ts'
import { sleep } from './helpers.ts'

async function setup(): Promise<{
  readonly ctx: Context
  readonly stateDir: string
  readonly harness: Awaited<ReturnType<typeof mountAgentLoopTestHarness>>
  readonly fiber: { dispose(): Promise<void> }
}> {
  const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-expansion-'))
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  const harness = await mountAgentLoopTestHarness(ctx)
  const fiber = await ctx.plugin(gate, { stateDir, batchMs: 20, maxWaitMs: 100, tickMs: 20 })
  await harness.create(SessionId('s1'), { provider: 'mock', model: 'mock' })
  await harness.create(SessionId('s2'), { provider: 'mock', model: 'mock' })
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(stateDir, { recursive: true, force: true })
  })
  return { ctx, stateDir, harness, fiber }
}

describe('session groups and targets', () => {
  it('enforces one group per session and ungroups members on deletion', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'context-gate-groups-'))
    const store = await ContextGateStore.open(stateDir)
    const groups = new GroupService(store)
    const group = await groups.create('s1', '团队')
    await groups.addMember('s1', group.id, 's2')
    expect(store.groupOf('s1')).toBe(group.id)
    expect(store.groupOf('s2')).toBe(group.id)
    await groups.deleteGroup('s1', group.id)
    expect(store.groupOf('s1')).toBeUndefined()
    expect(store.groupOf('s2')).toBeUndefined()
    expect(store.groups()).toHaveLength(0)
    await rm(stateDir, { recursive: true, force: true })
  })

  it('rejects a target outside the caller session group', async () => {
    const env = await setup()
    const group = await env.ctx.contextGate.createGroup('s1', '团队')
    const groupId = group.groups[0]?.id
    expect(groupId).toBeTruthy()
    await expect(env.ctx.contextGate.createTimer('s1', {
      name: '跨组', content: 'x', afterSeconds: 60,
    }, 's2')).rejects.toMatchObject({ code: 'contextGate/TARGET_OUT_OF_GROUP' })
    await env.ctx.contextGate.addGroupMember('s1', groupId as string, 's2')
    const timer = await env.ctx.contextGate.createTimer('s1', {
      name: '同组', content: 'x', afterSeconds: 60,
    }, 's2')
    expect(timer.ownerSessionId).toBe('s2')
  })

  it('rejects a second group for one session', async () => {
    const env = await setup()
    await env.ctx.contextGate.createGroup('s1', '一')
    await expect(env.ctx.contextGate.createGroup('s1', '二'))
      .rejects.toMatchObject({ code: 'contextGate/GROUP_INVALID' })
  })

  it('rejects stealing a member from another group and removing the owner', async () => {
    const env = await setup()
    const first = await env.ctx.contextGate.createGroup('s1', '一')
    const second = await env.ctx.contextGate.createGroup('s2', '二')
    const firstId = first.groups[0]?.id as string
    const secondId = second.groups[0]?.id as string
    await expect(env.ctx.contextGate.addGroupMember('s1', firstId, 's2'))
      .rejects.toMatchObject({ code: 'contextGate/GROUP_INVALID' })
    await expect(env.ctx.contextGate.removeGroupMember('s1', firstId, 's1'))
      .rejects.toMatchObject({ code: 'contextGate/GROUP_INVALID' })
    const secondSnapshot = await env.ctx.contextGate.groupSnapshot('s2')
    expect(secondSnapshot.groups).toHaveLength(1)
    expect(secondSnapshot.groups[0]?.id).toBe(secondId)
    expect(secondSnapshot.sessionGroup['s2']).toBe(secondId)
  })

  it('serves group picker data for a cold Session that has no live Agent', async () => {
    const env = await setup()
    env.ctx.sessions.create(SessionId('cold-session'), { meta: { cwd: env.stateDir } })
    const picker = await env.ctx.contextGate.groupPicker('cold-session')
    expect(picker.options).toEqual([])
    expect(picker.selectedGroupId).toBeUndefined()
    const created = await env.ctx.contextGate.createGroup('cold-session', '冷会话组')
    const groupId = created.groups[0]?.id as string
    expect(groupId).toBeTruthy()
    const after = await env.ctx.contextGate.groupPicker('cold-session')
    expect(after.options).toEqual([{ id: groupId, name: '冷会话组' }])
    expect(after.selectedGroupId).toBe(groupId)
    expect(after.ownedGroupId).toBe(groupId)
  })

  it('switches a member directly between groups without clearing to no group', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s3'), { provider: 'mock', model: 'mock' })
    const first = await env.ctx.contextGate.createGroup('s1', '甲组')
    const firstId = first.groups[0]?.id as string
    const second = await env.ctx.contextGate.createGroup('s3', '乙组')
    const secondId = second.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s1', firstId, 's2')
    expect((await env.ctx.contextGate.groupPicker('s2')).selectedGroupId).toBe(firstId)

    // The reported regression: this used to fail with GROUP_FORBIDDEN because
    // the member is not the owner of the target group.
    await env.ctx.contextGate.assignSessionGroup('s2', secondId)

    const own = await env.ctx.contextGate.groupSnapshot('s2')
    expect(own.sessionGroup['s2']).toBe(secondId)
    expect(own.groups.map(group => group.id)).toEqual([secondId])
    const firstOwnerView = await env.ctx.contextGate.groupSnapshot('s1')
    expect(firstOwnerView.groups.find(group => group.id === firstId)?.memberSessionIds).toEqual(['s1'])
    const picker = await env.ctx.contextGate.groupPicker('s2')
    expect(picker.options.map(option => option.id)).toEqual([firstId, secondId])
    expect(picker.selectedGroupId).toBe(secondId)
    expect(picker.ownedGroupId).toBeUndefined()
  })

  it('leaves one group and joins another directly from the picker page flow', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s3'), { provider: 'mock', model: 'mock' })
    const first = await env.ctx.contextGate.createGroup('s1', '甲组')
    const firstId = first.groups[0]?.id as string
    const second = await env.ctx.contextGate.createGroup('s3', '乙组')
    const secondId = second.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s1', firstId, 's2')

    await env.ctx.contextGate.assignSessionGroup('s2', null)
    expect((await env.ctx.contextGate.groupPicker('s2')).selectedGroupId).toBeUndefined()
    expect((await env.ctx.contextGate.groupSnapshot('s2')).groups).toHaveLength(0)
    await env.ctx.contextGate.assignSessionGroup('s2', secondId)
    expect((await env.ctx.contextGate.groupPicker('s2')).selectedGroupId).toBe(secondId)
  })

  it('hands a group to the earliest-joined member when its owner switches away', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s3'), { provider: 'mock', model: 'mock' })
    await env.harness.create(SessionId('s4'), { provider: 'mock', model: 'mock' })
    const first = await env.ctx.contextGate.createGroup('s1', '甲组')
    const firstId = first.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s1', firstId, 's2')
    await env.ctx.contextGate.addGroupMember('s1', firstId, 's3')
    const second = await env.ctx.contextGate.createGroup('s4', '乙组')
    const secondId = second.groups[0]?.id as string

    await env.ctx.contextGate.assignSessionGroup('s1', secondId)

    const heirView = await env.ctx.contextGate.groupSnapshot('s2')
    const handed = heirView.groups.find(group => group.id === firstId)
    expect(handed?.ownerSessionId).toBe('s2')
    expect(handed?.memberSessionIds).toEqual(['s2', 's3'])
    expect((await env.ctx.contextGate.groupSnapshot('s1')).sessionGroup['s1']).toBe(secondId)
    expect((await env.ctx.contextGate.groupPicker('s2')).ownedGroupId).toBe(firstId)
    expect((await env.ctx.contextGate.groupPicker('s1')).ownedGroupId).toBeUndefined()
  })

  it('deletes a group whose only member and owner leaves', async () => {
    const env = await setup()
    const first = await env.ctx.contextGate.createGroup('s1', '甲组')
    const firstId = first.groups[0]?.id as string
    await env.ctx.contextGate.assignSessionGroup('s1', null)
    expect((await env.ctx.contextGate.groupPicker('s1')).options).toEqual([])
    expect((await env.ctx.contextGate.groupPicker('s1')).selectedGroupId).toBeUndefined()
    expect((await env.ctx.contextGate.groupSnapshot('s1')).groups).toHaveLength(0)
    expect((await env.ctx.contextGate.groupPicker('s1')).ownedGroupId).toBeUndefined()
    // The deleted identity is gone, so a stale chip cannot rejoin it.
    await expect(env.ctx.contextGate.assignSessionGroup('s1', firstId))
      .rejects.toMatchObject({ code: 'contextGate/GROUP_UNKNOWN' })
  })

  it('creates a group for an existing session and exposes it as selected in the picker', async () => {
    const env = await setup()
    expect((await env.ctx.contextGate.groupPicker('s2')).options).toEqual([])
    await env.ctx.contextGate.createGroup('s2', '现有会话组')
    const picker = await env.ctx.contextGate.groupPicker('s2')
    expect(picker.options.map(option => option.name)).toEqual(['现有会话组'])
    expect(picker.selectedGroupId).toBeDefined()
    expect(picker.selectedGroupId).toBe(picker.ownedGroupId)
    expect((await env.ctx.contextGate.groupSnapshot('s2')).sessionGroup['s2']).toBe(picker.selectedGroupId)
  })
})

describe('auto-delete and cleanup', () => {
  it('removes a timer after its fire limit while keeping the history log', async () => {
    const env = await setup()
    const timer = await env.ctx.contextGate.createTimer('s1', {
      name: '测试一次性', content: '只触发一次', afterSeconds: 0.1, maxFires: 1, autoDelete: true, tag: 'test-timer',
    })
    await sleep(250)
    await env.ctx.contextGate.timers('s1')
    const snapshot = await env.ctx.contextGate.timers('s1')
    expect(snapshot.timers.find(entry => entry.id === timer.id)).toBeUndefined()
    const list = await env.ctx.contextGate.list('s1')
    expect(list.events.length).toBeGreaterThan(0)
  })

  it('bulk-cleans tagged definitions without touching logs', async () => {
    const env = await setup()
    await env.ctx.contextGate.createTimer('s1', { name: '测试定时', content: 'x', afterSeconds: 60, tag: 'test-all' })
    await env.ctx.contextGate.createTimerPreset('s1', { name: '测试预设', content: 'x', afterSeconds: 60, tag: 'test-all' })
    await env.ctx.contextGate.createAbsence('s1', { kinds: ['*'], quietMs: 60_000, tag: 'test-all' })
    const before = await env.ctx.contextGate.list('s1')
    const result = await env.ctx.contextGate.cleanup('s1', { tag: 'test-all' })
    expect(result.removed.timer).toHaveLength(1)
    expect(result.removed.preset).toHaveLength(1)
    expect(result.removed.absence).toHaveLength(1)
    const after = await env.ctx.contextGate.list('s1')
    expect(after.events.length).toBe(before.events.length)
  })

  it('scopes bulk cleanup to the caller session group', async () => {
    const env = await setup()
    await env.harness.create(SessionId('s3'), { provider: 'mock', model: 'mock' })
    await env.harness.create(SessionId('s4'), { provider: 'mock', model: 'mock' })
    const first = await env.ctx.contextGate.createGroup('s1', '甲组')
    const firstId = first.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s1', firstId, 's2')
    const second = await env.ctx.contextGate.createGroup('s3', '乙组')
    const secondId = second.groups[0]?.id as string
    await env.ctx.contextGate.addGroupMember('s3', secondId, 's4')

    for (const owner of ['s1', 's2', 's3', 's4']) {
      await env.ctx.contextGate.createTimer(owner, { name: '测试清理', content: owner, afterSeconds: 60, tag: 'test-scope' })
      await env.ctx.contextGate.createTimerPreset(owner, { name: '测试清理', content: owner, afterSeconds: 60, tag: 'test-scope' })
      await env.ctx.contextGate.createAbsence(owner, { name: '测试清理', kinds: ['*'], quietMs: 60_000, tag: 'test-scope' })
      await env.ctx.contextGate.createRule(owner, {
        name: '测试清理', trigger: { kind: 'internal', event: 'turn/start' }, contentTemplate: owner, tag: 'test-scope',
      })
    }
    const dispose = env.ctx.contextGate.registerContextKind({
      kind: 'test.cleanup', nameZh: '清理日志', description: 'cleanup scoping fixture',
    })
    onTestFinished(() => { dispose() })
    await env.ctx.contextGate.setContext('s3', 'test.cleanup', true)
    await env.ctx.contextGate.publish({ kind: 'test.cleanup', source: 'test', summary: '保留', params: {} })
    const otherBefore = await env.ctx.contextGate.list('s3')
    expect(otherBefore.events.length).toBeGreaterThan(0)

    const result = await env.ctx.contextGate.cleanup('s1', { tag: 'test-scope' })
    expect(result.removed.timer).toHaveLength(2)
    expect(result.removed.preset).toHaveLength(2)
    expect(result.removed.absence).toHaveLength(2)
    expect(result.removed.rule).toHaveLength(2)

    for (const owner of ['s3', 's4']) {
      const timers = await env.ctx.contextGate.timers(owner)
      expect(timers.timers.map(timer => timer.name)).toContain('测试清理')
      expect(timers.presets.map(preset => preset.name)).toContain('测试清理')
      expect(timers.absences.map(absence => absence.name)).toContain('测试清理')
      expect((await env.ctx.contextGate.rulesFor(owner)).map(rule => rule.name)).toContain('测试清理')
    }
    const otherAfter = await env.ctx.contextGate.list('s3')
    // Cleanup must not clear another group's log. The other group may still
    // append rows of its own while it runs, so the earlier rows must survive
    // rather than the whole list staying byte-identical.
    expect(otherAfter.events).toEqual(expect.arrayContaining([...otherBefore.events]))
  })

  it('deletes a preset without touching an adopted timer', async () => {
    const env = await setup()
    const preset = await env.ctx.contextGate.createTimerPreset('s1', {
      name: '模板', content: '正文', afterSeconds: 60,
    })
    const timer = await env.ctx.contextGate.adoptTimerPreset('s1', preset.id)
    await env.ctx.contextGate.deleteTimerPreset('s1', preset.id)
    const snapshot = await env.ctx.contextGate.timers('s1')
    expect(snapshot.presets.find(entry => entry.id === preset.id)).toBeUndefined()
    expect(snapshot.timers.find(entry => entry.id === timer.id)).toBeTruthy()
  })

  it('rejects cleanup without a selector', async () => {
    const env = await setup()
    await expect(env.ctx.contextGate.cleanup('s1', {}))
      .rejects.toMatchObject({ code: 'contextGate/CLEANUP_INVALID' })
  })
})

describe('settings and rule subscriptions', () => {
  it('persists the HTTP-poll allowlist in the Host document', async () => {
    const env = await setup()
    const settings = await env.ctx.contextGate.updateSettings('s1', ['Example.COM', 'example.com', ' api.internal '])
    expect(settings.httpPollAllowedHosts).toEqual(['example.com', 'api.internal'])
    const reloaded = await env.ctx.contextGate.settings()
    expect(reloaded.httpPollAllowedHosts).toEqual(['example.com', 'api.internal'])
  })

  it('auto-subscribes the owner to a generated rule kind by default', async () => {
    const env = await setup()
    const rule = await env.ctx.contextGate.createRule('s1', {
      name: '自动订阅', trigger: { kind: 'internal', event: 'turn/start' },
      contentTemplate: 'x', autoSubscribe: true,
    })
    const snapshot = await env.ctx.contextGate.list('s1')
    const kind = `agent.script.${rule.id.replaceAll('-', '').toLowerCase()}`
    expect(snapshot.contexts.find(entry => entry.kind === kind)?.subscribed).toBe(true)
    const unsubscribed = await env.ctx.contextGate.setRuleSubscribed('s1', rule.id, false)
    expect(unsubscribed.autoSubscribe).toBe(false)
  })

  it('auto-deletes a rule at its limit and unregisters its generated kind', async () => {
    const env = await setup()
    const rule = await env.ctx.contextGate.createRule('s1', {
      name: '测试一次性规则',
      trigger: { kind: 'time', schedule: { kind: 'after', afterMs: 150 } },
      contentTemplate: '一次性',
      maxFires: 1,
      autoDelete: true,
    })
    await sleep(350)
    const rules = await env.ctx.contextGate.rulesFor('s1')
    expect(rules.find(entry => entry.id === rule.id)).toBeUndefined()
    const snapshot = await env.ctx.contextGate.list('s1')
    expect(snapshot.contexts.some(entry => entry.kind === `agent.script.${rule.id.replaceAll('-', '').toLowerCase()}`)).toBe(false)
  })

  it('rejects FREQ=SECONDLY with a clear minimum-minute error', () => {
    expect(() => parseRRule('FREQ=SECONDLY', 'UTC', Date.now()))
      .toThrow(ContextGateError)
    expect(() => parseRRule('FREQ=SECONDLY', 'UTC', Date.now()))
      .toThrow(/1 分钟/)
  })
})