/**
 * Model-facing tools of the daybreak sentinel: timers, timer presets, absence
 * watchers, and custom-event rules.
 *
 * The semantic split is explicit in every description: a pure time event uses
 * `timer_*`; a condition or script over internal/external events uses
 * `event_rule_*`. A pure time rule must not be modelled as an event rule.
 *
 * @module @elysium/daybreak-sentinel/tools
 */

import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ParameterSchemaSpec, ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {
  AbsenceDraft, AbsencePatch, AbsenceTimer, DeliveryMode, EventQueryFilter, EventQueryResult,
  EventRule, EventRuleDraft, EventRulePatch, EventParameterValues,
  RuleCondition, RuleScript, RuleTestResult, RuleTrigger, TimerDraft, TimerInstance, TimerPatch, TimerPreset,
  TimerSchedule, TimerSnapshot, CleanupFilter, CleanupKind, CleanupResult, SessionCreateResult, SessionInfo,
  SessionMessage, SessionSendResult, ContextCancelResult, ContextDefinitionKind, ContextDefinitionSummary,
} from './types.ts'
import type {
  TurnSubscriptionRecord, TurnUnsubscribeResult, TurnWatcherView,
} from './turn-subscriptions.ts'
import { DaybreakSentinelError, describeError } from './errors.ts'

/** Manager operations the tools read and write. */
export interface DaybreakSentinelToolManager {
  /** Read one session's timer surface. */
  timers(sessionId: string): Promise<TimerSnapshot>
  /** Create one timer. */
  createTimer(sessionId: string, draft: TimerDraft, targetSession?: string): Promise<TimerInstance>
  /** Change one timer. */
  updateTimer(sessionId: string, id: string, patch: TimerPatch): Promise<TimerInstance>
  /** Pause or resume one timer. */
  pauseTimer(sessionId: string, id: string, paused: boolean): Promise<TimerInstance>
  /** Remove one timer. */
  cancelTimer(sessionId: string, id: string): Promise<void>
  /** Create one timer preset. */
  createTimerPreset(sessionId: string, draft: TimerDraft): Promise<TimerPreset>
  /** Change one timer preset. */
  updateTimerPreset(sessionId: string, presetId: string, patch: TimerPatch): Promise<TimerPreset>
  /** Delete one timer preset; adopted timers remain. */
  deleteTimerPreset(sessionId: string, presetId: string): Promise<void>
  /** Adopt one timer preset. */
  adoptTimerPreset(sessionId: string, presetId: string): Promise<TimerInstance>
  /** Create one absence watcher. */
  createAbsence(sessionId: string, draft: AbsenceDraft, targetSession?: string): Promise<AbsenceTimer>
  /** Change one absence watcher. */
  updateAbsence(sessionId: string, id: string, patch: AbsencePatch): Promise<AbsenceTimer>
  /** Remove one absence watcher. */
  cancelAbsence(sessionId: string, id: string): Promise<void>
  /** List one session's custom-event rules. */
  rulesFor(sessionId: string): Promise<readonly EventRule[]>
  /** Create one custom-event rule. */
  createRule(sessionId: string, draft: EventRuleDraft, targetSession?: string): Promise<EventRule>
  /** Change one custom-event rule. */
  updateRule(sessionId: string, id: string, patch: EventRulePatch): Promise<EventRule>
  /** Evaluate one rule without publishing. */
  testRule(sessionId: string, id: string): Promise<RuleTestResult>
  /** Pause or resume one rule. */
  pauseRule(sessionId: string, id: string, paused: boolean): Promise<EventRule>
  /** Remove one rule. */
  cancelRule(sessionId: string, id: string): Promise<void>
  /** Explicitly subscribe or unsubscribe the owner to a generated rule kind. */
  setRuleSubscribed(sessionId: string, id: string, subscribed: boolean): Promise<EventRule>
  /** Group-scoped session tools. */
  sessionList(sessionId: string, signal: AbortSignal): Promise<readonly SessionInfo[]>
  sessionRead(sessionId: string, targetSessionId: string, maxMessages: number, signal: AbortSignal): Promise<{
    readonly sessionId: string
    readonly title?: string
    readonly messages: readonly SessionMessage[]
    readonly hasMore: boolean
  }>
  sessionSend(sessionId: string, targets: readonly string[], text: string, signal: AbortSignal, replyTo?: string, delivery?: DeliveryMode): Promise<readonly SessionSendResult[]>
  sessionCreate(sessionId: string, spec: {
    group?: string
    preset?: string
    workspace?: string
    cwd?: string
    title?: string
    provider?: string
    model?: string
    reasoningEffort?: string
    initialMessage?: string
    delivery?: DeliveryMode
  }, signal: AbortSignal): Promise<SessionCreateResult>
  /** Turn subscriptions owned by one session plus watchers of its turns. */
  turnList(sessionId: string): Promise<{
    readonly subscriptions: readonly TurnSubscriptionRecord[]
    readonly watchers: readonly TurnWatcherView[]
  }>
  /** Add same-group sources to the caller's turn subscription. */
  turnSubscribe(sessionId: string, sources: readonly string[], wake?: boolean): Promise<TurnSubscriptionRecord>
  /** Remove a turn subscription, selected sources, or every subscription. */
  turnUnsubscribe(sessionId: string, selector: {
    readonly subscriptionId?: string
    readonly sources?: readonly string[]
  }): Promise<TurnUnsubscribeResult>
  /** Pause or resume one owned turn subscription. */
  turnSetEnabled(sessionId: string, subscriptionId: string, enabled: boolean): Promise<TurnSubscriptionRecord>
  /** Bulk cleanup by kinds/name/tag or test data. */
  cleanup(sessionId: string, filter: CleanupFilter): Promise<CleanupResult>
  /** Read-only recent event log query. */
  events(sessionId: string, filter: EventQueryFilter): Promise<EventQueryResult>
  /** Unified timer/absence/rule definitions visible to the caller. */
  contextList(sessionId: string, kind?: ContextDefinitionKind): Promise<readonly ContextDefinitionSummary[]>
  /** Cancel exactly one timer/absence/rule. */
  contextCancel(sessionId: string, kind: ContextDefinitionKind, id: string): Promise<ContextCancelResult>
}

/** The final model-facing DaybreakSentinel surface. */
const MODEL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'timer_create',
  'absence_create',
  'event_rule_create',
  'event_rule_test',
  'session_create',
  'session_list',
  'session_send',
  'context_list',
  'context_cancel',
])

/** Chinese display name of every tool, registered with the orchestrator when present. */
export const TOOL_NAME_ZH: Readonly<Record<string, string>> = {
  timer_create: '创建定时器',
  absence_create: '创建安静提醒',
  event_rule_create: '创建事件规则',
  event_rule_test: '测试事件规则',
  session_create: '创建会话',
  session_list: '列出会话群组成员',
  session_send: '发送会话消息',
  context_list: '查看定义列表',
  context_cancel: '取消一个定义',
}

/** Standard tool output declaration. */
const OUTPUT = {
  schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' as const, required: true as const },
      message: { type: 'string' as const, required: true as const },
      data: { type: 'json' as const },
    },
  },
  render: (_args: unknown, value: unknown): { type: 'text'; text: string }[] => {
    const message = typeof value === 'object' && value !== null
      && typeof (value as { message?: unknown }).message === 'string'
      ? (value as { message: string }).message
      : '完成。'
    return [{ type: 'text', text: message }]
  },
}

/** The canonical value type a tool output renders. */
type ToolValue = Parameters<ToolDefinition['output']['render']>[1]

interface ToolRun {
  /** Model-facing text. */
  readonly message: string
  /** Structured detail for the caller. */
  readonly data?: ToolValue
}

/**
 * Build one tool definition over the shared output declaration.
 * @param name - tool id.
 * @param description - model-facing Chinese description.
 * @param parameters - parameter schema.
 * @param run - execution callback.
 * @returns the registered definition.
 */
function tool<S extends ParameterSchemaSpec>(
  name: string,
  description: string,
  parameters: S,
  run: (args: Record<string, unknown>, exec: ToolRunContext) => Promise<ToolRun>,
): ToolDefinition {
  return defineTool({
    name,
    description,
    parameters,
    output: OUTPUT,
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const outcome = await run(args, exec)
      return {
        ok: true,
        message: outcome.message,
        ...(outcome.data === undefined ? {} : { data: outcome.data }),
      }
    },
  })
}

/** Refuse a tool call with the manager's stable code. */
function refusal(error: unknown): never {
  if (error instanceof DaybreakSentinelError) {
    throw new HarnessError(error.message, `DAYBREAK_SENTINEL_${error.code}`, { cause: error })
  }
  throw error
}

/** Resolve the calling session; the gate tools require one. */
function sessionOf(exec: ToolRunContext): string {
  const session = exec.agent?.session.id
  if (session === undefined) {
    throw new HarnessError('daybreak-sentinel 的工具必须在会话内调用。', 'DAYBREAK_SENTINEL_NO_SESSION')
  }
  return session
}

function json(value: unknown): ToolValue {
  return JSON.parse(JSON.stringify(value)) as ToolValue
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  return String(value)
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DaybreakSentinelError('RULE_INVALID', `${label} 必须是对象`)
  }
  return value as Record<string, unknown>
}

function asStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
    throw new DaybreakSentinelError('RULE_INVALID', `${label} 必须是字符串数组`)
  }
  return [...value]
}

/** Read the shared `delivery` argument; omitted means direct insertion. */
function deliveryOf(args: Record<string, unknown>): DeliveryMode {
  const value = args['delivery']
  if (value === undefined) return 'direct'
  if (value === 'direct' || value === 'queue') return value
  throw new DaybreakSentinelError('PARAM_INVALID', 'delivery 必须是 "direct" 或 "queue"')
}

/** Spread the optional delivery field for a draft or patch. */
function deliveryField(args: Record<string, unknown>): { readonly delivery?: DeliveryMode } {
  return args['delivery'] === undefined ? {} : { delivery: deliveryOf(args) }
}

/** Schema fragment shared by every tool that chooses a delivery path. */
const DELIVERY_PARAMETER = {
  delivery: {
    type: 'string' as const,
    enum: ['direct', 'queue'],
    description: '投递方式：direct（默认）直接插入目标会话的下一个步骤，active 事件在目标空闲时立即唤醒、passive 事件不唤醒；queue 进入目标的排队缓冲，在目标空闲后合并成一次注入，绝不插入运行中的轮次，active 事件空闲时开一轮、passive 事件不唤醒。',
  },
}

/**
 * Build every DaybreakSentinel tool.
 * @param manager - the Host manager implementing the operations.
 * @returns every model-facing definition.
 */
export function buildDaybreakSentinelTools(manager: DaybreakSentinelToolManager): readonly ToolDefinition[] {
  const scheduleParameters: ParameterSchemaSpec = {
    at: { type: 'string', description: '绝对时间（ISO-8601）。与 afterSeconds / rrule / everySeconds 四选一。' },
    afterSeconds: { type: 'number', description: '相对秒数。四选一。' },
    rrule: { type: 'string', description: 'RRULE 文本，可带 DTSTART 行。四选一。RRULE 最小粒度为 1 分钟；需要秒级间隔请使用 everySeconds。' },
    timeZone: { type: 'string', description: 'RRULE 的 IANA 时区；省略时使用 UTC。' },
    everySeconds: { type: 'integer', description: '固定秒级间隔。四选一。' },
    expiresAt: { type: 'string', description: '可选的过期时间（ISO-8601）。' },
  }

  const listParameters: ParameterSchemaSpec = {
    limit: { type: 'integer', description: '每类最多返回条数；默认 20，最大 100。' },
    offset: { type: 'integer', description: '从第几个开始返回；默认 0，用于翻页。' },
  }

  return [
    tool(
      'timer_create',
      '创建一个属于当前会话的定时器。纯时间事件使用本工具；条件或脚本请使用 event_rule_*。'
        + ' 到点只注入当前会话，不会注册成可被其他会话订阅的事件。',
      {
        name: { type: 'string', required: true, description: '定时器名称。' },
        content: { type: 'string', required: true, description: '到点时注入的正文。' },
        wake: { type: 'boolean', description: '到点是否唤醒一轮；默认 true。高频秒级定时器会自动合并。' },
        ...DELIVERY_PARAMETER,
        ...scheduleParameters,
        targetSession: { type: 'string', description: '目标会话；默认当前会话，必须同属一个会话群组。' },
        tag: { type: 'string', description: '清理标签，例如 test 前缀表示测试数据。' },
        maxFires: { type: 'integer', description: '最大触发次数；0 或不传表示不限。' },
        autoDelete: { type: 'boolean', description: '达到 maxFires 后删除定义；不传 maxFires 时默认 1 次。' },
      },
      async (args, exec) => {
        try {
          const timer = await manager.createTimer(sessionOf(exec), timerDraft(args), optionalString(args, 'targetSession'))
          return { message: `已创建定时器「${timer.name}」（id: ${timer.id}），下次触发：${formatInstant(timer.nextDueAt)}。`, data: json(timer) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_list',
      '列出当前会话的定时器、可采用的定时预设和安静提醒。纯时间事件使用 timer_*；条件或脚本请使用 event_rule_*。'
        + ' 列表支持 limit/offset 翻页，避免一次输出过多。',
      { ...listParameters },
      async (args, exec) => {
        try {
          const snapshot = await manager.timers(sessionOf(exec))
          const timers = pageOf(snapshot.timers, args['limit'], args['offset'])
          const presets = pageOf(snapshot.presets, args['limit'], args['offset'])
          const absences = pageOf(snapshot.absences, args['limit'], args['offset'])
          return {
            message: formatTimerList(snapshot, timers, presets, absences),
            data: json({
              now: snapshot.now,
              timers: timers.items.map(timerListRow),
              presets: presets.items.map(presetListRow),
              absences: absences.items.map(absenceListRow),
              totals: { timers: timers.total, presets: presets.total, absences: absences.total },
              truncated: timers.truncated || presets.truncated || absences.truncated,
            }),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_update',
      '修改当前会话的定时器。修改时间字段会替换整个时间计划并重新计算下次触发。',
      {
        id: { type: 'string', required: true, description: '定时器 id。' },
        name: { type: 'string', description: '新名称。' },
        content: { type: 'string', description: '新注入正文。' },
        wake: { type: 'boolean', description: '新的唤醒策略。' },
        enabled: { type: 'boolean', description: '暂停或恢复。' },
        at: { type: 'string', description: '新的绝对时间；与 afterSeconds / rrule / everySeconds 四选一。' },
        afterSeconds: { type: 'number', description: '新的相对秒数。' },
        rrule: { type: 'string', description: '新的 RRULE 文本。' },
        timeZone: { type: 'string', description: '新的 IANA 时区。' },
        everySeconds: { type: 'integer', description: '新的秒级间隔。' },
        expiresAt: { type: 'string', description: '新的过期时间；传空字符串清除。' },
        tag: { type: 'string', description: '新的清理标签；传空字符串清除。' },
        maxFires: { type: 'integer', description: '新的最大触发次数；0 表示不限。' },
        autoDelete: { type: 'boolean', description: '达到次数后是否删除。' },
      },
      async (args, exec) => {
        try {
          const timer = await manager.updateTimer(sessionOf(exec), String(args['id']), timerPatch(args))
          return { message: `已更新定时器「${timer.name}」，下次触发：${formatInstant(timer.nextDueAt)}。`, data: json(timer) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_pause',
      '暂停或恢复当前会话的定时器。暂停保留时间计划，恢复后从当前时间重新计算。',
      {
        id: { type: 'string', required: true, description: '定时器 id。' },
        paused: { type: 'boolean', required: true, description: 'true 暂停，false 恢复。' },
      },
      async (args, exec) => {
        try {
          const timer = await manager.pauseTimer(sessionOf(exec), String(args['id']), args['paused'] === true)
          return { message: `定时器「${timer.name}」已${timer.enabled ? '恢复' : '暂停'}。`, data: json(timer) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_cancel',
      '取消当前会话的定时器。定时器从文档中移除，之后不会再注入。',
      { id: { type: 'string', required: true, description: '定时器 id。' } },
      async (args, exec) => {
        try {
          await manager.cancelTimer(sessionOf(exec), String(args['id']))
          return { message: '定时器已取消。' }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_preset_create',
      '创建一个共享的定时预设。其他会话采用后生成各自独立的定时器；修改预设不会改动已采用实例。',
      {
        name: { type: 'string', required: true, description: '预设名称。' },
        content: { type: 'string', required: true, description: '采用后注入的正文。' },
        wake: { type: 'boolean', description: '采用时默认是否唤醒；默认 true。' },
        ...scheduleParameters,
        tag: { type: 'string', description: '清理标签。' },
      },
      async (args, exec) => {
        try {
          const preset = await manager.createTimerPreset(sessionOf(exec), timerDraft(args))
          return { message: `已创建定时预设「${preset.name}」（id: ${preset.id}）。`, data: json(preset) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_preset_list',
      '列出可采用的定时预设。预设只保存时间与内容模板，不保存任何会话实例状态。支持 limit/offset 翻页。',
      { ...listParameters },
      async (args, exec) => {
        try {
          const snapshot = await manager.timers(sessionOf(exec))
          const page = pageOf(snapshot.presets, args['limit'], args['offset'])
          return {
            message: page.total === 0 ? '当前没有定时预设。' : formatPresetList(page),
            data: json({ presets: page.items.map(presetListRow), total: page.total, truncated: page.truncated }),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_preset_adopt',
      '采用一个定时预设，为当前会话生成独立定时器。每个实例有自己的下次触发、暂停和状态，不会 fan-out。',
      { presetId: { type: 'string', required: true, description: '定时预设 id。' } },
      async (args, exec) => {
        try {
          const timer = await manager.adoptTimerPreset(sessionOf(exec), String(args['presetId']))
          return { message: `已采用预设计时器「${timer.name}」，下次触发：${formatInstant(timer.nextDueAt)}。`, data: json(timer) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_preset_update',
      '修改一个定时预设。采用过的定时器保持独立，不会被自动改动。',
      {
        presetId: { type: 'string', required: true, description: '定时预设 id。' },
        name: { type: 'string', description: '新名称。' },
        content: { type: 'string', description: '新注入正文。' },
        wake: { type: 'boolean', description: '新的默认唤醒策略。' },
        ...scheduleParameters,
        tag: { type: 'string', description: '新的清理标签；传空字符串清除。' },
      },
      async (args, exec) => {
        try {
          const preset = await manager.updateTimerPreset(sessionOf(exec), String(args['presetId']), timerPatch(args))
          return { message: `定时预设「${preset.name}」已更新。`, data: json(preset) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'timer_preset_delete',
      '删除一个定时预设。采用过的定时器保持不变并继续运行。',
      { presetId: { type: 'string', required: true, description: '定时预设 id。' } },
      async (args, exec) => {
        try {
          await manager.deleteTimerPreset(sessionOf(exec), String(args['presetId']))
          return { message: '定时预设已删除；已采用的定时器保持不变。' }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'absence_create',
      '创建一个安静提醒：指定事件类型一段时间没有发布时，向当前会话注入一次提醒。'
        + ' 它观察全局发布记录，不需要当前会话订阅该事件。纯时间事件仍请使用 timer_*。',
      {
        name: { type: 'string', description: '提醒名称。' },
        kinds: { type: 'array', required: true, items: { type: 'string' }, description: '事件类型列表；传 ["*"] 表示任意类型。' },
        quietSeconds: { type: 'number', required: true, description: '安静多少秒后提醒。' },
        ...DELIVERY_PARAMETER,
        targetSession: { type: 'string', description: '目标会话；默认当前会话，必须同属一个会话群组。' },
        tag: { type: 'string', description: '清理标签。' },
        maxFires: { type: 'integer', description: '最大提醒次数；0 或不传表示不限。' },
        autoDelete: { type: 'boolean', description: '达到 maxFires 后删除。' },
      },
      async (args, exec) => {
        try {
          const absence = await manager.createAbsence(sessionOf(exec), {
            ...(args['name'] === undefined ? {} : { name: String(args['name']) }),
            kinds: asStringArray(args['kinds'], 'kinds'),
            quietMs: Number(args['quietSeconds']) * 1000,
            ...deliveryField(args),
            ...(args['tag'] === undefined ? {} : { tag: String(args['tag']) }),
            ...(args['maxFires'] === undefined ? {} : { maxFires: Number(args['maxFires']) }),
            ...(args['autoDelete'] === undefined ? {} : { autoDelete: args['autoDelete'] === true }),
          }, optionalString(args, 'targetSession'))
          return { message: `已创建安静提醒（id: ${absence.id}），观察 ${absence.kinds.join(' / ')}。`, data: json(absence) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'absence_list',
      '列出当前会话的安静提醒。每个提醒在触发后会等待被观察的事件再次出现才重新武装。支持 limit/offset 翻页。',
      { ...listParameters },
      async (args, exec) => {
        try {
          const snapshot = await manager.timers(sessionOf(exec))
          const page = pageOf(snapshot.absences, args['limit'], args['offset'])
          return {
            message: page.total === 0 ? '当前没有安静提醒。' : formatAbsenceList(page),
            data: json({ absences: page.items.map(absenceListRow), total: page.total, truncated: page.truncated }),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'absence_update',
      '修改当前会话的安静提醒。修改观察类型会重新按全局最近发布时间和当前时间计算等待。',
      {
        id: { type: 'string', required: true, description: '安静提醒 id。' },
        name: { type: 'string', description: '新名称。' },
        kinds: { type: 'array', items: { type: 'string' }, description: '新的事件类型列表。' },
        quietSeconds: { type: 'number', description: '新的安静秒数。' },
        enabled: { type: 'boolean', description: '暂停或恢复。' },
      },
      async (args, exec) => {
        try {
          const absence = await manager.updateAbsence(sessionOf(exec), String(args['id']), {
            ...(args['name'] === undefined ? {} : { name: String(args['name']) }),
            ...(args['kinds'] === undefined ? {} : { kinds: asStringArray(args['kinds'], 'kinds') }),
            ...(args['quietSeconds'] === undefined ? {} : { quietMs: Number(args['quietSeconds']) * 1000 }),
            ...(args['enabled'] === undefined ? {} : { enabled: args['enabled'] === true }),
          })
          return { message: `安静提醒已更新，观察 ${absence.kinds.join(' / ')}。`, data: json(absence) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'absence_cancel',
      '取消当前会话的安静提醒。',
      { id: { type: 'string', required: true, description: '安静提醒 id。' } },
      async (args, exec) => {
        try {
          await manager.cancelAbsence(sessionOf(exec), String(args['id']))
          return { message: '安静提醒已取消。' }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_create',
      '创建复杂条件下才使用的事件规则。纯时间事件请使用 timer_*，不要用本工具重复调度。'
        + ' 规则可观察内部 DSH 事件、HTTP 轮询、webhook、时间或安静条件，并生成可订阅的 agent.script.* 事件。',
      {
        name: { type: 'string', required: true, description: '规则名称。' },
        trigger: { type: 'json', required: true, description: '触发源对象：{kind: "internal"|"time"|"absence"|"http-poll"|"webhook"|"composite", ...}。' },
        where: { type: 'json', description: '条件数组，元素形如 {field, op, value}。' },
        contentTemplate: { type: 'string', required: true, description: '生成事件正文，可使用 {{params.foo}} 插值。' },
        ...DELIVERY_PARAMETER,
        script: { type: 'json', description: '可选的隔离脚本 {source, timeoutMs?, memoryMb?}，返回真值才触发。' },
        wake: { type: 'boolean', description: '生成事件是否唤醒一轮；默认 true。' },
        visibilitySessionIds: { type: 'array', items: { type: 'string' }, description: '可选的可见会话范围，只可收窄。' },
        cooldownMs: { type: 'number', description: '最小触发间隔（毫秒）。' },
        maxFires: { type: 'integer', description: '最大触发次数；0 表示不限。' },
        autoDelete: { type: 'boolean', description: '达到 maxFires 后自动删除规则并注销生成事件类型。' },
        autoSubscribe: { type: 'boolean', description: '自动订阅生成事件；默认 true。' },
        tag: { type: 'string', description: '清理标签。' },
        targetSession: { type: 'string', description: '目标会话；默认当前会话，必须同属一个会话群组。' },
        expiresAt: { type: 'string', description: '可选的过期时间（ISO-8601）。' },
        webhookSecret: { type: 'string', description: 'webhook 触发时必填的共享密钥；只保存哈希。注意：webhook 是已认证的 Remote 方法，不是公开 HTTP 路由；外部推送请使用 http-poll。' },
      },
      async (args, exec) => {
        try {
          const rule = await manager.createRule(sessionOf(exec), ruleDraft(args), optionalString(args, 'targetSession'))
          return { message: `已创建规则「${rule.name}」（id: ${rule.id}），生成事件类型 ${ruleGeneratedKind(rule.id)}。`, data: json(rule) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_list',
      '列出当前会话的事件规则及其运行状态。原始内部事件不会出现在订阅面板，只有规则生成的 agent.script.* 事件可订阅。支持 limit/offset 翻页。',
      { ...listParameters },
      async (args, exec) => {
        try {
          const rules = await manager.rulesFor(sessionOf(exec))
          const page = pageOf(rules, args['limit'], args['offset'])
          return {
            message: page.total === 0 ? '当前没有事件规则。' : formatRuleList(page),
            data: json({ rules: page.items.map(ruleListRow), total: page.total, truncated: page.truncated }),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_update',
      '修改当前会话的事件规则并热重载触发关系。时间字段会重新计算下次触发。',
      {
        id: { type: 'string', required: true, description: '规则 id。' },
        name: { type: 'string', description: '新名称。' },
        trigger: { type: 'json', description: '新的触发源对象。' },
        where: { type: 'json', description: '新的条件数组。' },
        contentTemplate: { type: 'string', description: '新的生成正文。' },
        script: { type: 'json', description: '新的隔离脚本；传 null 清除。' },
        wake: { type: 'boolean', description: '新的唤醒策略。' },
        visibilitySessionIds: { type: 'array', items: { type: 'string' }, description: '新的可见范围。' },
        cooldownMs: { type: 'number', description: '新的冷却毫秒数。' },
        maxFires: { type: 'integer', description: '新的最大触发次数。' },
        autoDelete: { type: 'boolean', description: '达到次数后是否自动删除。' },
        autoSubscribe: { type: 'boolean', description: '是否自动订阅生成事件。' },
        tag: { type: 'string', description: '新的清理标签；传空字符串清除。' },
        expiresAt: { type: 'string', description: '新的过期时间；传空字符串清除。' },
        webhookSecret: { type: 'string', description: '新的 webhook 密钥。注意：webhook 是已认证 Remote 方法，不是公开 HTTP 路由。' },
      },
      async (args, exec) => {
        try {
          const rule = await manager.updateRule(sessionOf(exec), String(args['id']), rulePatch(args))
          return { message: `规则「${rule.name}」已更新。`, data: json(rule) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_test',
      '用合成的触发上下文测试事件规则，不发布事件、不消耗触发次数。脚本仍会在隔离环境中执行。',
      { id: { type: 'string', required: true, description: '规则 id。' } },
      async (args, exec) => {
        try {
          const result = await manager.testRule(sessionOf(exec), String(args['id']))
          return { message: `${result.detail}${result.content === undefined ? '' : `；将发布：${result.content}`}`, data: json(result) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_pause',
      '暂停当前会话的事件规则。暂停保留定义和已注册的生成事件类型。',
      { id: { type: 'string', required: true, description: '规则 id。' } },
      async (args, exec) => {
        try {
          const rule = await manager.pauseRule(sessionOf(exec), String(args['id']), true)
          return { message: `规则「${rule.name}」已暂停。`, data: json(rule) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_resume',
      '恢复当前会话的事件规则。',
      { id: { type: 'string', required: true, description: '规则 id。' } },
      async (args, exec) => {
        try {
          const rule = await manager.pauseRule(sessionOf(exec), String(args['id']), false)
          return { message: `规则「${rule.name}」已恢复。`, data: json(rule) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_cancel',
      '取消当前会话的事件规则并注销其生成事件类型。',
      { id: { type: 'string', required: true, description: '规则 id。' } },
      async (args, exec) => {
        try {
          await manager.cancelRule(sessionOf(exec), String(args['id']))
          return { message: '事件规则已取消。' }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_subscribe',
      '让当前会话显式订阅某条规则生成的 agent.script.* 事件；默认规则创建时已自动订阅。',
      { id: { type: 'string', required: true, description: '规则 id。' } },
      async (args, exec) => {
        try {
          const rule = await manager.setRuleSubscribed(sessionOf(exec), String(args['id']), true)
          return { message: `已订阅规则「${rule.name}」生成的事件。`, data: json(rule) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'event_rule_unsubscribe',
      '取消当前会话对某条规则生成事件的订阅，规则本身继续运行。',
      { id: { type: 'string', required: true, description: '规则 id。' } },
      async (args, exec) => {
        try {
          const rule = await manager.setRuleSubscribed(sessionOf(exec), String(args['id']), false)
          return { message: `已取消订阅规则「${rule.name}」生成的事件。`, data: json(rule) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'session_list',
      '列出当前会话所在会话群组的成员。无群组时只返回当前会话；不会返回其他群组。支持 limit/offset 翻页。',
      { ...listParameters },
      async (args, exec) => {
        try {
          const sessions = await manager.sessionList(sessionOf(exec), exec.signal)
          const page = pageOf(sessions, args['limit'], args['offset'])
          return {
            message: page.total === 0 ? '当前会话没有可列出的群组成员。' : formatSessionList(page),
            data: json({ sessions: page.items, total: page.total, truncated: page.truncated }),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'session_read',
      '读取当前会话群组内某个会话的可见历史。跨群组目标会被拒绝。',
      {
        targetSession: { type: 'string', required: true, description: '目标会话 id。' },
        maxMessages: { type: 'integer', description: '最多读取的消息数；默认 20。' },
      },
      async (args, exec) => {
        try {
          const result = await manager.sessionRead(
            sessionOf(exec), String(args['targetSession']), Number(args['maxMessages'] ?? 20), exec.signal,
          )
          return { message: formatSessionRead(result), data: json(result) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'session_send',
      '向当前会话群组内一个或多个会话发送跨会话消息；delivery=direct（默认）直接插入目标的下一个步骤并在其空闲时唤醒，delivery=queue 先进入排队缓冲、在目标空闲后合并成一次注入（绝不插入运行中的轮次）。失败会立即按目标返回原因。不会改写目标会话标题。targets 可包含 "@group"，表示当前群组内除自己外的全部成员，会按同一 delivery 发送给所有目标。允许把自己作为 target。可用 replyTo 引用上一条消息的 messageId；首条消息的 messageId 会成为 conversationId 根。',
      {
        targets: {
          type: 'array',
          required: true,
          items: { type: 'string' },
          description: '目标会话 id 列表；可包含 "@group" 表示群组内除自己外的所有成员，直接群发，不再需要确认参数。',
        },
        text: { type: 'string', required: true, description: '发送的正文。' },
        replyTo: { type: 'string', description: '可选：要回复的上一条消息 messageId；回复继承该线程的根 conversationId。' },
        ...DELIVERY_PARAMETER,
      },
      async (args, exec) => {
        try {
          const caller = sessionOf(exec)
          const requested = asStringArray(args['targets'], 'targets')
          const wantsGroup = requested.includes('@group')
          let targets = requested.filter(target => target !== '@group')
          let groupNote = ''
          if (wantsGroup) {
            const members = await manager.sessionList(caller, exec.signal)
            const groupTargets = members.map(member => member.sessionId).filter(id => id !== caller)
            targets = [...new Set([...targets, ...groupTargets])]
            groupNote = `（@group 直接群发 ${String(groupTargets.length)} 个其他成员）`
            if (targets.length === 0) return { message: '当前群组没有其他成员，未发送。' }
          }
          const replyTo = optionalString(args, 'replyTo')
          const delivery = deliveryOf(args)
          const results = await manager.sessionSend(caller, targets, String(args['text']), exec.signal, replyTo, delivery)
          const accepted = results.filter(result => result.accepted).length
          const failed = results.filter(result => !result.accepted)
          const lines = results.map((result) => {
            const title = result.title === undefined ? '' : `「${result.title}」`
            if (result.accepted) {
              return `- 成功 ${result.sessionId}${title} · ${result.delivery === 'queue' ? '已加入排队缓冲' : '已直接插入'}${result.messageId === undefined ? '' : ` · messageId=${result.messageId}`}`
            }
            return `- 失败 ${result.sessionId}${title}：${result.error ?? '未知原因'}`
          })
          const failureText = failed.length === 0
            ? ''
            : ` 失败 ${String(failed.length)} 个：${failed.map(result =>
              `${result.sessionId}${result.title === undefined ? '' : `「${result.title}」`}（${result.error ?? '未知原因'}）`).join('；')}`
          return {
            message: `已发送给 ${String(accepted)} / ${String(results.length)} 个会话。${failureText}${groupNote}\n${lines.join('\n')}`,
            data: json(results),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'session_create',
      '创建一个新会话，默认加入当前会话的群组；可指定预设、工作区/cwd、标题和宿主支持的模型设置。initialMessage 可选：省略时只创建会话，不发送首条消息；提供时作为首条消息送入新会话，delivery 决定它是直接插入还是进入排队缓冲。无群组时创建无群组会话。结果会记录创建者会话。',
      {
        group: { type: 'string', description: '会话群组 id；只能选择当前群组。' },
        preset: { type: 'string', description: 'agent preset id；省略使用宿主默认。' },
        workspace: { type: 'string', description: '已注册工作区 id 或绝对 cwd。' },
        cwd: { type: 'string', description: '绝对工作目录；与 workspace 二选一。' },
        title: { type: 'string', description: '可选会话标题。' },
        provider: { type: 'string', description: '可选的模型 provider；与 model 同时提供。' },
        model: { type: 'string', description: '可选的模型 id；与 provider 同时提供。' },
        reasoningEffort: { type: 'string', description: '可选的推理强度；宿主支持时生效。' },
        initialMessage: { type: 'string', description: '可选：创建后送入新会话的首条消息；省略或留空则只创建会话，不发送消息、不唤醒。' },
        ...DELIVERY_PARAMETER,
      },
      async (args, exec) => {
        try {
          const initialMessage = optionalString(args, 'initialMessage')
          const result = await manager.sessionCreate(sessionOf(exec), {
            ...(args['group'] === undefined ? {} : { group: String(args['group']) }),
            ...(args['preset'] === undefined ? {} : { preset: String(args['preset']) }),
            ...(args['workspace'] === undefined ? {} : { workspace: String(args['workspace']) }),
            ...(args['cwd'] === undefined ? {} : { cwd: String(args['cwd']) }),
            ...(args['title'] === undefined ? {} : { title: String(args['title']) }),
            ...(args['provider'] === undefined ? {} : { provider: String(args['provider']) }),
            ...(args['model'] === undefined ? {} : { model: String(args['model']) }),
            ...(args['reasoningEffort'] === undefined ? {} : { reasoningEffort: String(args['reasoningEffort']) }),
            ...(initialMessage === undefined || initialMessage.trim() === '' ? {} : { initialMessage }),
            ...(args['delivery'] === undefined ? {} : { delivery: deliveryOf(args) }),
          }, exec.signal)
          return {
            message: `已创建会话 ${result.sessionId}`
              + `${result.title === undefined ? '' : `「${result.title}」`}`
              + `${result.agentPreset === undefined ? '' : ` · 预设 ${result.agentPreset}`}`
              + `${result.workspace === undefined ? '' : ` · 工作区 ${result.workspace}`}`
              + `${result.groupId === undefined ? ' · 无群组' : ` · 群组 ${result.groupId}`}`
              + `${result.createdBySessionId === undefined ? '' : ` · 创建者 ${result.createdBySessionId}`}`
              + `${result.initialMessageDelivered === true
                ? args['delivery'] === 'queue' ? ' · 初始消息已加入排队缓冲' : ' · 初始消息已直接插入'
                : ' · 未发送初始消息'}`
              + `${result.warnings === undefined ? '' : ` · 警告：${result.warnings.join('；')}`}`,
            data: json(result),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'turn_subscribe',
      '订阅当前会话群组内来源会话的已完成 turn。每条来源独立 cursor；只投递 turn/end 之前该轮内的 assistant 文本，不投递用户消息或中间工具输出。'
        + ' 一个订阅者可订阅多个来源，多个订阅者可订阅同一来源。',
      {
        sources: {
          type: 'array',
          required: true,
          items: { type: 'string' },
          description: '来源会话 id 列表；必须与当前会话同群组。',
        },
        wake: { type: 'boolean', description: '收到 turn 消息时是否尝试唤醒订阅方；离线时仍会排队。' },
      },
      async (args, exec) => {
        try {
          const sources = asStringArray(args['sources'], 'sources')
          const record = await manager.turnSubscribe(
            sessionOf(exec),
            sources,
            args['wake'] === undefined ? undefined : args['wake'] === true,
          )
          return {
            message: `已订阅 ${String(record.sources.length)} 个来源会话的 turn 消息（订阅 id: ${record.id}）。`,
            data: json(record),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'turn_unsubscribe',
      '取消 turn 消息订阅。可按 subscriptionId 删除整个订阅，或只移除指定 sources；不传任何筛选时删除当前会话的全部 turn 订阅。',
      {
        subscriptionId: { type: 'string', description: '要删除的订阅 id；省略时按 sources 或删除全部。' },
        sources: { type: 'array', items: { type: 'string' }, description: '只移除这些来源会话。' },
      },
      async (args, exec) => {
        try {
          const selector = {
            ...(args['subscriptionId'] === undefined ? {} : { subscriptionId: String(args['subscriptionId']) }),
            ...(args['sources'] === undefined ? {} : { sources: asStringArray(args['sources'], 'sources') }),
          }
          const result = await manager.turnUnsubscribe(sessionOf(exec), selector)
          return {
            message: result.removedSubscriptionIds.length > 0
              ? `已删除 ${String(result.removedSubscriptionIds.length)} 个 turn 订阅。`
              : `已移除 ${String(result.removedSources.length)} 个 turn 来源。`,
            data: json(result),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'turn_list',
      '列出当前会话拥有的 turn 订阅（每个来源的 cursor），以及订阅当前会话 turn 的其他会话。',
      {},
      async (_args, exec) => {
        try {
          const result = await manager.turnList(sessionOf(exec))
          return {
            message: formatTurnList(result),
            data: json(result),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'turn_pause',
      '暂停或恢复当前会话的一个 turn 订阅；暂停不丢 cursor。',
      {
        subscriptionId: { type: 'string', required: true, description: '订阅 id。' },
        enabled: { type: 'boolean', required: true, description: 'true 恢复，false 暂停。' },
      },
      async (args, exec) => {
        try {
          const record = await manager.turnSetEnabled(
            sessionOf(exec),
            String(args['subscriptionId']),
            args['enabled'] === true,
          )
          return {
            message: `turn 订阅 ${record.id} 已${record.enabled ? '恢复' : '暂停'}。`,
            data: json(record),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'context_cleanup',
      '批量清理定时器、定时预设、安静提醒和事件规则。按 kinds/name/tag 过滤，或 testData=true 一键清理测试数据；不会删除历史日志。dryRun=true 只预览将删除的 id 与名称，不做任何修改。',
      {
        kinds: { type: 'array', items: { type: 'string' }, description: 'timer / preset / absence / rule 的子集；省略表示全部。' },
        name: { type: 'string', description: '名称包含匹配（不区分大小写）。' },
        tag: { type: 'string', description: '标签包含匹配（不区分大小写）。' },
        testData: { type: 'boolean', description: '清理测试数据：标签以 test 开头或名称以 test/测试 开头。' },
        dryRun: { type: 'boolean', description: '只预览匹配到的定义（返回 id/名称），不删除任何内容。' },
      },
      async (args, exec) => {
        try {
          const kinds = args['kinds'] === undefined
            ? undefined
            : asStringArray(args['kinds'], 'kinds') as CleanupFilter['kinds']
          const filter: CleanupFilter = {
            ...(kinds === undefined ? {} : { kinds }),
            ...(args['name'] === undefined ? {} : { name: String(args['name']) }),
            ...(args['tag'] === undefined ? {} : { tag: String(args['tag']) }),
            ...(args['testData'] === undefined ? {} : { testData: args['testData'] === true }),
            ...(args['dryRun'] === undefined ? {} : { dryRun: args['dryRun'] === true }),
          }
          const result = await manager.cleanup(sessionOf(exec), filter)
          if (result.dryRun === true) {
            return { message: formatCleanupPreview(result), data: json(result) }
          }
          const total = Object.values(result.removed).reduce((sum, ids) => sum + ids.length, 0)
          return { message: `已清理 ${String(total)} 个定义。`, data: json(result) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'context_events',
      '只读查询最近的事件日志，按会话、事件类型、规则、结果和时间范围过滤。不会修改任何内容；默认最多返回 50 条。',
      {
        sessionId: { type: 'string', description: '只看某个会话；默认查询当前会话群组内所有会话。' },
        kind: { type: 'string', description: '只看某个事件类型。' },
        ruleId: { type: 'string', description: '只看某条规则生成的 agent.script.* 事件。' },
        outcome: {
          type: 'string',
          description: '只看某种结果：published / delivered / consumed / failed / dropped。',
        },
        since: { type: 'string', description: '起始时间（ISO-8601，含）。' },
        until: { type: 'string', description: '结束时间（ISO-8601，含）。' },
        limit: { type: 'integer', description: '最多返回条数；默认 50，最大 200。' },
      },
      async (args, exec) => {
        try {
          const outcome = args['outcome'] === undefined ? undefined : String(args['outcome'])
          if (outcome !== undefined
            && !['published', 'delivered', 'consumed', 'failed', 'dropped'].includes(outcome)) {
            throw new DaybreakSentinelError('QUERY_INVALID', 'outcome 必须是 published/delivered/consumed/failed/dropped')
          }
          const filter: EventQueryFilter = {
            ...(args['sessionId'] === undefined ? {} : { sessionId: String(args['sessionId']) }),
            ...(args['kind'] === undefined ? {} : { kind: String(args['kind']) }),
            ...(args['ruleId'] === undefined ? {} : { ruleId: String(args['ruleId']) }),
            ...(outcome === undefined ? {} : { outcome: outcome as NonNullable<EventQueryFilter['outcome']> }),
            ...(args['since'] === undefined ? {} : { since: String(args['since']) }),
            ...(args['until'] === undefined ? {} : { until: String(args['until']) }),
            ...(args['limit'] === undefined ? {} : { limit: Number(args['limit']) }),
          }
          const result = await manager.events(sessionOf(exec), filter)
          return { message: formatEventQuery(result), data: json(result) }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'context_list',
      '列出当前会话的定义，以及自己替同群组其他会话创建的定时器、安静提醒和事件规则。可按 kind 过滤；返回 id、状态、计划/摘要、下次触发、已触发/剩余次数、tag、owner 和创建者。',
      {
        kind: {
          type: 'string',
          description: '可选：timer / absence / rule；省略列出全部。',
        },
      },
      async (args, exec) => {
        try {
          const kind = args['kind'] === undefined ? undefined : definitionKind(args['kind'])
          const rows = await manager.contextList(sessionOf(exec), kind)
          return {
            message: formatContextDefinitions(rows),
            data: json({ definitions: rows }),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
    tool(
      'context_cancel',
      '按 kind 和 id 取消单个定时器、安静提醒或事件规则。授权者为定义所有者、创建者（且仍同群组）或群组所有者；不按 name/tag 批量删除。',
      {
        kind: { type: 'string', required: true, description: 'timer / absence / rule。' },
        id: { type: 'string', required: true, description: '要取消的定义 id。' },
      },
      async (args, exec) => {
        try {
          const kind = definitionKind(args['kind'])
          const result = await manager.contextCancel(sessionOf(exec), kind, String(args['id']))
          return {
            message: `已取消 ${result.kind} 「${result.id}」（owner ${result.ownerSessionId}）。`,
            data: json(result),
          }
        } catch (error: unknown) {
          refusal(error)
        }
      },
    ),
  ]
}

/**
 * Register DaybreakSentinel tools with the tool service.
 * @param ctx - Host context.
 * @param manager - the manager the tools use.
 */
export function registerDaybreakSentinelTools(ctx: Context, manager: DaybreakSentinelToolManager): void {
  const definitions = buildDaybreakSentinelTools(manager).filter(definition => MODEL_TOOL_NAMES.has(definition.name))
  ctx.inject(['tools'], (scoped) => {
    for (const definition of definitions) {
      scoped.effect(() => scoped.tools.register(definition), `daybreak-sentinel.tool.${definition.name}`)
    }
  })
}

function definitionKind(value: unknown): ContextDefinitionKind {
  if (typeof value !== 'string') throw new DaybreakSentinelError('PARAM_INVALID', 'kind must be timer, absence, or rule')
  const kind = value.trim()
  if (kind === 'timer' || kind === 'absence' || kind === 'rule') return kind
  throw new DaybreakSentinelError('PARAM_INVALID', `kind ${JSON.stringify(value)} must be timer, absence, or rule`)
}

function formatContextDefinitions(rows: readonly ContextDefinitionSummary[]): string {
  if (rows.length === 0) return '当前会话没有可见的定时器、安静提醒或事件规则。'
  const lines = [`共有 ${String(rows.length)} 个定义：`]
  for (const row of rows) {
    const due = row.nextDueAt === undefined ? '' : ` · 下次 ${new Date(row.nextDueAt).toISOString()}`
    const fired = row.firedCount === undefined ? '' : ` · 已触发 ${String(row.firedCount)}`
    const remaining = row.remainingFires === undefined ? '' : ` · 剩余 ${String(row.remainingFires)}`
    const tag = row.tag === undefined ? '' : ` · tag=${row.tag}`
    const creator = row.createdBySessionId === undefined ? '' : ` · 创建者 ${row.createdBySessionId}`
    lines.push(`- ${row.kind} ${row.id}「${row.name}」 ${row.status}${deliverySuffix(row.delivery)} · ${row.summary}${due}${fired}${remaining}${tag} · owner ${row.ownerSessionId}${creator}`)
  }
  return lines.join('\n')
}

function formatTurnList(result: {
  readonly subscriptions: readonly TurnSubscriptionRecord[]
  readonly watchers: readonly TurnWatcherView[]
}): string {
  const lines: string[] = []
  lines.push(`turn 订阅：${String(result.subscriptions.length)} 个；被订阅：${String(result.watchers.length)} 个观察者。`)
  for (const subscription of result.subscriptions) {
    const state = subscription.enabled ? '启用' : '暂停'
    lines.push(`- ${subscription.id}（${state}，${subscription.groupId}）：${subscription.sources.map(source => `${source.sessionId}@${String(source.cursor.turn)}`).join(', ')}`)
  }
  for (const watcher of result.watchers) {
    lines.push(`- 来源 ${watcher.sourceSessionId} 被 ${watcher.subscriberSessionId} 订阅（${watcher.subscriptionId}，${watcher.enabled ? '启用' : '暂停'}）。`)
  }
  return lines.join('\n')
}

function timerDraft(args: Record<string, unknown>): TimerDraft & { readonly schedule?: TimerSchedule } {
  return {
    name: String(args['name']),
    content: String(args['content']),
    ...(args['wake'] === undefined ? {} : { wake: args['wake'] === true }),
    ...deliveryField(args),
    ...(args['tag'] === undefined ? {} : { tag: String(args['tag']) }),
    ...(args['maxFires'] === undefined ? {} : { maxFires: Number(args['maxFires']) }),
    ...(args['autoDelete'] === undefined ? {} : { autoDelete: args['autoDelete'] === true }),
    ...scheduleFields(args),
  }
}

function timerPatch(args: Record<string, unknown>): TimerPatch {
  return {
    ...(args['name'] === undefined ? {} : { name: String(args['name']) }),
    ...(args['content'] === undefined ? {} : { content: String(args['content']) }),
    ...(args['wake'] === undefined ? {} : { wake: args['wake'] === true }),
    ...deliveryField(args),
    ...(args['enabled'] === undefined ? {} : { enabled: args['enabled'] === true }),
    ...(args['at'] === undefined ? {} : { at: String(args['at']) }),
    ...(args['afterSeconds'] === undefined ? {} : { afterSeconds: Number(args['afterSeconds']) }),
    ...(args['rrule'] === undefined ? {} : { rrule: String(args['rrule']) }),
    ...(args['timeZone'] === undefined ? {} : { timeZone: String(args['timeZone']) }),
    ...(args['everySeconds'] === undefined ? {} : { everySeconds: Number(args['everySeconds']) }),
    ...(args['expiresAt'] === undefined ? {} : { expiresAt: String(args['expiresAt']) === '' ? null : String(args['expiresAt']) }),
    ...(args['tag'] === undefined ? {} : { tag: String(args['tag']) === '' ? null : String(args['tag']) }),
    ...(args['maxFires'] === undefined ? {} : { maxFires: Number(args['maxFires']) }),
    ...(args['autoDelete'] === undefined ? {} : { autoDelete: args['autoDelete'] === true }),
  }
}

function scheduleFields(args: Record<string, unknown>): Partial<TimerDraft> {
  return {
    ...(args['at'] === undefined ? {} : { at: String(args['at']) }),
    ...(args['afterSeconds'] === undefined ? {} : { afterSeconds: Number(args['afterSeconds']) }),
    ...(args['rrule'] === undefined ? {} : { rrule: String(args['rrule']) }),
    ...(args['timeZone'] === undefined ? {} : { timeZone: String(args['timeZone']) }),
    ...(args['everySeconds'] === undefined ? {} : { everySeconds: Number(args['everySeconds']) }),
    ...(args['expiresAt'] === undefined ? {} : { expiresAt: String(args['expiresAt']) }),
  }
}

function ruleDraft(args: Record<string, unknown>): EventRuleDraft {
  const where = args['where'] === undefined ? undefined : asConditions(args['where'])
  const script = args['script'] === undefined ? undefined : asScript(args['script'])
  const visibility = args['visibilitySessionIds'] === undefined
    ? undefined
    : { sessionIds: asStringArray(args['visibilitySessionIds'], 'visibilitySessionIds') }
  return {
    name: String(args['name']),
    trigger: asTrigger(args['trigger']),
    ...(where === undefined ? {} : { where }),
    contentTemplate: String(args['contentTemplate']),
    ...(script === undefined ? {} : { script }),
    ...(args['wake'] === undefined ? {} : { wake: args['wake'] === true }),
    ...deliveryField(args),
    ...(visibility === undefined ? {} : { visibility }),
    ...(args['cooldownMs'] === undefined ? {} : { cooldownMs: Number(args['cooldownMs']) }),
    ...(args['maxFires'] === undefined ? {} : { maxFires: Number(args['maxFires']) }),
    ...(args['autoDelete'] === undefined ? {} : { autoDelete: args['autoDelete'] === true }),
    ...(args['autoSubscribe'] === undefined ? {} : { autoSubscribe: args['autoSubscribe'] === true }),
    ...(args['tag'] === undefined ? {} : { tag: String(args['tag']) }),
    ...(args['expiresAt'] === undefined ? {} : { expiresAt: String(args['expiresAt']) }),
    ...(args['webhookSecret'] === undefined ? {} : { webhookSecret: String(args['webhookSecret']) }),
  }
}

function rulePatch(args: Record<string, unknown>): EventRulePatch {
  return {
    ...(args['name'] === undefined ? {} : { name: String(args['name']) }),
    ...(args['trigger'] === undefined ? {} : { trigger: asTrigger(args['trigger']) }),
    ...(args['where'] === undefined ? {} : { where: asConditions(args['where']) }),
    ...(args['contentTemplate'] === undefined ? {} : { contentTemplate: String(args['contentTemplate']) }),
    ...(args['script'] === undefined ? {} : { script: args['script'] === null ? null : asScript(args['script']) }),
    ...(args['wake'] === undefined ? {} : { wake: args['wake'] === true }),
    ...deliveryField(args),
    ...(args['visibilitySessionIds'] === undefined
      ? {}
      : { visibility: { sessionIds: asStringArray(args['visibilitySessionIds'], 'visibilitySessionIds') } }),
    ...(args['cooldownMs'] === undefined ? {} : { cooldownMs: Number(args['cooldownMs']) }),
    ...(args['maxFires'] === undefined ? {} : { maxFires: Number(args['maxFires']) }),
    ...(args['autoDelete'] === undefined ? {} : { autoDelete: args['autoDelete'] === true }),
    ...(args['autoSubscribe'] === undefined ? {} : { autoSubscribe: args['autoSubscribe'] === true }),
    ...(args['tag'] === undefined ? {} : { tag: String(args['tag']) === '' ? null : String(args['tag']) }),
    ...(args['expiresAt'] === undefined
      ? {}
      : { expiresAt: String(args['expiresAt']) === '' ? null : String(args['expiresAt']) }),
    ...(args['webhookSecret'] === undefined ? {} : { webhookSecret: String(args['webhookSecret']) }),
  }
}

function asTrigger(value: unknown): RuleTrigger {
  const record = asRecord(value, 'trigger')
  const kind = record['kind']
  if (typeof kind !== 'string') throw new DaybreakSentinelError('RULE_INVALID', 'trigger.kind 必须是字符串')
  return { ...record, kind } as RuleTrigger
}

function asConditions(value: unknown): readonly RuleCondition[] {
  if (!Array.isArray(value)) throw new DaybreakSentinelError('RULE_INVALID', 'where 必须是条件数组')
  return value.map((entry, index) => {
    const record = asRecord(entry, `where[${String(index)}]`)
    return { ...record, field: String(record['field']), op: String(record['op']) } as RuleCondition
  })
}

function asScript(value: unknown): RuleScript {
  const record = asRecord(value, 'script')
  if (typeof record['source'] !== 'string') throw new DaybreakSentinelError('RULE_INVALID', 'script.source 必须是字符串')
  return {
    source: record['source'],
    ...(record['timeoutMs'] === undefined ? {} : { timeoutMs: Number(record['timeoutMs']) }),
    ...(record['memoryMb'] === undefined ? {} : { memoryMb: Number(record['memoryMb']) }),
  }
}

function remainingFires(maxFires: number | undefined, firedCount: number): number | null {
  if (maxFires === undefined || maxFires <= 0) return null
  return Math.max(0, maxFires - firedCount)
}

function truncateText(text: string, max = 120): string {
  const single = text.replaceAll('\n', ' ').trim()
  return single.length <= max ? single : `${single.slice(0, max)}…`
}

function scheduleLabel(schedule: TimerSchedule): string {
  switch (schedule.kind) {
    case 'once': return `一次性 ${new Date(schedule.at).toISOString()}`
    case 'after': return `延时 ${String(Math.round(schedule.afterMs / 1000))} 秒`
    case 'seconds': return `每 ${String(schedule.everySeconds)} 秒`
    case 'rrule': return `RRULE ${schedule.rrule.replaceAll('\n', ' ')}`
  }
}

function tagSuffix(tag: string | undefined): string {
  return tag === undefined ? '' : ` · tag=${tag}`
}

/** Model-facing name of one delivery path; omitted means direct insertion. */
function deliveryLabel(delivery: DeliveryMode | undefined): string {
  return delivery === 'queue' ? '排队缓冲' : '直接插入'
}

function deliverySuffix(delivery: DeliveryMode | undefined): string {
  return ` · 投递 ${deliveryLabel(delivery)}`
}

function creatorSuffix(createdBySessionId: string | undefined): string {
  return createdBySessionId === undefined ? '' : ` · 创建者 ${createdBySessionId}`
}

function fireProgress(maxFires: number | undefined, firedCount: number): string {
  if (maxFires === undefined || maxFires <= 0) return `已触发 ${String(firedCount)} 次（不限）`
  return `已触发 ${String(firedCount)}/${String(maxFires)} 次（剩余 ${String(Math.max(0, maxFires - firedCount))}）`
}

function timerListLine(timer: TimerInstance): string {
  const state = timer.enabled ? '启用' : '暂停'
  const pending = timer.pendingRetire === undefined ? '' : ' · 待回收（等最终事件消费）'
  return `- ${timer.id}「${timer.name}」 ${state}${deliverySuffix(timer.delivery)} · 下次 ${formatInstant(timer.nextDueAt)} · `
    + `${fireProgress(timer.maxFires, timer.firedCount)}${tagSuffix(timer.tag)}${creatorSuffix(timer.createdBySessionId)}${pending}`
}

function presetListLine(preset: TimerPreset): string {
  return `- ${preset.id}「${preset.name}」 模板 · 可用 · ${scheduleLabel(preset.schedule)}${tagSuffix(preset.tag)}${creatorSuffix(preset.createdBySessionId)}`
}

function absenceListLine(absence: AbsenceTimer): string {
  const state = !absence.enabled ? '暂停' : absence.fired ? '已触发，待重新武装' : '启用'
  const firedCount = absence.firedCount ?? 0
  return `- ${absence.id}「${absence.name ?? '(未命名)'}」 ${state}${deliverySuffix(absence.delivery)} · 安静 ${String(Math.round(absence.quietMs / 1000))} 秒 · `
    + `${fireProgress(absence.maxFires, firedCount)}${tagSuffix(absence.tag)}${creatorSuffix(absence.createdBySessionId)}`
}

function ruleListLine(rule: EventRule): string {
  const state = !rule.enabled ? '暂停' : rule.pendingRetire === undefined ? '启用' : '待回收（等最终事件消费）'
  const next = rule.trigger.kind === 'time' ? formatInstant(rule.nextDueAt ?? null) : '非时间触发'
  return `- ${rule.id}「${rule.name}」 ${state}${deliverySuffix(rule.delivery)} · 下次 ${next} · `
    + `${fireProgress(rule.maxFires, rule.fireCount)}${tagSuffix(rule.tag)}${creatorSuffix(rule.createdBySessionId)}`
}

/** One limited slice of a list and its full count. */
interface Page<T> {
  readonly items: readonly T[]
  readonly total: number
  readonly offset: number
  readonly truncated: boolean
}

/** Slice one list with the caller's limit/offset, bounded for model output. */
function pageOf<T>(items: readonly T[], limit: unknown, offset: unknown): Page<T> {
  const size = Math.max(1, Math.min(100, Math.trunc(typeof limit === 'number' ? limit : 20)))
  const start = Math.max(0, Math.trunc(typeof offset === 'number' ? offset : 0))
  return {
    items: items.slice(start, start + size),
    total: items.length,
    offset: start,
    truncated: start + size < items.length,
  }
}

function pageNote(total: number, shown: number, offset: number): string {
  return total > shown ? `（显示第 ${String(offset + 1)}-${String(offset + shown)} 个 / 共 ${String(total)} 个；可用 offset 翻页）` : ''
}

function formatTimerList(
  snapshot: TimerSnapshot,
  timers: Page<TimerInstance>,
  presets: Page<TimerPreset>,
  absences: Page<AbsenceTimer>,
): string {
  const lines = [
    `当前会话有 ${String(snapshot.timers.length)} 个定时器、${String(snapshot.presets.length)} 个定时预设、`
      + `${String(snapshot.absences.length)} 个安静提醒。`,
  ]
  if (timers.total > 0) {
    lines.push(`定时器${pageNote(timers.total, timers.items.length, timers.offset)}：`, ...timers.items.map(timerListLine))
  }
  if (presets.total > 0) {
    lines.push(`定时预设${pageNote(presets.total, presets.items.length, presets.offset)}：`, ...presets.items.map(presetListLine))
  }
  if (absences.total > 0) {
    lines.push(`安静提醒${pageNote(absences.total, absences.items.length, absences.offset)}：`, ...absences.items.map(absenceListLine))
  }
  return lines.join('\n')
}

function formatPresetList(page: Page<TimerPreset>): string {
  return [`共有 ${String(page.total)} 个定时预设${pageNote(page.total, page.items.length, page.offset)}：`,
    ...page.items.map(presetListLine)].join('\n')
}

function formatAbsenceList(page: Page<AbsenceTimer>): string {
  return [`共有 ${String(page.total)} 个安静提醒${pageNote(page.total, page.items.length, page.offset)}：`,
    ...page.items.map(absenceListLine)].join('\n')
}

function formatRuleList(page: Page<EventRule>): string {
  return [`共有 ${String(page.total)} 条事件规则${pageNote(page.total, page.items.length, page.offset)}：`,
    ...page.items.map(ruleListLine)].join('\n')
}

function formatSessionList(page: Page<SessionInfo>): string {
  const lines = [`共有 ${String(page.total)} 个群组成员${pageNote(page.total, page.items.length, page.offset)}：`]
  for (const session of page.items) {
    lines.push(`- ${session.sessionId}「${session.title ?? '(无标题)'}」 · ${session.running ? '运行中' : '空闲'}`
      + `${session.blank ? ' · 空白会话' : ''}${session.groupName === undefined ? '' : ` · 群组 ${session.groupName}`}`
      + `${session.createdBySessionId === undefined ? '' : ` · 创建者 ${session.createdBySessionId}`}`)
  }
  return lines.join('\n')
}

function formatSessionRead(result: {
  readonly sessionId: string
  readonly title?: string
  readonly messages: readonly SessionMessage[]
  readonly hasMore: boolean
}): string {
  const header = `会话「${result.title ?? '(无标题)'}」(${result.sessionId})：${String(result.messages.length)} 条消息`
    + `${result.hasMore ? '（还有更早消息）' : ''}。`
  if (result.messages.length === 0) return `${header}\n没有可显示的文本消息。`
  const roleLabel = (role: SessionMessage['role']): string =>
    role === 'user' ? '用户' : role === 'assistant' ? '助手' : role === 'tool' ? '工具' : '其他'
  const sourceLabel = (message: SessionMessage): string => {
    if (message.source === 'cross-session') return '跨会话消息'
    if (message.source === 'context') return '上下文注入'
    if (message.source === 'human') return '人类输入'
    return roleLabel(message.role)
  }
  const position = (index: number): string =>
    index === 0 ? '首条' : index === result.messages.length - 1 ? '末条' : `第${String(index + 1)}条`
  const envelopeLabel = (message: SessionMessage): string => {
    const envelope = message.envelope
    if (envelope === undefined) return ''
    const sender = envelope.senderTitle === undefined
      ? envelope.senderSessionId
      : `「${envelope.senderTitle}」(${envelope.senderSessionId})`
    return ` · 来自 ${sender} · messageId=${envelope.messageId} · 会话 ${envelope.conversationId}`
      + `${envelope.replyTo === undefined ? '' : ` · 回复 ${envelope.replyTo}`}`
  }
  const lines = result.messages.map((message, index) =>
    `- ${position(index)}（${roleLabel(message.role)} · ${sourceLabel(message)} · ${new Date(message.time).toISOString()} · seq ${String(message.seq)}）`
    + `${envelopeLabel(message)}：${truncateText(message.text)}`)
  return [header, ...lines].join('\n')
}

function formatCleanupPreview(result: CleanupResult): string {
  const preview = result.preview ?? { timer: [], preset: [], absence: [], rule: [] }
  const order: readonly { kind: CleanupKind; label: string }[] = [
    { kind: 'timer', label: '定时器' }, { kind: 'preset', label: '定时预设' },
    { kind: 'absence', label: '安静提醒' }, { kind: 'rule', label: '事件规则' },
  ]
  const total = order.reduce((sum, entry) => sum + preview[entry.kind].length, 0)
  if (total === 0) return '预演：没有匹配的定义，未做任何修改。'
  const lines = [`预演：将清理 ${String(total)} 个定义（未做任何修改）：`]
  for (const entry of order) {
    for (const item of preview[entry.kind]) {
      const owner = item.ownerSessionId === undefined
        ? ''
        : ` · 属于 ${item.ownerSessionId}${item.ownerTitle === undefined ? '' : `「${item.ownerTitle}」`}`
      lines.push(`- ${entry.label} ${item.id}「${item.name}」${tagSuffix(item.tag)}${owner}`)
    }
  }
  return lines.join('\n')
}

function formatEventQuery(result: EventQueryResult): string {
  if (result.rows.length === 0) return `日志查询：没有匹配记录（已扫描 ${String(result.scanned)} 条）。`
  const lines = [
    `日志查询：返回 ${String(result.rows.length)} 条（已扫描 ${String(result.scanned)} 条`
      + `${result.truncated ? '，已截断，可提高 limit 或加过滤条件' : ''}）。`,
  ]
  for (const row of result.rows) {
    const detail = row.detail === undefined ? '' : `：${truncateText(row.detail)}`
    lines.push(`- ${new Date(row.at).toISOString()} [${row.outcome}] ${row.kind} @${row.sessionId}${detail}`)
  }
  return lines.join('\n')
}

function timerListRow(timer: TimerInstance): Record<string, unknown> {
  return {
    ...timer,
    type: timer.schedule.kind,
    nextDue: timer.nextDueAt,
    remainingFires: remainingFires(timer.maxFires, timer.firedCount),
    autoDelete: timer.autoDelete === true,
  }
}

function presetListRow(preset: TimerPreset): Record<string, unknown> {
  return {
    ...preset,
    type: preset.schedule.kind,
    enabled: true,
    remainingFires: null,
  }
}

function absenceListRow(absence: AbsenceTimer): Record<string, unknown> {
  return {
    ...absence,
    type: 'absence',
    firedCount: absence.firedCount ?? 0,
    remainingFires: remainingFires(absence.maxFires, absence.firedCount ?? 0),
    autoDelete: absence.autoDelete === true,
  }
}

function ruleListRow(rule: EventRule): Record<string, unknown> {
  return {
    ...rule,
    type: rule.trigger.kind,
    nextDue: rule.nextDueAt ?? null,
    firedCount: rule.fireCount,
    remainingFires: remainingFires(rule.maxFires, rule.fireCount),
    autoDelete: rule.autoDelete === true,
    autoSubscribe: rule.autoSubscribe !== false,
  }
}

function ruleGeneratedKind(ruleId: string): string {
  return `agent.script.${ruleId.replaceAll('-', '').toLowerCase()}`
}

function formatInstant(at: number | null): string {
  return at === null ? '无（计划已结束）' : new Date(at).toISOString()
}

/** Re-exported for callers that render a tool failure. */
export { describeError as describeToolError }

/** Re-exported parameter-value payload type used by the client. */
export type { EventParameterValues }