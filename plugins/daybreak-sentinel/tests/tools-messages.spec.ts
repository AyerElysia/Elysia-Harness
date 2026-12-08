/**
 * Model-facing tool message usability: every create reply exposes the created
 * id, list replies carry id/name/state/next/fired/tag, session tools name the
 * target and failure reason, cleanup previews, and the event-log query.
 */
import { describe, expect, it } from 'vitest'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { buildDaybreakSentinelTools, type DaybreakSentinelToolManager } from '../src/tools.ts'
import type {
  AbsenceDraft, AbsenceTimer, CleanupFilter, CleanupResult, EventQueryFilter, EventQueryResult, EventRule, SessionCreateResult,
  SessionInfo, SessionMessage, SessionSendResult, TimerInstance, TimerPreset, TimerSnapshot,
} from '../src/types.ts'
import { newSession, testAgent } from './helpers.ts'

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0)

const timer: TimerInstance = {
  id: 'timer-1', ownerSessionId: 's1', createdBySessionId: 's1', name: '喝水', schedule: { kind: 'seconds', everySeconds: 60 },
  content: '该喝水了', wake: true, anchorAt: NOW, enabled: true, nextDueAt: NOW + 60_000,
  firedCount: 1, createdAt: NOW, updatedAt: NOW, tag: 'test-timer', maxFires: 3, autoDelete: false,
}
const preset: TimerPreset = {
  id: 'preset-1', ownerSessionId: 's1', createdBySessionId: 's1', name: '每日提醒', schedule: { kind: 'after', afterMs: 3_600_000 },
  content: '每日', wake: true, createdAt: NOW, tag: 'test-preset',
}
const absence: AbsenceTimer = {
  id: 'absence-1', ownerSessionId: 's1', createdBySessionId: 's1', name: '安静提醒', kinds: ['demo.ping'], quietMs: 30_000,
  lastSeenAt: NOW, fired: false, enabled: true, createdAt: NOW, updatedAt: NOW, firedCount: 0,
  maxFires: 2, autoDelete: false, tag: 'test-absence',
}
const rule: EventRule = {
  id: 'rule-1', ownerSessionId: 's1', createdBySessionId: 's1', name: '回合规则', trigger: { kind: 'time', schedule: { kind: 'after', afterMs: 60_000 } },
  where: [], contentTemplate: 'x', wake: true, visibility: {}, cooldownMs: 0, maxFires: 2, autoDelete: false,
  enabled: true, fireCount: 1, nextDueAt: NOW + 60_000, anchorAt: NOW, createdAt: NOW, updatedAt: NOW, tag: 'test-rule',
}

const snapshot: TimerSnapshot = {
  timers: [timer], presets: [preset], absences: [absence], now: NOW,
  settings: { httpPollAllowedHosts: [], updatedAt: NOW },
}

const sessions: SessionInfo[] = [
  { sessionId: 's1', title: '本会话', running: true, blank: false, updatedAt: NOW },
  { sessionId: 's2', title: '目标会话', running: false, blank: false, updatedAt: NOW },
]
const readMessages: SessionMessage[] = [
  { seq: 1, time: NOW - 5_000, role: 'user', text: '第一条问题' },
  { seq: 2, time: NOW, role: 'assistant', text: '最后一条回答' },
]

interface SentCall { readonly targets: readonly string[]; readonly text: string }

interface Captured { readonly absenceDrafts: AbsenceDraft[] }

function fakeManager(sent: SentCall[], captured: Captured = { absenceDrafts: [] }): DaybreakSentinelToolManager {
  return {
    async timers() { return snapshot },
    async createTimer() { return timer },
    async updateTimer() { return timer },
    async pauseTimer() { return timer },
    async cancelTimer() {},
    async createTimerPreset() { return preset },
    async updateTimerPreset() { return preset },
    async deleteTimerPreset() {},
    async adoptTimerPreset() { return timer },
    async createAbsence(_sessionId, draft) { captured.absenceDrafts.push(draft); return absence },
    async updateAbsence() { return absence },
    async cancelAbsence() {},
    async rulesFor() { return [rule] },
    async createRule() { return rule },
    async updateRule() { return rule },
    async testRule() { return { matched: true, fired: true, detail: 'ok' } },
    async pauseRule() { return rule },
    async cancelRule() {},
    async setRuleSubscribed() { return rule },
    async sessionList() { return sessions },
    async sessionRead() {
      return { sessionId: 's2', title: '目标会话', messages: readMessages, hasMore: false }
    },
    async sessionSend(_sessionId, targets, text): Promise<readonly SessionSendResult[]> {
      sent.push({ targets, text })
      return [
        { sessionId: 's2', title: '目标会话', accepted: true },
        { sessionId: 's3', title: '忙碌会话', accepted: false, error: '会话正忙' },
      ]
    },
    async sessionCreate(): Promise<SessionCreateResult> {
      return {
        sessionId: 's9', groupId: 'g1', agentPreset: 'preset-x', workspace: '/tmp/ws',
        title: '实际标题', createdBySessionId: 's1', initialMessageDelivered: true, warnings: ['模型未应用'],
      }
    },
    async turnList() {
      return { subscriptions: [], watchers: [] }
    },
    async turnSubscribe() {
      return {
        id: 'turn-1', subscriberSessionId: 's1', groupId: 'g1', sources: [], enabled: true,
        wake: true, createdAt: NOW, updatedAt: NOW,
      }
    },
    async turnUnsubscribe() {
      return { removedSubscriptionIds: [], removedSources: [] }
    },
    async turnSetEnabled() {
      return {
        id: 'turn-1', subscriberSessionId: 's1', groupId: 'g1', sources: [], enabled: true,
        wake: true, createdAt: NOW, updatedAt: NOW,
      }
    },
    async cleanup(_sessionId, filter: CleanupFilter): Promise<CleanupResult> {
      if (filter.dryRun === true) {
        return {
          removed: { timer: [], preset: [], absence: [], rule: [] },
          dryRun: true,
          preview: {
            timer: [{ id: 'timer-1', name: '喝水', tag: 'test-timer', ownerSessionId: 's1', ownerTitle: '本会话' }],
            preset: [], absence: [], rule: [],
          },
        }
      }
      return { removed: { timer: ['timer-1'], preset: [], absence: [], rule: [] } }
    },
    async events(_sessionId, _filter: EventQueryFilter): Promise<EventQueryResult> {
      return {
        rows: [{
          id: 'row-1', eventId: 'event-1', kind: 'agent.timer', outcome: 'failed', at: NOW,
          sessionId: 's1', detail: '投递失败：目标会话未就绪', failureReason: '投递失败：目标会话未就绪',
        }],
        scanned: 3,
        truncated: false,
      }
    },
    async contextList() {
      return [{ id: 'timer-1', kind: 'timer' as const, name: '喝水', enabled: true, status: '启用', summary: '每 60 秒', ownerSessionId: 's1' }]
    },
    async contextCancel(_sessionId: string, kind: 'timer' | 'absence' | 'rule', id: string) {
      return { kind, id, ownerSessionId: 's1' }
    },
  }
}

function makeExec(sessionId = 's1'): ToolRunContext {
  const { agent } = testAgent(newSession(sessionId))
  return {
    callId: 'call-1' as ToolCallId,
    rootCallId: 'call-1' as ToolCallId,
    token: Symbol('test-token') as ToolExecutionToken,
    name: 'tool',
    arguments: {},
    agent,
    signal: new AbortController().signal,
    deferContext: () => {},
    concludeTurn: () => {},
  }
}

async function run(
  manager: DaybreakSentinelToolManager,
  name: string,
  args: Record<string, unknown>,
  sessionId = 's1',
): Promise<{ ok: boolean; message: string; data?: unknown }> {
  const definition = buildDaybreakSentinelTools(manager).find(entry => entry.name === name)
  if (definition === undefined) throw new Error(`tool ${name} not registered`)
  const value = await definition.execute(args, makeExec(sessionId))
  return value as { ok: boolean; message: string; data?: unknown }
}

describe('tool message usability', () => {
  it('exposes created ids on timer, absence, and preset replies', async () => {
    const manager = fakeManager([])
    expect((await run(manager, 'timer_create', {
      name: '喝水', content: 'x', afterSeconds: 60,
    })).message).toContain('timer-1')
    expect((await run(manager, 'absence_create', { kinds: ['demo.ping'], quietSeconds: 30 })).message)
      .toContain('absence-1')
    expect((await run(manager, 'timer_preset_create', { name: '每日', content: 'x', afterSeconds: 60 })).message)
      .toContain('preset-1')
  })

  it('lists detail rows with id, name, state, next due, fired/remaining, and tag', async () => {
    const manager = fakeManager([])
    const timerList = (await run(manager, 'timer_list', {})).message
    expect(timerList).toContain('timer-1')
    expect(timerList).toContain('喝水')
    expect(timerList).toContain('启用')
    expect(timerList).toContain('已触发 1/3 次（剩余 2）')
    expect(timerList).toContain('tag=test-timer')
    expect(timerList).toContain('创建者 s1')

    const presetList = (await run(manager, 'timer_preset_list', {})).message
    expect(presetList).toContain('preset-1')
    expect(presetList).toContain('每日提醒')
    expect(presetList).toContain('tag=test-preset')

    const absenceList = (await run(manager, 'absence_list', {})).message
    expect(absenceList).toContain('absence-1')
    expect(absenceList).toContain('已触发 0/2 次（剩余 2）')
    expect(absenceList).toContain('tag=test-absence')

    const ruleList = (await run(manager, 'event_rule_list', {})).message
    expect(ruleList).toContain('rule-1')
    expect(ruleList).toContain('回合规则')
    expect(ruleList).toContain('已触发 1/2 次（剩余 1）')
    expect(ruleList).toContain('tag=test-rule')
  })

  it('names every group member with id, title, and running state', async () => {
    const message = (await run(fakeManager([]), 'session_list', {})).message
    expect(message).toContain('s1')
    expect(message).toContain('本会话')
    expect(message).toContain('运行中')
    expect(message).toContain('s2')
    expect(message).toContain('目标会话')
    expect(message).toContain('空闲')
  })

  it('summarizes a session read with target title and first/last message details', async () => {
    const message = (await run(fakeManager([]), 'session_read', { targetSession: 's2' })).message
    expect(message).toContain('目标会话')
    expect(message).toContain('2 条消息')
    expect(message).toContain('首条（用户')
    expect(message).toContain('第一条问题')
    expect(message).toContain('末条（助手')
    expect(message).toContain('最后一条回答')
  })

  it('pages a list without output explosion', async () => {
    const message = (await run(fakeManager([]), 'session_list', { limit: 1, offset: 0 })).message
    expect(message).toContain('s1')
    expect(message).not.toContain('s2')
    expect(message).toContain('共 2 个')
    expect(message).toContain('offset')

    const second = (await run(fakeManager([]), 'session_list', { limit: 1, offset: 1 })).message
    expect(second).toContain('s2')
    expect(second).not.toContain('s1')
  })

  it('reports failed send targets with id, title, and reason', async () => {
    const message = (await run(fakeManager([]), 'session_send', { targets: ['s2', 's3'], text: 'hello' })).message
    expect(message).toContain('已发送给 1 / 2 个会话')
    expect(message).toContain('s3')
    expect(message).toContain('忙碌会话')
    expect(message).toContain('会话正忙')
    expect(message).toContain('成功 s2')
    expect(message).toContain('失败 s3')
  })

  it('sends @group directly without a confirmation flag', async () => {
    const sent: SentCall[] = []
    const manager = fakeManager(sent)
    const result = await run(manager, 'session_send', { targets: ['@group'], text: 'hi' })
    expect(result.message).toContain('@group')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.targets).toEqual(['s2'])
    expect(result.message).toContain('直接群发')
  })

  it('previews cleanup matches without claiming a removal', async () => {
    const message = (await run(fakeManager([]), 'context_cleanup', { tag: 'test-timer', dryRun: true })).message
    expect(message).toContain('预演')
    expect(message).toContain('未做任何修改')
    expect(message).toContain('timer-1')
    expect(message).toContain('喝水')
    expect(message).toContain('属于 s1「本会话」')
  })

  it('renders a read-only event query with outcome, kind, session, and reason', async () => {
    const message = (await run(fakeManager([]), 'context_events', { outcome: 'failed' })).message
    expect(message).toContain('日志查询')
    expect(message).toContain('[failed]')
    expect(message).toContain('agent.timer')
    expect(message).toContain('@s1')
    expect(message).toContain('投递失败')
  })

  it('renders every requested message and labels cross-session provenance', async () => {
    const base = fakeManager([])
    const manager: DaybreakSentinelToolManager = {
      ...base,
      async sessionRead() {
        return {
          sessionId: 's2',
          title: '目标会话',
          hasMore: true,
          messages: [
            { seq: 1, time: NOW - 30_000, role: 'user', text: '人类第一条', source: 'human' },
            {
              seq: 2, time: NOW - 20_000, role: 'user', text: '跨会话第二条', source: 'cross-session',
              envelope: {
                senderSessionId: 's1', senderTitle: '发送者', targetSessionId: 's2',
                messageId: 'm-2', conversationId: 'g-1', replyTo: 'm-1',
              },
            },
            { seq: 3, time: NOW - 10_000, role: 'assistant', text: '助手第三条', source: 'assistant' },
            { seq: 4, time: NOW, role: 'user', text: '人类第四条', source: 'human' },
          ],
        }
      },
    }
    const message = (await run(manager, 'session_read', { targetSession: 's2' })).message
    expect(message).toContain('4 条消息')
    expect(message).toContain('首条（用户')
    expect(message).toContain('人类第一条')
    expect(message).toContain('第2条（用户')
    expect(message).toContain('跨会话第二条')
    expect(message).toContain('跨会话消息')
    expect(message).toContain('发送者')
    expect(message).toContain('messageId=m-2')
    expect(message).toContain('回复 m-1')
    expect(message).toContain('第3条（助手')
    expect(message).toContain('助手第三条')
    expect(message).toContain('末条（用户')
    expect(message).toContain('人类第四条')
  })

  it('lists and cancels one context definition through the unified tools', async () => {
    const manager = fakeManager([])
    const listed = await run(manager, 'context_list', { kind: 'timer' })
    expect(listed.message).toContain('timer-1')
    expect(listed.message).toContain('喝水')
    const cancelled = await run(manager, 'context_cancel', { kind: 'timer', id: 'timer-1' })
    expect(cancelled.message).toContain('已取消 timer')
  })

  it('names the created rule id in the create reply', async () => {
    const message = (await run(fakeManager([]), 'event_rule_create', {
      name: '规则', trigger: { kind: 'internal', event: 'turn/start' }, contentTemplate: 'x',
    })).message
    expect(message).toContain('rule-1')
    expect(message).toContain('已创建规则')
  })

  it('reports actual title, preset, and workspace after session creation', async () => {
    const message = (await run(fakeManager([]), 'session_create', { title: '新会话', initialMessage: '你好' })).message
    expect(message).toContain('s9')
    expect(message).toContain('实际标题')
    expect(message).toContain('preset-x')
    expect(message).toContain('/tmp/ws')
    expect(message).toContain('警告')
    expect(message).toContain('创建者 s1')
    expect(message).toContain('初始消息已直接插入')
  })

  it('forwards the delivery path from create arguments into the draft', async () => {
    const captured: Captured = { absenceDrafts: [] }
    const manager = fakeManager([], captured)
    await run(manager, 'absence_create', { kinds: ['demo.ping'], quietSeconds: 30, delivery: 'queue' })
    expect(captured.absenceDrafts).toHaveLength(1)
    expect(captured.absenceDrafts[0]?.delivery).toBe('queue')

    const direct: Captured = { absenceDrafts: [] }
    await run(fakeManager([], direct), 'absence_create', { kinds: ['demo.ping'], quietSeconds: 30 })
    expect(direct.absenceDrafts[0]?.delivery).toBeUndefined()
  })
})
