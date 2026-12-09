/**
 * Presentation of the three context views: 事件 renders subscriptions,
 * parameters, and rules; 定时 renders timers, presets, and absence reminders;
 * 日志 renders the injection log. The native tab strip owns the tab labels, so
 * no view renders an in-page tab bar.
 */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ContextSnapshot, TimerSnapshot } from '../../src/types.ts'
import {
  EventsView, LogView, TimersView, presetFormInitial, timerFormInitial,
  type EventsViewProps, type LogViewProps, type TimersViewProps,
} from '../../src/client/DaybreakSentinelView.tsx'
import { CONTEXT_VIEWS } from '../../src/client/index.ts'
import { absencePatch, rulePatch } from '../../src/client/DaybreakSentinelPage.tsx'
import { zh, type DaybreakSentinelLocaleKey } from '../../src/client/locales.ts'
import type { DaybreakSentinelTranslate } from '../../src/client/DaybreakSentinelView.tsx'

const t = ((key: DaybreakSentinelLocaleKey, vars?: Readonly<Record<string, string>>): string => {
  const template = zh[key] ?? key
  if (vars === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match)
}) as DaybreakSentinelTranslate

function snapshot(): ContextSnapshot {
  return {
    contexts: [
      {
        kind: 'app.message', nameZh: '应用消息', description: '外部渠道进入的消息', ttlMs: 60_000,
        backlog: 2, enabledBy: { s1: true }, subscribed: true,
        parameters: [{
          key: 'sources', labelZh: '来源会话', type: 'session', multiple: true, allowAll: true, allowFuture: true,
          options: [{ value: 's1', labelZh: '当前会话' }],
        }],
        params: { sources: ['s1'] },
      },
      {
        kind: 'live.event', nameZh: '实时事件', description: '直播与语音的实时事件', ttlMs: 5_000,
        backlog: 0, enabledBy: { s1: false }, subscribed: false,
        parameters: [{ key: 'level', labelZh: '级别', type: 'enum', options: [{ value: 'low', labelZh: '低' }] }],
        params: {},
      },
    ],
    events: [
      {
        id: 'e1', eventId: 'evt-1', kind: 'app.message', source: 'hoarding-calico', outcome: 'delivered',
        at: Date.UTC(2026, 0, 1, 12, 34, 56), detail: '1 个会话',
      },
      { id: 'e2', kind: 'unknown.kind', outcome: 'failed', at: Date.UTC(2026, 0, 1, 12, 35, 0) },
    ],
    rules: [{
      id: 'rule-1', ownerSessionId: 's1', name: '回合规则',
      trigger: { kind: 'internal', event: 'turn/start' }, where: [],
      contentTemplate: '回合开始', wake: false, visibility: {}, cooldownMs: 0, maxFires: 0,
      enabled: true, fireCount: 2, createdAt: 1, updatedAt: 1,
    }],
  }
}

function timers(): TimerSnapshot {
  return {
    now: Date.UTC(2026, 0, 1, 12, 0, 0),
    settings: { httpPollAllowedHosts: [], updatedAt: 0 },
    timers: [{
      id: 'timer-1', ownerSessionId: 's1', name: '喝水', content: '该喝水了。',
      schedule: { kind: 'after', afterMs: 60_000 }, wake: false, anchorAt: 1, enabled: true,
      nextDueAt: Date.UTC(2026, 0, 1, 12, 1, 0), firedCount: 0, createdAt: 1, updatedAt: 1,
    }],
    presets: [{
      id: 'preset-1', ownerSessionId: 's1', name: '每日提醒', content: '每日提醒正文',
      schedule: { kind: 'seconds', everySeconds: 3_600 }, wake: true, createdAt: 1,
    }],
    absences: [{
      id: 'absence-1', ownerSessionId: 's1', kinds: ['app.message'], quietMs: 300_000,
      lastSeenAt: 1, fired: false, enabled: true, createdAt: 1, updatedAt: 1,
    }],
  }
}

function renderEvents(overrides: Partial<EventsViewProps> = {}): string {
  const props: EventsViewProps = {
    t,
    pending: false,
    snapshot: snapshot(),
    sessionId: 's1',
    draft: {},
    onToggle: () => {},
    onParams: () => {},
    onDelivery: () => {},
    onSubscribeFuture: () => {},
    onUpdateSettings: () => {},
    onRuleCreate: () => {},
    onRuleUpdate: () => {},
    onRuleTest: () => {},
    onRulePause: () => {},
    onRuleCancel: () => {},
    onRuleSubscriptionCreate: () => undefined,
    onRuleSubscriptionUpdate: () => undefined,
    onRuleSubscriptionDelete: () => false,
    onRuleSubscriptionPause: () => false,
    onContextSubscriptionCreate: () => undefined,
    onContextSubscriptionUpdate: () => undefined,
    onContextSubscriptionDelete: () => false,
    onContextSubscriptionPause: () => false,
    onTurnCreate: () => undefined,
    onTurnUpdate: () => undefined,
    ...overrides,
  }
  return renderToStaticMarkup(createElement(EventsView, props))
}

function renderTimers(overrides: Partial<TimersViewProps> = {}): string {
  const props: TimersViewProps = {
    t,
    pending: false,
    snapshot: timers(),
    onCreateTimer: () => {},
    onUpdateTimer: () => {},
    onPauseTimer: () => {},
    onCancelTimer: () => {},
    onCreatePreset: () => {},
    onUpdatePreset: () => {},
    onAdoptPreset: () => {},
    onDeletePreset: () => {},
    onCreateAbsence: () => {},
    onUpdateAbsence: () => {},
    onCancelAbsence: () => {},
    onCleanup: () => {},
    ...overrides,
  }
  return renderToStaticMarkup(createElement(TimersView, props))
}

function renderLog(overrides: Partial<LogViewProps> = {}): string {
  const props: LogViewProps = { t, pending: false, snapshot: snapshot(), ...overrides }
  return renderToStaticMarkup(createElement(LogView, props))
}

describe('daybreak sentinel views', () => {
  it('registers the three root views in the documented order', () => {
    expect(CONTEXT_VIEWS.map(view => view.order)).toEqual([22, 23, 24])
    expect(CONTEXT_VIEWS.map(view => view.tab)).toEqual(['events', 'timers', 'log'])
    expect(CONTEXT_VIEWS.map(view => view.label)).toEqual(['tabEvents', 'tabTimers', 'tabLog'])
  })

  it('renders two equal event columns for subscriptions and creation', () => {
    const markup = renderEvents({ snapshot: { contexts: [], events: [], rules: [] } })
    expect(markup).toContain('已订阅事件')
    expect(markup).toContain('订阅新事件')
    expect(markup).toContain('还没有订阅')
    expect(markup).toContain('创建新事件规则')
    expect(markup).toContain('turn消息订阅')
    expect(markup).not.toContain('role="tablist"')
    expect(renderTimers()).not.toContain('role="tablist"')
    expect(renderLog()).not.toContain('role="tablist"')
  })

  it('lists subscribed events on the left and available events on the right', () => {
    const markup = renderEvents()
    expect(markup).toContain('data-context-kind="app.message"')
    expect(markup).toContain('应用消息')
    expect(markup).toContain('外部渠道进入的消息')
    expect(markup).toContain('TTL 1 分钟')
    expect(markup).toContain('已订阅')
    expect(markup).toContain('data-rule-id="rule-1"')
    expect(markup).toContain('回合规则')
  })

  it('renders the turn message entry even when no context kind is registered', () => {
    const markup = renderEvents({
      snapshot: { contexts: [], events: [], rules: [] },
      turnList: {
        subscriptions: [{
          id: 'turn-1', subscriberSessionId: 's1', groupId: 'g1',
          sources: [{ sessionId: 's2', cursor: { turn: 2, seq: 9 } }],
          enabled: true, wake: true, createdAt: 1, updatedAt: 1,
        }],
        watchers: [],
        members: [{ sessionId: 's2', title: '目标会话', running: false, blank: false, updatedAt: 1 }],
      },
    })
    expect(markup).toContain('data-event-type="turn"')
    expect(markup).toContain('turn消息订阅')
    expect(markup).toContain('1 个来源')
    expect(markup).toContain('已订阅')
  })

  it('renders custom-event rules with their trigger and fire count', () => {
    const markup = renderEvents()
    expect(markup).toContain('data-rule-id="rule-1"')
    expect(markup).toContain('回合规则')
    expect(markup).toContain('一轮开始')
    expect(markup).toContain('已触发 2 次')
  })

  it('renders timers, presets, and absence reminders in the scheduled list', () => {
    const markup = renderTimers()
    expect(markup).toContain('已定时（Scheduled）')
    expect(markup).toContain('新建定时（New Schedule）')
    expect(markup).toContain('喝水')
    expect(markup).toContain('定时器（Timer）')
    expect(markup).toContain('每日提醒')
    expect(markup).toContain('定时预设（Preset）')
    expect(markup).toContain('app.message')
    expect(markup).toContain('安静提醒（Absence）')
    expect(markup).toContain('待命')
    expect(markup).toContain('创建定时器（Timer）')
    expect(markup).toContain('创建定时预设（Preset）')
    expect(markup).toContain('创建安静提醒（Absence）')

    const scheduledColumn = markup.slice(
      markup.indexOf('data-timers-column="scheduled"'),
      markup.indexOf('data-timers-column="create"'),
    )
    const createColumn = markup.slice(markup.indexOf('data-timers-column="create"'))
    expect(scheduledColumn).toContain('喝水')
    expect(scheduledColumn).toContain('app.message')
    expect(scheduledColumn).not.toContain('每日提醒')
    expect(createColumn).toContain('每日提醒')
  })

  it('renders the injection log with localized outcomes and kind names', () => {
    const markup = renderLog()
    expect(markup).toContain('12:34:56')
    expect(markup).toContain('投递')
    expect(markup).toContain('应用消息')
    expect(markup).toContain('hoarding-calico')
    expect(markup).toContain('1 个会话')
    expect(markup).toContain('失败')
    expect(markup).toContain('unknown.kind')
  })

  it('explains empty event, timer, and log surfaces', () => {
    expect(renderEvents({ snapshot: { contexts: [], events: [], rules: [] } })).toContain('还没有订阅')
    expect(renderTimers({ snapshot: { now: 0, timers: [], presets: [], absences: [], settings: { httpPollAllowedHosts: [], updatedAt: 0 } } })).toContain('还没有定时')
    expect(renderLog({ snapshot: { contexts: [], events: [] } })).toContain('还没有事件记录。')
  })

  it('shows a write in flight', () => {
    const markup = renderEvents({ pendingKind: 'app.message' })
    expect(markup).toContain('正在写入…')
    expect(markup).toContain('aria-busy="true"')
  })

  it('carries no orchestration or health copy', () => {
    for (const markup of [renderEvents(), renderTimers(), renderLog()]) {
      expect(markup).not.toContain('编排')
      expect(markup).not.toContain('健康')
    }
  })
})

describe('delivery path in edit forms', () => {
  it('keeps the timer delivery path in the edit form initial values', () => {
    const timer = timers().timers[0]
    if (timer === undefined) throw new Error('missing timer fixture')
    expect(timerFormInitial({ ...timer, delivery: 'queue' })).toMatchObject({
      name: '喝水',
      content: '该喝水了。',
      schedule: { kind: 'after', afterMs: 60_000 },
      delivery: 'queue',
    })
  })

  it('keeps the preset delivery path in the edit form initial values', () => {
    const preset = timers().presets[0]
    if (preset === undefined) throw new Error('missing preset fixture')
    expect(presetFormInitial({ ...preset, delivery: 'queue' })).toMatchObject({
      name: '每日提醒',
      schedule: { kind: 'seconds', everySeconds: 3_600 },
      delivery: 'queue',
    })
  })

  it('omits delivery when the definition never chose one', () => {
    const timer = timers().timers[0]
    const preset = timers().presets[0]
    if (timer === undefined || preset === undefined) throw new Error('missing timer fixtures')
    expect('delivery' in timerFormInitial(timer)).toBe(false)
    expect('delivery' in presetFormInitial(preset)).toBe(false)
  })

  it('renders the subscription delivery path next to its source count', () => {
    const markup = renderEvents({
      snapshot: { contexts: [], events: [], rules: [] },
      turnList: {
        subscriptions: [{
          id: 'turn-1', subscriberSessionId: 's1', groupId: 'g1',
          sources: [{ sessionId: 's2', cursor: { turn: 2, seq: 9 } }],
          enabled: true, wake: true, delivery: 'queue', createdAt: 1, updatedAt: 1,
        }],
        watchers: [],
        members: [{ sessionId: 's2', title: '目标会话', running: false, blank: false, updatedAt: 1 }],
      },
    })
    expect(markup).toContain('1 个来源 · 排队等待（Queue）')
    expect(markup).toContain('排队等待（Queue）')
  })

  it('keeps the rule delivery path in the update patch', () => {
    const previous = snapshot().rules?.[0]
    if (previous === undefined) throw new Error('missing rule fixture')
    const patch = rulePatch({
      name: '回合规则', trigger: { kind: 'internal', event: 'turn/start' }, where: [],
      contentTemplate: '回合开始', wake: false, delivery: 'queue',
    }, previous)
    expect(patch.delivery).toBe('queue')
    expect(patch.name).toBe('回合规则')
  })

  it('keeps the absence delivery path in the update patch', () => {
    const patch = absencePatch({
      kinds: ['app.message'], quietMs: 300_000, delivery: 'queue',
    })
    expect(patch.delivery).toBe('queue')
    expect(patch.quietMs).toBe(300_000)
  })
})