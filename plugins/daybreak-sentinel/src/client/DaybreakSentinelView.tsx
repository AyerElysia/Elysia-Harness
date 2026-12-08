/**
 * Presentational views of the daybreak sentinel: one view per native Conversation
 * tab (事件 / 定时 / 日志). Each view is a pure render of loaded Host data plus
 * the gestures the container wires, so a spec can drive every state by props.
 *
 * @module @elysium/daybreak-sentinel/client/DaybreakSentinelView
 */

import { useEffect, useId, useState, type ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  AbsenceDraft, AbsenceTimer, ContextEntry, ContextSnapshot, DeliveryMode, EventLogEntry, EventOutcome,
  EventParameterSchema,
  EventParameterValues, EventRule, EventRuleDraft, EventSubscriptionDraft, EventSubscriptionPatch,
  EventSubscriptionRecord, GateSettings, InternalEventName, RuleSubscriptionDraft,
  RuleSubscriptionPatch, RuleSubscriptionRecord, RuleTrigger, TimerDraft, TimerInstance,
  TimerPreset, TimerSchedule, TimerSnapshot, CleanupKind, TurnListSnapshot,
} from '../types.ts'
import type { TurnSubscriptionDraft, TurnSubscriptionPatch, TurnSubscriptionRecord } from '../turn-subscriptions.ts'
import { RULE_KIND_PREFIX, TURN_MESSAGE_KIND } from '../constants.ts'
import { OUTCOME_LABEL_KEYS, type DaybreakSentinelLocaleKey } from './locales.ts'
import css from './DaybreakSentinelPage.module.css'

/** The views' translate seat, narrowed to their own dictionary. */
export type DaybreakSentinelTranslate = Translate<DaybreakSentinelLocaleKey>

/** The panel's translate seat, narrowed to its own dictionary. */
type T = DaybreakSentinelTranslate

/** One native top-level context tab. */
export type PanelTab = 'events' | 'timers' | 'log'

/** Normalize a presentation callback that may be synchronous or asynchronous. */
async function actionOk(result: Promise<boolean> | boolean | void): Promise<boolean> {
  return result === undefined ? true : await result
}

function ttlText(t: T, ttlMs: number): string {
  if (ttlMs >= 60_000 && ttlMs % 60_000 === 0) return t('ttlMinutes', { count: String(ttlMs / 60_000) })
  return t('ttlSeconds', { count: String(Math.round(ttlMs / 1000)) })
}

/**
 * Render an epoch timestamp as a fixed UTC clock time, so the log reads the
 * same in every time zone the Host and browser could disagree on.
 * @param at - epoch milliseconds.
 * @returns `HH:MM:SS`.
 */
export function formatClock(at: number): string {
  return new Date(at).toISOString().slice(11, 19)
}

/**
 * Localized event-log outcome.
 * @param t - view copy.
 * @param outcome - the outcome from the Host.
 * @returns the localized outcome, or the raw value when unknown.
 */
export function outcomeText(t: T, outcome: EventOutcome): string {
  const key = OUTCOME_LABEL_KEYS[outcome]
  return key === undefined ? outcome : t(key)
}

/** Render the views' loading state. */
export function DaybreakSentinelLoading({ t }: { readonly t: T }): ReactNode {
  return <p className={css.hint}>{t('loading')}</p>
}

/** Render the views' load-failure state with its retry action. */
export function DaybreakSentinelFailure({
  t, onRetry,
}: {
  readonly t: T
  readonly onRetry: () => void
}): ReactNode {
  return (
    <p className={css.failure} role="alert">
      {t('error')}
      <button type="button" className={css.secondary} onClick={onRetry}>
        {t('retry')}
      </button>
    </p>
  )
}

/** Props shared by every loaded view. */
interface ViewShellProps {
  /** Localized copy. */
  readonly t: T
  /** A write is in flight. */
  readonly pending: boolean
  /** Latest failure text. */
  readonly failure?: string | undefined
}

function ViewShell({ t, pending, failure, children }: ViewShellProps & { readonly children: ReactNode }): ReactNode {
  return (
    <div className={css.shell} aria-busy={pending}>
      {failure === undefined ? null : <p className={css.failure} role="alert">{failure}</p>}
      {pending ? <p className={css.notice}>{t('pending')}</p> : null}
      {children}
    </div>
  )
}

/** Props of the 事件 view. */
export interface EventsViewProps extends ViewShellProps {
  readonly snapshot: ContextSnapshot
  readonly sessionId: string
  readonly draft: Readonly<Record<string, boolean>>
  readonly pendingKind?: string | undefined
  readonly onToggle: (entry: ContextEntry, enabled: boolean) => Promise<boolean> | boolean | void
  readonly onParams: (kind: string, params: EventParameterValues) => Promise<boolean> | boolean | void
  readonly onDelivery: (kind: string, delivery: DeliveryMode) => Promise<boolean> | boolean | void
  readonly onSubscribeFuture: (kind: string, params: EventParameterValues) => Promise<boolean> | boolean | void
  readonly settings?: GateSettings | undefined
  readonly onUpdateSettings: (hosts: readonly string[]) => Promise<boolean> | boolean | void
  readonly onRuleCreate: (draft: EventRuleDraft) => Promise<EventRule | undefined> | EventRule | undefined | void
  readonly onRuleUpdate: (id: string, draft: EventRuleDraft, previous: EventRule) => Promise<boolean> | boolean | void
  readonly onRuleTest: (id: string) => void
  readonly onRulePause: (id: string, paused: boolean) => Promise<boolean> | boolean | void
  readonly onRuleCancel: (id: string) => Promise<boolean> | boolean | void
  readonly onRuleSubscriptionCreate: (ruleId: string, draft: RuleSubscriptionDraft) => Promise<RuleSubscriptionRecord | undefined> | RuleSubscriptionRecord | undefined | void
  readonly onRuleSubscriptionUpdate: (id: string, patch: RuleSubscriptionPatch) => Promise<RuleSubscriptionRecord | undefined> | RuleSubscriptionRecord | undefined | void
  readonly onRuleSubscriptionDelete: (id: string) => Promise<boolean> | boolean | void
  readonly onRuleSubscriptionPause: (id: string, enabled: boolean) => Promise<boolean> | boolean | void
  readonly onContextSubscriptionCreate: (draft: EventSubscriptionDraft) => Promise<EventSubscriptionRecord | undefined> | EventSubscriptionRecord | undefined | void
  readonly onContextSubscriptionUpdate: (id: string, patch: EventSubscriptionPatch) => Promise<EventSubscriptionRecord | undefined> | EventSubscriptionRecord | undefined | void
  readonly onContextSubscriptionDelete: (id: string) => Promise<boolean> | boolean | void
  readonly onContextSubscriptionPause: (id: string, enabled: boolean) => Promise<boolean> | boolean | void
  readonly ruleResult?: { readonly id: string; readonly detail: string } | undefined
  readonly turnList?: TurnListSnapshot | undefined
  readonly onTurnCreate?: ((draft: TurnSubscriptionDraft) => Promise<TurnSubscriptionRecord | undefined> | TurnSubscriptionRecord | undefined | void) | undefined
  readonly onTurnUpdate?: ((id: string, patch: TurnSubscriptionPatch) => Promise<TurnSubscriptionRecord | undefined> | TurnSubscriptionRecord | undefined | void) | undefined
  readonly onTurnUnsubscribe?: ((subscriptionId: string, sources?: readonly string[]) => Promise<boolean> | boolean | void) | undefined
  readonly onTurnPause?: ((subscriptionId: string, enabled: boolean) => Promise<boolean> | boolean | void) | undefined
}

/** One log row: when the event ended up this way, its kind, and the detail. */
function EventRow({
  t, entry, label,
}: {
  readonly t: T
  readonly entry: EventLogEntry
  readonly label: string
}): ReactNode {
  return (
    <li className={css.eventRow} data-outcome={entry.outcome}>
      <time className={css.eventTime} dateTime={new Date(entry.at).toISOString()}>
        {formatClock(entry.at)}
      </time>
      <span className={entry.outcome === 'failed' ? css.badgeError : css.badgeMuted}>
        {outcomeText(t, entry.outcome)}
      </span>
      <span className={css.eventKind}>{label}</span>
      {entry.source === undefined ? null : <code className={css.eventSource}>{entry.source}</code>}
      {entry.detail === undefined ? null : <span className={css.eventDetail}>{entry.detail}</span>}
    </li>
  )
}

/** Props of the 日志 view. */
export interface LogViewProps {
  readonly t: T
  readonly pending: boolean
  readonly failure?: string | undefined
  readonly snapshot: ContextSnapshot
}

/** Render the 日志 view. */
export function LogView({ t, pending, failure, snapshot }: LogViewProps): ReactNode {
  const names = new Map(snapshot.contexts.map(entry => [entry.kind, entry.nameZh]))
  return (
    <ViewShell t={t} pending={pending} failure={failure}>
      <div className={css.page} data-daybreak-sentinel-panel data-conversation-composer-overlay="">
        <p className={css.hint}>{t('logHint')}</p>
        {snapshot.events.length === 0 ? <p className={css.hint}>{t('emptyEvents')}</p> : null}
        <ul className={css.eventList}>
          {snapshot.events.map(entry => (
            <EventRow key={entry.id} t={t} entry={entry} label={names.get(entry.kind) ?? entry.kind} />
          ))}
        </ul>
      </div>
    </ViewShell>
  )
}

function initialParamText(parameter: EventParameterSchema, values: EventParameterValues): string {
  const value = values[parameter.key]
  if (Array.isArray(value)) return value.filter(entry => entry !== '*' && entry !== '+').join(', ')
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function paramTokens(parameter: EventParameterSchema, values: EventParameterValues): { all: boolean; future: boolean } {
  const value = values[parameter.key]
  return {
    all: parameter.allowAll === true && Array.isArray(value) && value.includes('*'),
    future: parameter.allowFuture === true && Array.isArray(value) && value.includes('+'),
  }
}

/** Editable subscription parameters of one kind. */
function ParameterEditor({
  t, entry, initial, disabled, onSave, onChange, showSave = true,
}: {
  readonly t: T
  readonly entry: ContextEntry
  readonly initial: EventParameterValues
  readonly disabled: boolean
  readonly onSave?: (params: EventParameterValues) => void
  readonly onChange?: (params: EventParameterValues) => void
  readonly showSave?: boolean
}): ReactNode {
  const parameters = entry.parameters ?? []
  const [text, setText] = useState<Record<string, string>>(() => {
    const draft: Record<string, string> = {}
    for (const parameter of parameters) draft[parameter.key] = initialParamText(parameter, initial)
    return draft
  })
  const [checks, setChecks] = useState<Record<string, { all: boolean; future: boolean }>>(() => {
    const draft: Record<string, { all: boolean; future: boolean }> = {}
    for (const parameter of parameters) draft[parameter.key] = paramTokens(parameter, initial)
    return draft
  })
  if (parameters.length === 0) return null
  const collect = (): EventParameterValues => {
    const values: Record<string, unknown> = {}
    for (const parameter of parameters) {
      const raw = text[parameter.key] ?? ''
      if (parameter.type === 'boolean') {
        if (raw !== '') values[parameter.key] = raw === 'true'
        continue
      }
      if (parameter.type === 'number') {
        if (raw.trim() !== '') values[parameter.key] = Number(raw)
        continue
      }
      if (parameter.type === 'enum') {
        if (raw !== '') values[parameter.key] = parameter.multiple === true ? raw.split(',').map(part => part.trim()).filter(Boolean) : raw
        continue
      }
      if (parameter.type === 'session' || parameter.type === 'source') {
        const list = raw.split(',').map(part => part.trim()).filter(Boolean)
        const state = checks[parameter.key]
        if (state?.all === true) list.push('*')
        if (state?.future === true) list.push('+')
        if (list.length > 0) values[parameter.key] = parameter.multiple === true ? list : list[0]
        continue
      }
      if (raw !== '') values[parameter.key] = raw
    }
    return values
  }
  useEffect(() => {
    onChange?.(collect())
    // The editor owns the raw strings; the parent only needs normalized values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, checks])
  return (
    <fieldset className={css.params} disabled={disabled}>
      <legend className={css.fieldLabel}>{t('paramsTitle')}</legend>
      <p className={css.hint}>{t('paramsHint')}</p>
      {parameters.map((parameter) => {
        const state = checks[parameter.key] ?? { all: false, future: false }
        return (
          <div key={parameter.key} className={css.field}>
            <label className={css.fieldLabel} htmlFor={`${entry.kind}-${parameter.key}`}>{parameter.labelZh}</label>
            {parameter.type === 'enum' && parameter.multiple !== true && parameter.options !== undefined && parameter.options.length > 0 ? (
              <select
                id={`${entry.kind}-${parameter.key}`}
                className={css.select}
                value={text[parameter.key] ?? ''}
                onChange={(event) => { setText(current => ({ ...current, [parameter.key]: event.currentTarget.value })) }}
              >
                <option value="">{t('paramNone')}</option>
                {parameter.options.map(option => (
                  <option key={option.value} value={option.value}>{option.labelZh}</option>
                ))}
              </select>
            ) : parameter.type === 'boolean' ? (
              <select
                id={`${entry.kind}-${parameter.key}`}
                className={css.select}
                value={text[parameter.key] ?? ''}
                onChange={(event) => { setText(current => ({ ...current, [parameter.key]: event.currentTarget.value })) }}
              >
                <option value="">{t('paramNone')}</option>
                <option value="true">true</option>
                <option value="false">false</option>
              </select>
            ) : (
              <input
                id={`${entry.kind}-${parameter.key}`}
                className={css.input}
                type={parameter.type === 'number' ? 'number' : 'text'}
                value={text[parameter.key] ?? ''}
                placeholder={parameter.multiple === true ? t('paramMultipleHint') : undefined}
                onChange={(event) => { setText(current => ({ ...current, [parameter.key]: event.currentTarget.value })) }}
              />
            )}
            {parameter.type === 'session' || parameter.type === 'source' ? (
              <span className={css.inline}>
                {parameter.allowAll === true ? (
                  <label className={css.inlineLabel}>
                    <input
                      type="checkbox"
                      checked={state.all}
                      onChange={(event) => {
                        const all = event.currentTarget.checked
                        setChecks(current => ({ ...current, [parameter.key]: { ...state, all } }))
                      }}
                    />
                    {t('paramAllCurrent')}
                  </label>
                ) : null}
                {parameter.allowFuture === true ? (
                  <label className={css.inlineLabel}>
                    <input
                      type="checkbox"
                      checked={state.future}
                      onChange={(event) => {
                        const future = event.currentTarget.checked
                        setChecks(current => ({ ...current, [parameter.key]: { ...state, future } }))
                      }}
                    />
                    {t('paramFuture')}
                  </label>
                ) : null}
              </span>
            ) : null}
          </div>
        )
      })}
      {showSave ? (
        <button type="button" className={css.secondary} onClick={() => { onSave?.(collect()) }}>{t('paramsSave')}</button>
      ) : null}
    </fieldset>
  )
}

/** Render one schedule as compact text. */
export function scheduleText(t: T, schedule: TimerSchedule): string {
  switch (schedule.kind) {
    case 'once':
      return `${t('kindTimeAbsolute')} ${new Date(schedule.at).toISOString()}`
    case 'after':
      return `${t('kindTimeAfter')} ${String(Math.round(schedule.afterMs / 1000))}s`
    case 'seconds':
      return t('kindTimeSeconds', { count: String(schedule.everySeconds) })
    case 'rrule':
      return `${t('kindTimeRrule')} ${schedule.rrule.split('\n').at(-1) ?? schedule.rrule}`
  }
}

/** Render one rule trigger as compact text. */
export function triggerText(t: T, trigger: RuleTrigger): string {
  switch (trigger.kind) {
    case 'internal': return `${t('triggerInternal')} · ${t(INTERNAL_EVENT_LABEL_KEYS[trigger.event])}`
    case 'time': return `${t('triggerTime')} · ${scheduleText(t, trigger.schedule)}`
    case 'absence': return `${t('triggerAbsence')} · ${trigger.kinds.join(' / ')}`
    case 'webhook': return t('triggerWebhook')
    case 'http-poll': return `${t('triggerHttpPoll')} · ${trigger.url}`
    case 'composite': return `${t('triggerComposite')} · ${trigger.op}`
  }
}

/** The browser's current IANA timezone, with UTC as the last-resort fallback. */
function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** A native-like label such as `UTC+08:00 · Asia/Shanghai（系统）`. */
function systemTimeZoneLabel(t: T): string {
  const zone = systemTimeZone()
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'longOffset',
    }).formatToParts(new Date())
    const offset = parts.find(part => part.type === 'timeZoneName')?.value ?? 'UTC'
    return `${offset} · ${zone}（${t('systemTimeZone')}）`
  } catch {
    return `${zone}（${t('systemTimeZone')}）`
  }
}

/** `YYYY-MM-DDTHH:mm` in the browser's local zone. */
function defaultAtValue(): string {
  return toLocalInput(Date.now() + 3_600_000)
}

/** Schedule fields shared by timers, presets, and time rules. */
function ScheduleFields({
  t, kind, onKind, schedule, onSchedule,
}: {
  readonly t: T
  readonly kind: 'at' | 'after' | 'every' | 'rrule'
  readonly onKind: (kind: 'at' | 'after' | 'every' | 'rrule') => void
  readonly schedule: { at: string; after: string; every: string; rrule: string; timeZone: string }
  readonly onSchedule: (next: { at: string; after: string; every: string; rrule: string; timeZone: string }) => void
}): ReactNode {
  const base = useId()
  const dateValue = schedule.at.slice(0, 10)
  const timeValue = schedule.at.slice(11, 16)
  const setDateTime = (date: string, time: string): void => {
    onSchedule({ ...schedule, at: date === '' || time === '' ? '' : `${date}T${time}` })
  }
  return (
    <>
      <div className={css.field}>
        <label className={css.fieldLabel} htmlFor={`${base}-kind`}>{t('scheduleKind')}</label>
        <select
          id={`${base}-kind`}
          className={css.select}
          value={kind}
          onChange={(event) => { onKind(event.currentTarget.value as 'at' | 'after' | 'every' | 'rrule') }}
        >
          <option value="after">{t('scheduleAfter')}</option>
          <option value="at">{t('scheduleAt')}</option>
          <option value="every">{t('scheduleEvery')}</option>
          <option value="rrule">{t('scheduleRrule')}</option>
        </select>
      </div>
      {kind === 'at' ? (
        <>
          <div className={css.fieldGrid}>
            <div className={css.fieldHalf}>
              <label className={css.fieldLabel} htmlFor={`${base}-date`}>{t('scheduleDate')}</label>
              <input
                id={`${base}-date`}
                className={css.input}
                type="date"
                value={dateValue}
                onChange={(event) => { setDateTime(event.currentTarget.value, timeValue) }}
              />
            </div>
            <div className={css.fieldHalf}>
              <label className={css.fieldLabel} htmlFor={`${base}-time`}>{t('scheduleTime')}</label>
              <input
                id={`${base}-time`}
                className={css.input}
                type="time"
                step={1}
                value={timeValue}
                onChange={(event) => { setDateTime(dateValue, event.currentTarget.value) }}
              />
            </div>
          </div>
          <div className={css.field}>
            <label className={css.fieldLabel} htmlFor={`${base}-zone`}>{t('timeZone')}</label>
            <select
              id={`${base}-zone`}
              className={css.select}
              value={systemTimeZone()}
              disabled
            >
              <option value={systemTimeZone()}>{systemTimeZoneLabel(t)}</option>
            </select>
          </div>
        </>
      ) : null}
      {kind === 'after' ? (
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={`${base}-after`}>{t('scheduleAfter')}</label>
          <input
            id={`${base}-after`}
            className={css.input}
            type="number"
            min={1}
            value={schedule.after}
            onChange={(event) => { onSchedule({ ...schedule, after: event.currentTarget.value }) }}
          />
        </div>
      ) : null}
      {kind === 'every' ? (
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={`${base}-every`}>{t('scheduleEvery')}</label>
          <input
            id={`${base}-every`}
            className={css.input}
            type="number"
            min={1}
            value={schedule.every}
            onChange={(event) => { onSchedule({ ...schedule, every: event.currentTarget.value }) }}
          />
        </div>
      ) : null}
      {kind === 'rrule' ? (
        <>
          <div className={css.field}>
            <label className={css.fieldLabel} htmlFor={`${base}-rrule`}>{t('scheduleRrule')}</label>
            <textarea
              id={`${base}-rrule`}
              className={css.textarea}
              value={schedule.rrule}
              onChange={(event) => { onSchedule({ ...schedule, rrule: event.currentTarget.value }) }}
            />
          </div>
          <div className={css.field}>
            <label className={css.fieldLabel} htmlFor={`${base}-rrule-zone`}>{t('timeZone')}</label>
            <input
              id={`${base}-rrule-zone`}
              className={css.input}
              value={schedule.timeZone}
              onChange={(event) => { onSchedule({ ...schedule, timeZone: event.currentTarget.value }) }}
            />
          </div>
        </>
      ) : null}
    </>
  )
}

function scheduleFromForm(
  kind: 'at' | 'after' | 'every' | 'rrule',
  fields: { at: string; after: string; every: string; rrule: string; timeZone: string },
): TimerDraft {
  switch (kind) {
    case 'at':
      return { name: '', content: '', at: (fields.at === '' ? new Date() : new Date(fields.at)).toISOString() }
    case 'after':
      return { name: '', content: '', afterSeconds: Number(fields.after) }
    case 'every':
      return { name: '', content: '', everySeconds: Number(fields.every) }
    case 'rrule':
      return { name: '', content: '', rrule: fields.rrule, timeZone: fields.timeZone || 'UTC' }
  }
}

/** Convert an instant to a `datetime-local` value in the browser's zone. */
function toLocalInput(at: number): string {
  return new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

interface TimerFormInitial {
  readonly name: string
  readonly content: string
  readonly wake: boolean
  readonly schedule: TimerSchedule
  readonly tag?: string
  readonly maxFires?: number
  readonly autoDelete?: boolean
  readonly targetSession?: string
  readonly delivery?: DeliveryMode
}

/**
 * Initial values for editing one timer. The delivery path is carried into the
 * form so saving an untouched edit keeps the timer's configured path instead of
 * silently resetting it to direct.
 * @param timer - the timer being edited.
 * @returns form state that preserves every configured field.
 */
export function timerFormInitial(timer: TimerInstance): TimerFormInitial {
  return {
    name: timer.name,
    content: timer.content,
    wake: timer.wake,
    schedule: timer.schedule,
    ...(timer.tag === undefined ? {} : { tag: timer.tag }),
    ...(timer.maxFires === undefined ? {} : { maxFires: timer.maxFires }),
    ...(timer.autoDelete === undefined ? {} : { autoDelete: timer.autoDelete }),
    ...(timer.delivery === undefined ? {} : { delivery: timer.delivery }),
  }
}

/**
 * Initial values for editing one timer preset. As with timers, the delivery
 * path is part of the edit state so saving does not reset it to direct.
 * @param preset - the preset being edited.
 * @returns form state that preserves every configured field.
 */
export function presetFormInitial(preset: TimerPreset): TimerFormInitial {
  return {
    name: preset.name,
    content: preset.content,
    wake: preset.wake,
    schedule: preset.schedule,
    ...(preset.tag === undefined ? {} : { tag: preset.tag }),
    ...(preset.delivery === undefined ? {} : { delivery: preset.delivery }),
  }
}

/** Delivery-path selector shared by every definition form. */
function DeliveryField({ t, value, onChange, label, directLabel, queueLabel, hint }: {
  readonly t: T
  readonly value: DeliveryMode
  readonly onChange: (next: DeliveryMode) => void
  readonly label?: string | undefined
  readonly directLabel?: string | undefined
  readonly queueLabel?: string | undefined
  readonly hint?: string | undefined
}): ReactNode {
  // Several forms can be open at once, so the label target must stay unique.
  const id = useId()
  return (
    <div className={css.field}>
      <label className={css.fieldLabel} htmlFor={id}>{label ?? t('deliveryLabel')}</label>
      <select
        id={id}
        className={css.select}
        value={value}
        onChange={(event) => { onChange(event.currentTarget.value as DeliveryMode) }}
      >
        <option value="direct">{directLabel ?? t('deliveryDirect')}</option>
        <option value="queue">{queueLabel ?? t('deliveryQueue')}</option>
      </select>
      <p className={css.hint}>{hint ?? t('deliveryHint')}</p>
    </div>
  )
}

function initialTimerForm(initial: TimerFormInitial | undefined): {
  kind: 'at' | 'after' | 'every' | 'rrule'
  fields: { at: string; after: string; every: string; rrule: string; timeZone: string }
} {
  const schedule = initial?.schedule
  const atDefault = defaultAtValue()
  const zoneDefault = systemTimeZone()
  if (schedule?.kind === 'once') {
    return {
      kind: 'at',
      fields: { at: toLocalInput(schedule.at), after: '60', every: '60', rrule: 'FREQ=DAILY', timeZone: zoneDefault },
    }
  }
  if (schedule?.kind === 'seconds') {
    return {
      kind: 'every',
      fields: { at: atDefault, after: '60', every: String(schedule.everySeconds), rrule: 'FREQ=DAILY', timeZone: zoneDefault },
    }
  }
  if (schedule?.kind === 'rrule') {
    return {
      kind: 'rrule',
      fields: {
        at: atDefault, after: '60', every: '60', rrule: schedule.rrule,
        timeZone: schedule.timeZone ?? zoneDefault,
      },
    }
  }
  if (schedule?.kind === 'after') {
    return {
      kind: 'after',
      fields: {
        at: atDefault,
        after: String(Math.max(1, Math.round(schedule.afterMs / 1000))),
        every: '60',
        rrule: 'FREQ=DAILY',
        timeZone: zoneDefault,
      },
    }
  }
  return {
    kind: 'at',
    fields: {
      at: atDefault,
      after: '60',
      every: '60',
      rrule: 'FREQ=DAILY',
      timeZone: zoneDefault,
    },
  }
}

/** Timer creation/edit form shared by 定时器 and 预设. */
function TimerForm({
  t, submitLabel, withName, withTarget = true, initial, onCancel, onSubmit, formId, hideActions = false,
}: {
  readonly t: T
  readonly submitLabel?: string
  readonly withName: boolean
  readonly withTarget?: boolean
  readonly initial?: TimerFormInitial | undefined
  readonly onCancel?: (() => void) | undefined
  readonly onSubmit: (draft: TimerDraft) => void
  readonly formId?: string | undefined
  readonly hideActions?: boolean | undefined
}): ReactNode {
  const base = useId()
  const start = initialTimerForm(initial)
  const [name, setName] = useState(initial?.name ?? '')
  const [content, setContent] = useState(initial?.content ?? '')
  const [wake, setWake] = useState(initial?.wake ?? true)
  const [kind, setKind] = useState<'at' | 'after' | 'every' | 'rrule'>(start.kind)
  const [schedule, setSchedule] = useState(start.fields)
  const [tag, setTag] = useState(initial?.tag ?? '')
  const [maxFires, setMaxFires] = useState(initial?.maxFires === undefined ? '' : String(initial.maxFires))
  const [autoDelete, setAutoDelete] = useState(initial?.autoDelete ?? false)
  const [targetSession, setTargetSession] = useState(initial?.targetSession ?? '')
  const [delivery, setDelivery] = useState<DeliveryMode>(initial?.delivery ?? 'direct')
  const nameId = `${base}-name`
  const contentId = `${base}-content`
  const tagId = `${base}-tag`
  const maxId = `${base}-max`
  const targetId = `${base}-target`
  return (
    <form
      id={formId}
      className={css.ruleForm}
      onSubmit={(event) => {
        event.preventDefault()
        const baseDraft = scheduleFromForm(kind, schedule)
        onSubmit({
          ...baseDraft, name, content, wake, delivery,
          ...(tag.trim() === '' ? {} : { tag: tag.trim() }),
          ...(maxFires.trim() === '' ? {} : { maxFires: Number(maxFires) }),
          autoDelete,
          ...(targetSession.trim() === '' ? {} : { targetSession: targetSession.trim() }),
        })
      }}
    >
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('timerSectionBasic')}</h3>
        {withName ? (
          <div className={css.field}>
            <label className={css.fieldLabel} htmlFor={nameId}>{t('timerName')}</label>
            <input id={nameId} className={css.input} value={name} required placeholder={t('timerNamePlaceholder')} onChange={(event) => { setName(event.currentTarget.value) }} />
          </div>
        ) : null}
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={contentId}>{t('timerContent')}</label>
          <textarea id={contentId} className={css.textarea} rows={3} required placeholder={t('timerContentPlaceholder')} value={content} onChange={(event) => { setContent(event.currentTarget.value) }} />
        </div>
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('timerSectionSchedule')}</h3>
        <div className={css.scheduleCard}>
          <ScheduleFields t={t} kind={kind} onKind={setKind} schedule={schedule} onSchedule={setSchedule} />
        </div>
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('timerSectionDelivery')}</h3>
        <label className={css.inlineLabel}>
          <input type="checkbox" checked={wake} onChange={(event) => { setWake(event.currentTarget.checked) }} />
          {t('wakeLabel')}
        </label>
        <DeliveryField t={t} value={delivery} onChange={setDelivery} />
        {withTarget ? (
          <div className={css.field}>
            <label className={css.fieldLabel} htmlFor={targetId}>{t('targetSession')}</label>
            <input id={targetId} className={css.input} value={targetSession} placeholder={t('targetSessionPlaceholder')} onChange={(event) => { setTargetSession(event.currentTarget.value) }} />
          </div>
        ) : null}
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('timerSectionAdvanced')}</h3>
        <div className={css.fieldGrid}>
          <div className={css.fieldHalf}>
            <label className={css.fieldLabel} htmlFor={tagId}>{t('tagLabel')}</label>
            <input id={tagId} className={css.input} value={tag} onChange={(event) => { setTag(event.currentTarget.value) }} />
          </div>
          <div className={css.fieldHalf}>
            <label className={css.fieldLabel} htmlFor={maxId}>{t('maxFires')}</label>
            <input id={maxId} className={css.input} type="number" min={0} value={maxFires} onChange={(event) => { setMaxFires(event.currentTarget.value) }} />
          </div>
        </div>
        <label className={css.inlineLabel}>
          <input type="checkbox" checked={autoDelete} onChange={(event) => { setAutoDelete(event.currentTarget.checked) }} />
          {t('autoDelete')}
        </label>
      </section>
      {hideActions ? null : (
        <div className={css.formActions}>
          <button type="submit" className={css.secondary}>{submitLabel ?? t('save')}</button>
          {onCancel === undefined ? null : <button type="button" className={css.secondary} onClick={onCancel}>{t('cancel')}</button>}
        </div>
      )}
    </form>
  )
}

const INTERNAL_EVENT_LABEL_KEYS: Readonly<Record<InternalEventName, DaybreakSentinelLocaleKey>> = {
  'session/event': 'internalEventSession',
  'tool/call': 'internalEventToolCall',
  'tool/result': 'internalEventToolResult',
  'turn/start': 'internalEventTurnStart',
  'turn/end': 'internalEventTurnEnd',
  'job/registered': 'internalEventJobRegistered',
  'job/settled': 'internalEventJobSettled',
  'subagent/start': 'internalEventSubagentStart',
  'subagent/end': 'internalEventSubagentEnd',
}

const TRIGGER_HINT_KEYS = {
  internal: 'ruleTriggerHintInternal',
  time: 'ruleTriggerHintTime',
  absence: 'ruleTriggerHintAbsence',
  webhook: 'ruleTriggerHintWebhook',
  'http-poll': 'ruleTriggerHintHttpPoll',
} as const satisfies Record<'internal' | 'time' | 'absence' | 'webhook' | 'http-poll', DaybreakSentinelLocaleKey>

function ruleAdvancedInitially(initial: EventRule | undefined): boolean {
  if (initial === undefined) return false
  return initial.where.length > 0
    || initial.script !== undefined
    || initial.wake === false
    || (initial.delivery !== undefined && initial.delivery !== 'direct')
    || initial.maxFires > 0
    || initial.autoDelete === true
    || (initial.tag !== undefined && initial.tag !== '')
}

/** Rule creation form. */
function RuleForm({
  t, initial, onCancel, onSubmit, formId, hideActions = false,
}: {
  readonly t: T
  readonly initial?: EventRule | undefined
  readonly onCancel?: (() => void) | undefined
  readonly onSubmit: (draft: EventRuleDraft) => void
  readonly formId?: string | undefined
  readonly hideActions?: boolean | undefined
}): ReactNode {
  const supported = initial?.trigger.kind === 'internal' || initial?.trigger.kind === 'time'
    || initial?.trigger.kind === 'absence' || initial?.trigger.kind === 'webhook'
    || initial?.trigger.kind === 'http-poll'
  const initialTrigger = supported ? initial?.trigger : undefined
  const initialSchedule = initialTrigger?.kind === 'time' ? initialTrigger.schedule : undefined
  const timer = initialTimerForm(initialSchedule === undefined ? undefined : {
    name: '', content: '', wake: true, schedule: initialSchedule,
  })
  const [name, setName] = useState(initial?.name ?? '')
  const [triggerKind, setTriggerKind] = useState<'internal' | 'time' | 'absence' | 'webhook' | 'http-poll'>(
    initialTrigger?.kind === 'time' || initialTrigger?.kind === 'absence' || initialTrigger?.kind === 'webhook'
      || initialTrigger?.kind === 'http-poll'
      ? initialTrigger.kind
      : 'internal',
  )
  const [internalEvent, setInternalEvent] = useState<InternalEventName>(
    initialTrigger?.kind === 'internal' ? initialTrigger.event : 'turn/start',
  )
  const [kind, setKind] = useState<'at' | 'after' | 'every' | 'rrule'>(timer.kind)
  const [schedule, setSchedule] = useState(timer.fields)
  const [absenceKinds, setAbsenceKinds] = useState(
    initialTrigger?.kind === 'absence' ? initialTrigger.kinds.join(', ') : '*',
  )
  const [quiet, setQuiet] = useState(
    initialTrigger?.kind === 'absence' ? String(Math.max(1, Math.round(initialTrigger.quietMs / 1000))) : '300',
  )
  const [url, setUrl] = useState(initialTrigger?.kind === 'http-poll' ? initialTrigger.url : '')
  const [interval, setIntervalSeconds] = useState(
    initialTrigger?.kind === 'http-poll' ? String(Math.max(1, Math.round(initialTrigger.intervalMs / 1000))) : '60',
  )
  const [secret, setSecret] = useState('')
  const [content, setContent] = useState(initial?.contentTemplate ?? '')
  const [where, setWhere] = useState(initial === undefined || initial.where.length === 0 ? '' : JSON.stringify(initial.where))
  const [script, setScript] = useState(initial?.script?.source ?? '')
  const [wake, setWake] = useState(initial?.wake ?? true)
  const [delivery, setDelivery] = useState<DeliveryMode>(initial?.delivery ?? 'direct')
  const [maxFires, setMaxFires] = useState(initial === undefined ? '' : String(initial.maxFires))
  const [autoDelete, setAutoDelete] = useState(initial?.autoDelete ?? false)
  const [tag, setTag] = useState(initial?.tag ?? '')
  const [targetSession, setTargetSession] = useState('')
  const [advanced, setAdvanced] = useState(() => ruleAdvancedInitially(initial))
  const [error, setError] = useState<string | undefined>(undefined)
  const submit = (event: { preventDefault(): void }): void => {
    event.preventDefault()
    let trigger: RuleTrigger
    if (triggerKind === 'internal') trigger = { kind: 'internal', event: internalEvent as InternalEventName }
    else if (triggerKind === 'time') trigger = { kind: 'time', schedule: normalizeRuleSchedule(kind, schedule) }
    else if (triggerKind === 'absence') trigger = { kind: 'absence', kinds: absenceKinds.split(',').map(part => part.trim()).filter(Boolean), quietMs: Number(quiet) * 1000 }
    else if (triggerKind === 'webhook') trigger = { kind: 'webhook' }
    else trigger = { kind: 'http-poll', url, intervalMs: Number(interval) * 1000 }
    let conditions: EventRuleDraft['where']
    if (where.trim() !== '') {
      try {
        const parsed: unknown = JSON.parse(where)
        if (!Array.isArray(parsed)) throw new Error('not an array')
        conditions = parsed as EventRuleDraft['where']
      } catch {
        setError(t('errorRule'))
        return
      }
    }
    onSubmit({
      name,
      trigger,
      contentTemplate: content,
      ...(conditions === undefined ? {} : { where: conditions }),
      ...(script.trim() === '' ? {} : { script: { source: script } }),
      wake,
      delivery,
      ...(maxFires.trim() === '' ? {} : { maxFires: Number(maxFires) }),
      autoDelete,
      ...(initial === undefined ? { autoSubscribe: false } : {}),
      ...(tag.trim() === '' ? {} : { tag: tag.trim() }),
      ...(targetSession.trim() === '' ? {} : { targetSession: targetSession.trim() }),
      ...(triggerKind === 'webhook' && secret !== '' ? { webhookSecret: secret } : {}),
    })
  }
  return (
    <form id={formId} className={css.ruleForm} onSubmit={submit}>
      <p className={css.formIntro}>{t('ruleSimpleHint')}</p>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('ruleSectionBasic')}</h3>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor="rule-name">{t('ruleName')}</label>
          <input
            id="rule-name"
            className={css.input}
            required
            value={name}
            placeholder={t('ruleNamePlaceholder')}
            onChange={(event) => { setName(event.currentTarget.value) }}
          />
        </div>
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('ruleSectionTrigger')}</h3>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor="rule-trigger">{t('ruleTrigger')}</label>
          <select id="rule-trigger" className={css.select} value={triggerKind} onChange={(event) => { setTriggerKind(event.currentTarget.value as typeof triggerKind) }}>
            <option value="internal">{t('triggerInternal')}</option>
            <option value="time">{t('triggerTime')}</option>
            <option value="absence">{t('triggerAbsence')}</option>
            <option value="webhook">{t('triggerWebhook')}</option>
            <option value="http-poll">{t('triggerHttpPoll')}</option>
          </select>
          <p className={css.hint}>{t(TRIGGER_HINT_KEYS[triggerKind])}</p>
        </div>
        {triggerKind === 'internal' ? (
          <div className={css.field}>
            <label className={css.fieldLabel} htmlFor="rule-event">{t('internalEvent')}</label>
            <select id="rule-event" className={css.select} value={internalEvent} onChange={(event) => { setInternalEvent(event.currentTarget.value as InternalEventName) }}>
              {(Object.keys(INTERNAL_EVENT_LABEL_KEYS) as InternalEventName[]).map(eventName => (
                <option key={eventName} value={eventName}>{t(INTERNAL_EVENT_LABEL_KEYS[eventName])}</option>
              ))}
            </select>
          </div>
        ) : null}
        {triggerKind === 'time' ? (
          <ScheduleFields t={t} kind={kind} onKind={setKind} schedule={schedule} onSchedule={setSchedule} />
        ) : null}
        {triggerKind === 'absence' ? (
          <>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-kinds">{t('absenceKinds')}</label>
              <input id="rule-kinds" className={css.input} value={absenceKinds} onChange={(event) => { setAbsenceKinds(event.currentTarget.value) }} />
            </div>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-quiet">{t('quietSeconds')}</label>
              <input id="rule-quiet" className={css.input} type="number" min={1} value={quiet} onChange={(event) => { setQuiet(event.currentTarget.value) }} />
            </div>
          </>
        ) : null}
        {triggerKind === 'webhook' ? (
          <div className={css.field}>
            <label className={css.fieldLabel} htmlFor="rule-secret">{t('webhookSecret')}</label>
            <input
              id="rule-secret"
              className={css.input}
              type="password"
              required={initial?.trigger.kind !== 'webhook'}
              value={secret}
              onChange={(event) => { setSecret(event.currentTarget.value) }}
            />
            <p className={css.hint}>{t('ruleWebhookLimitedSimple')}</p>
          </div>
        ) : null}
        {triggerKind === 'http-poll' ? (
          <>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-url">{t('pollUrl')}</label>
              <input id="rule-url" className={css.input} required value={url} onChange={(event) => { setUrl(event.currentTarget.value) }} />
            </div>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-interval">{t('pollInterval')}</label>
              <input id="rule-interval" className={css.input} type="number" min={1} value={interval} onChange={(event) => { setIntervalSeconds(event.currentTarget.value) }} />
            </div>
          </>
        ) : null}
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('ruleSectionContent')}</h3>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor="rule-content">{t('contentTemplateLabel')}</label>
          <textarea
            id="rule-content"
            className={css.textarea}
            required
            value={content}
            placeholder={t('contentTemplatePlaceholder')}
            onChange={(event) => { setContent(event.currentTarget.value) }}
          />
          <p className={css.hint}>{t('contentTemplateHintSimple')}</p>
        </div>
      </section>
      <section className={css.formSection}>
        <button
          type="button"
          className={css.advancedToggle}
          aria-expanded={advanced}
          onClick={() => { setAdvanced(value => !value) }}
        >
          <span>{advanced ? t('ruleAdvancedHide') : t('ruleAdvancedShow')}</span>
          <span className={css.advancedChevron} aria-hidden="true">{advanced ? '−' : '+'}</span>
        </button>
        {advanced ? (
          <div className={css.advancedBody}>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-where">{t('ruleWhereLabel')}</label>
              <textarea id="rule-where" className={css.textarea} value={where} placeholder={t('whereHint')} onChange={(event) => { setWhere(event.currentTarget.value) }} />
              <p className={css.hint}>{t('ruleWhereHintSimple')}</p>
            </div>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-script">{t('ruleScriptLabel')}</label>
              <textarea id="rule-script" className={css.textarea} value={script} onChange={(event) => { setScript(event.currentTarget.value) }} />
              <p className={css.hint}>{t('ruleScriptHintSimple')}</p>
            </div>
            <label className={css.inlineLabel}>
              <input type="checkbox" checked={wake} onChange={(event) => { setWake(event.currentTarget.checked) }} />
              {t('ruleWakeSimple')}
            </label>
            <DeliveryField t={t} value={delivery} onChange={setDelivery} />
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-max">{t('ruleMaxFiresLabel')}</label>
              <input id="rule-max" className={css.input} type="number" min={0} value={maxFires} onChange={(event) => { setMaxFires(event.currentTarget.value) }} />
            </div>
            <label className={css.inlineLabel}>
              <input type="checkbox" checked={autoDelete} onChange={(event) => { setAutoDelete(event.currentTarget.checked) }} />
              {t('ruleAutoDeleteLabel')}
            </label>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-tag">{t('ruleTagLabelSimple')}</label>
              <input id="rule-tag" className={css.input} value={tag} onChange={(event) => { setTag(event.currentTarget.value) }} />
            </div>
            <div className={css.field}>
              <label className={css.fieldLabel} htmlFor="rule-target">{t('ruleTargetLabelSimple')}</label>
              <input id="rule-target" className={css.input} value={targetSession} placeholder={t('targetSessionPlaceholder')} onChange={(event) => { setTargetSession(event.currentTarget.value) }} />
              <p className={css.hint}>{t('ruleTargetHintSimple')}</p>
            </div>
          </div>
        ) : null}
      </section>
      {error === undefined ? null : <p className={css.failure} role="alert">{error}</p>}
      {hideActions ? null : (
        <div className={css.formActions}>
          <button type="submit" className={css.secondary}>{t('submit')}</button>
          {onCancel === undefined ? null : (
            <button type="button" className={css.secondary} onClick={onCancel}>{t('cancel')}</button>
          )}
        </div>
      )}
    </form>
  )
}

/** Absence create/edit form, shared by the left editor and the right creator. */
function AbsenceForm({
  t, initial, formId, hideActions = false, onSubmit,
}: {
  readonly t: T
  readonly initial?: AbsenceTimer | undefined
  readonly formId?: string | undefined
  readonly hideActions?: boolean | undefined
  readonly onSubmit: (draft: AbsenceDraft) => void
}): ReactNode {
  const base = useId()
  const [name, setName] = useState(initial?.name ?? '')
  const [kinds, setKinds] = useState(initial?.kinds.join(', ') ?? '*')
  const [quietSeconds, setQuietSeconds] = useState(String(Math.max(1, Math.round((initial?.quietMs ?? 300_000) / 1000))))
  const [tag, setTag] = useState(initial?.tag ?? '')
  const [maxFireText, setMaxFireText] = useState(initial?.maxFires === undefined ? '' : String(initial.maxFires))
  const [autoDelete, setAutoDelete] = useState(initial?.autoDelete ?? false)
  const [delivery, setDelivery] = useState<DeliveryMode>(initial?.delivery ?? 'direct')
  const [targetSession, setTargetSession] = useState('')
  const nameId = `${base}-name`
  const kindsId = `${base}-kinds`
  const quietId = `${base}-quiet`
  const tagId = `${base}-tag`
  const maxId = `${base}-max`
  const targetId = `${base}-target`
  return (
    <form
      id={formId}
      className={css.ruleForm}
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit({
          ...(name.trim() === '' ? {} : { name: name.trim() }),
          kinds: kinds.split(',').map(part => part.trim()).filter(Boolean),
          quietMs: Number(quietSeconds) * 1000,
          ...(tag.trim() === '' ? {} : { tag: tag.trim() }),
          ...(maxFireText.trim() === '' ? {} : { maxFires: Number(maxFireText) }),
          autoDelete,
          delivery,
          ...(targetSession.trim() === '' ? {} : { targetSession: targetSession.trim() }),
        })
      }}
    >
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('timerSectionBasic')}</h3>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={nameId}>{t('absenceName')}</label>
          <input id={nameId} className={css.input} value={name} placeholder={t('absenceNamePlaceholder')} onChange={(event) => { setName(event.currentTarget.value) }} />
        </div>
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('absenceSectionWatch')}</h3>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={kindsId}>{t('absenceKinds')}</label>
          <input id={kindsId} className={css.input} value={kinds} onChange={(event) => { setKinds(event.currentTarget.value) }} />
        </div>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={quietId}>{t('quietSeconds')}</label>
          <input id={quietId} className={css.input} type="number" min={1} value={quietSeconds} onChange={(event) => { setQuietSeconds(event.currentTarget.value) }} />
        </div>
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('timerSectionDelivery')}</h3>
        <DeliveryField t={t} value={delivery} onChange={setDelivery} />
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={targetId}>{t('targetSession')}</label>
          <input id={targetId} className={css.input} value={targetSession} placeholder={t('targetSessionPlaceholder')} onChange={(event) => { setTargetSession(event.currentTarget.value) }} />
        </div>
      </section>
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('timerSectionAdvanced')}</h3>
        <div className={css.fieldGrid}>
          <div className={css.fieldHalf}>
            <label className={css.fieldLabel} htmlFor={tagId}>{t('tagLabel')}</label>
            <input id={tagId} className={css.input} value={tag} onChange={(event) => { setTag(event.currentTarget.value) }} />
          </div>
          <div className={css.fieldHalf}>
            <label className={css.fieldLabel} htmlFor={maxId}>{t('maxFires')}</label>
            <input id={maxId} className={css.input} type="number" min={0} value={maxFireText} onChange={(event) => { setMaxFireText(event.currentTarget.value) }} />
          </div>
        </div>
        <label className={css.inlineLabel}>
          <input type="checkbox" checked={autoDelete} onChange={(event) => { setAutoDelete(event.currentTarget.checked) }} />
          {t('autoDelete')}
        </label>
      </section>
      {hideActions ? null : (
        <div className={css.formActions}>
          <button type="submit" className={css.secondary}>{t('save')}</button>
        </div>
      )}
    </form>
  )
}

function normalizeRuleSchedule(
  kind: 'at' | 'after' | 'every' | 'rrule',
  fields: { at: string; after: string; every: string; rrule: string; timeZone: string },
): TimerSchedule {
  switch (kind) {
    case 'at': return { kind: 'once', at: Date.parse(fields.at) }
    case 'after': return { kind: 'after', afterMs: Number(fields.after) * 1000 }
    case 'every': return { kind: 'seconds', everySeconds: Number(fields.every) }
    case 'rrule': return { kind: 'rrule', rrule: fields.rrule, timeZone: fields.timeZone || 'UTC' }
  }
}

/** One selected destination in the two-column event page. */
/** One subscription opened in the left editing column. */
type LeftSelection =
  | { readonly kind: 'turn'; readonly subscriptionId: string }
  | { readonly kind: 'rule'; readonly subscriptionId: string }
  | { readonly kind: 'context'; readonly subscriptionId: string }

/** One destination opened in the right creation column. */
type RightSelection =
  | { readonly kind: 'list' }
  | { readonly kind: 'create-rule' }
  | { readonly kind: 'edit-rule'; readonly ruleId: string }
  | { readonly kind: 'turn-new' }
  | { readonly kind: 'rule-new'; readonly ruleId: string }
  | { readonly kind: 'context-new'; readonly contextKind: string }
  | { readonly kind: 'settings' }

/** One row of the left subscription list. */
interface SubscriptionRow {
  readonly key: string
  readonly selection: LeftSelection
  readonly title: string
  readonly meta: string
}

function leftSelectionValid(
  selection: LeftSelection | undefined,
  contexts: readonly ContextEntry[],
  turnSubscriptions: readonly TurnSubscriptionRecord[],
  ruleSubscriptions: readonly RuleSubscriptionRecord[],
): boolean {
  if (selection === undefined) return false
  switch (selection.kind) {
    case 'turn': return turnSubscriptions.some(subscription => subscription.id === selection.subscriptionId)
    case 'rule': return ruleSubscriptions.some(subscription => subscription.id === selection.subscriptionId)
    case 'context': return contexts.some(entry =>
      (entry.contextSubscriptions ?? []).some(subscription => subscription.id === selection.subscriptionId))
  }
}

function rightSelectionValid(
  selection: RightSelection,
  contexts: readonly ContextEntry[],
  rules: readonly EventRule[],
): boolean {
  switch (selection.kind) {
    case 'edit-rule':
    case 'rule-new': return rules.some(rule => rule.id === selection.ruleId)
    case 'context-new': return contexts.some(entry => entry.kind === selection.contextKind)
    default: return true
  }
}

/** Shared header, scroll body, and fixed action footer of one event configuration. */
function EventDetailShell({
  t, title, subtitle, badges, onBack, children, footer,
}: {
  readonly t: T
  readonly title: string
  readonly subtitle?: string | undefined
  readonly badges?: ReactNode
  readonly onBack: () => void
  readonly children: ReactNode
  readonly footer: ReactNode
}): ReactNode {
  return (
    <section className={css.eventDetail} role="tabpanel" aria-label={title}>
      <header className={css.detailHeader}>
        <button type="button" className={css.backButton} onClick={onBack}>
          <span aria-hidden="true">←</span> {t('eventBack')}
        </button>
        <div className={css.detailTitleRow}>
          <h2 className={css.detailTitle}>{title}</h2>
          {badges}
        </div>
        {subtitle === undefined ? null : <p className={css.detailSubtitle}>{subtitle}</p>}
      </header>
      <div className={css.detailBody}>{children}</div>
      <footer className={css.detailFooter}>{footer}</footer>
    </section>
  )
}

/** The initial 订阅新事件 surface: create-rule entry plus every existing event definition. */
function NewEventPanel({
  t, contexts, rules, onSelect,
}: {
  readonly t: T
  readonly contexts: readonly ContextEntry[]
  readonly rules: readonly EventRule[]
  readonly onSelect: (selection: RightSelection) => void
}): ReactNode {
  return (
    <div className={css.eventsListPanel}>
      <p className={css.panelHint}>{t('newEventPanelHint')}</p>
      <button type="button" className={css.createEventRow} onClick={() => { onSelect({ kind: 'create-rule' }) }}>
        <span className={css.createEventIcon} aria-hidden="true">+</span>
        <span className={css.createEventBody}>
          <span className={css.createEventTitle}>{t('createEventRule')}</span>
          <span className={css.createEventHint}>{t('createEventRuleHint')}</span>
        </span>
        <span className={css.eventTypeChevron} aria-hidden="true">›</span>
      </button>
      <section className={css.existingSection}>
        <h3 className={css.existingTitle}>{t('existingEventsTitle')}</h3>
        <ul className={css.eventTypeList}>
          <li>
            <button
              type="button"
              className={css.eventTypeRow}
              data-event-type="turn"
              onClick={() => { onSelect({ kind: 'turn-new' }) }}
            >
              <span className={css.eventTypeBody}>
                <span className={css.eventTypeTitleRow}>
                  <span className={css.eventTypeTitle}>{t('eventTurnName')}</span>
                </span>
                <span className={css.eventTypeDesc}>{t('eventTurnDescription')}</span>
              </span>
              <span className={css.eventTypeChevron} aria-hidden="true">›</span>
            </button>
          </li>
          {contexts.map((entry) => (
            <li key={entry.kind}>
              <button
                type="button"
                className={css.eventTypeRow}
                data-context-kind={entry.kind}
                onClick={() => { onSelect({ kind: 'context-new', contextKind: entry.kind }) }}
              >
                <span className={css.eventTypeBody}>
                  <span className={css.eventTypeTitleRow}>
                    <span className={css.eventTypeTitle}>{entry.nameZh}</span>
                    <span className={css.badgeMuted}>{ttlText(t, entry.ttlMs)}</span>
                  </span>
                  <span className={css.eventTypeDesc}>{entry.description}</span>
                </span>
                <span className={css.eventTypeChevron} aria-hidden="true">›</span>
              </button>
            </li>
          ))}
          {rules.map((rule) => (
            <li key={rule.id} className={css.eventTypeItem} data-rule-id={rule.id}>
              <button
                type="button"
                className={css.eventTypeOpen}
                onClick={() => { onSelect({ kind: 'rule-new', ruleId: rule.id }) }}
              >
                <span className={css.eventTypeBody}>
                  <span className={css.eventTypeTitleRow}>
                    <span className={css.eventTypeTitle}>{rule.name}</span>
                    <span className={css.badgeMuted}>{t('ruleFireCount', { count: String(rule.fireCount) })}</span>
                  </span>
                  <span className={css.eventTypeDesc}>
                    {t('eventRuleDescription')} · {triggerText(t, rule.trigger)}
                  </span>
                </span>
                <span className={css.eventTypeChevron} aria-hidden="true">›</span>
              </button>
              <button
                type="button"
                className={css.eventTypeEdit}
                onClick={() => { onSelect({ kind: 'edit-rule', ruleId: rule.id }) }}
              >
                {t('editEventDefinition')}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className={css.existingSection}>
        <h3 className={css.existingTitle}>{t('manageTitle')}</h3>
        <ul className={css.eventTypeList}>
          <li>
            <button type="button" className={css.eventTypeRow} onClick={() => { onSelect({ kind: 'settings' }) }}>
              <span className={css.eventTypeBody}>
                <span className={css.eventTypeTitleRow}>
                  <span className={css.eventTypeTitle}>{t('eventSettingsTitle')}</span>
                </span>
                <span className={css.eventTypeDesc}>{t('eventSettingsCardHint')}</span>
              </span>
              <span className={css.eventTypeChevron} aria-hidden="true">›</span>
            </button>
          </li>
        </ul>
      </section>
    </div>
  )
}

/** Turn message subscription configuration: one named instance per subscription. */
function TurnEventPanel({
  t, subscription, defaultName, members, busy, onCreate, onUpdate, onUnsubscribe, onPause, onDone,
}: {
  readonly t: T
  readonly subscription?: TurnSubscriptionRecord | undefined
  readonly defaultName: string
  readonly members: readonly { readonly sessionId: string; readonly title?: string; readonly running?: boolean }[]
  readonly busy: boolean
  readonly onCreate: (draft: TurnSubscriptionDraft) => Promise<TurnSubscriptionRecord | undefined> | TurnSubscriptionRecord | undefined | void
  readonly onUpdate: (id: string, patch: TurnSubscriptionPatch) => Promise<TurnSubscriptionRecord | undefined> | TurnSubscriptionRecord | undefined | void
  readonly onUnsubscribe: (subscriptionId: string, sources?: readonly string[]) => Promise<boolean> | boolean | void
  readonly onPause: (subscriptionId: string, enabled: boolean) => Promise<boolean> | boolean | void
  readonly onDone: (record: TurnSubscriptionRecord | undefined) => void
}): ReactNode {
  const formId = useId()
  const nameId = `${formId}-name`
  const sourceId = `${formId}-sources`
  const current = subscription?.sources.map(source => source.sessionId) ?? []
  const onlyMember = members.length === 1 ? members[0] : undefined
  const [name, setName] = useState(subscription?.name ?? defaultName)
  const [sources, setSources] = useState<string[]>(
    subscription === undefined && onlyMember !== undefined ? [onlyMember.sessionId] : current,
  )
  const [wake, setWake] = useState(subscription?.wake ?? true)
  const [delivery, setDelivery] = useState<DeliveryMode>(subscription?.delivery ?? 'direct')
  const known = new Set(members.map(member => member.sessionId))
  const options = [
    ...members.map(member => ({
      id: member.sessionId,
      title: member.title ?? member.sessionId,
      running: member.running === true,
    })),
    ...(subscription?.sources ?? [])
      .filter(source => !known.has(source.sessionId))
      .map(source => ({ id: source.sessionId, title: source.sessionId, running: false })),
  ]
  const submit = async (event: { preventDefault(): void }): Promise<void> => {
    event.preventDefault()
    if (name.trim() === '' || sources.length === 0) return
    const record = subscription === undefined
      ? await onCreate({ name: name.trim(), sources, wake, delivery })
      : await onUpdate(subscription.id, { name: name.trim(), sources, wake, delivery })
    if (record !== undefined) onDone(record)
  }
  return (
    <EventDetailShell
      t={t}
      title={subscription?.name ?? t('eventTurnName')}
      subtitle={t('eventTurnDescription')}
      badges={subscription === undefined ? (
        <span className={css.badgeMuted}>{t('newSubscriptionBadge')}</span>
      ) : (
        <>
          <span className={subscription.enabled ? css.badgeOk : css.badgeMuted}>
            {subscription.enabled ? t('turnEnabled') : t('turnPaused')}
          </span>
          <span className={css.badgeMuted}>{t('turnSourceCount', { count: String(subscription.sources.length) })}</span>
          <span className={css.badgeMuted} data-turn-delivery={subscription.delivery ?? 'direct'}>
            {subscription.delivery === 'queue' ? t('deliveryQueue') : t('deliveryDirect')}
          </span>
        </>
      )}
      onBack={() => { onDone(undefined) }}
      footer={(
        <>
          <div className={css.footerActions}>
            {subscription === undefined ? null : (
              <>
                <button
                  type="button"
                  className={css.footerButton}
                  disabled={busy}
                  onClick={() => { void onPause(subscription.id, !subscription.enabled) }}
                >
                  {subscription.enabled ? t('turnPause') : t('turnResume')}
                </button>
                <button
                  type="button"
                  className={css.footerButton}
                  disabled={busy}
                  onClick={() => { void actionOk(onUnsubscribe(subscription.id)).then(ok => { if (ok) onDone(undefined) }) }}
                >
                  {t('turnUnsubscribe')}
                </button>
              </>
            )}
          </div>
          <div className={css.footerPrimary}>
            <button
              type="submit"
              form={formId}
              className={css.primaryButton}
              disabled={busy || name.trim() === '' || sources.length === 0}
            >
              {subscription === undefined ? t('eventSubscribe') : t('eventSaveConfig')}
            </button>
          </div>
        </>
      )}
    >
      <form id={formId} className={css.configForm} onSubmit={(event) => { void submit(event) }}>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={nameId}>{t('subscriptionName')}</label>
          <input
            id={nameId}
            className={css.input}
            required
            value={name}
            placeholder={t('subscriptionNamePlaceholder')}
            onChange={(event) => { setName(event.currentTarget.value) }}
          />
        </div>
        <div className={css.field}>
          <span className={css.fieldLabel} id={sourceId}>{t('turnSourcesLabel')}</span>
          {options.length === 0 ? <p className={css.hint}>{t('eventTurnConfigEmpty')}</p> : (
            <div className={css.sourceList} role="group" aria-labelledby={sourceId}>
              {options.map((option) => {
                const checked = sources.includes(option.id)
                return (
                  <label key={option.id} className={css.sourceOption} data-checked={checked}>
                    <input
                      type="checkbox"
                      className={css.checkbox}
                      checked={checked}
                      onChange={(event) => {
                        const next = event.currentTarget.checked
                        setSources(currentSources => next
                          ? [...currentSources, option.id]
                          : currentSources.filter(id => id !== option.id))
                      }}
                    />
                    <span className={css.sourceOptionBody}>
                      <span className={css.sourceOptionTitle}>{option.title}</span>
                      {option.running ? <span className={css.sourceOptionMeta}>{t('runNow')}</span> : null}
                    </span>
                  </label>
                )
              })}
            </div>
          )}
          <p className={css.hint}>
            {subscription === undefined ? t('turnSourcesHint') : t('turnSourcesEditHint')}
          </p>
        </div>
        <label className={css.inlineLabel}>
          <input type="checkbox" checked={wake} onChange={(event) => { setWake(event.currentTarget.checked) }} />
          {t('turnWakeSimple')}
        </label>
        <DeliveryField
          t={t}
          value={delivery}
          onChange={setDelivery}
          label={t('turnDeliveryLabel')}
          directLabel={t('turnDeliveryDirect')}
          queueLabel={t('turnDeliveryQueue')}
          hint={t('turnDeliveryHintSimple')}
        />
      </form>
    </EventDetailShell>
  )
}

/** Create or edit one named subscription to an external context kind. */
function ContextSubscriptionPanel({
  t, entry, subscription, busy, onCreate, onUpdate, onDelete, onPause, onDone,
}: {
  readonly t: T
  readonly entry: ContextEntry
  readonly subscription?: EventSubscriptionRecord | undefined
  readonly busy: boolean
  readonly onCreate: (draft: EventSubscriptionDraft) => Promise<EventSubscriptionRecord | undefined> | EventSubscriptionRecord | undefined | void
  readonly onUpdate: (id: string, patch: EventSubscriptionPatch) => Promise<EventSubscriptionRecord | undefined> | EventSubscriptionRecord | undefined | void
  readonly onDelete: (id: string) => Promise<boolean> | boolean | void
  readonly onPause: (id: string, enabled: boolean) => Promise<boolean> | boolean | void
  readonly onDone: () => void
}): ReactNode {
  const fallbackName = t('contextSubscriptionDefaultName', { name: entry.nameZh })
  const [name, setName] = useState(subscription?.name ?? fallbackName)
  const [delivery, setDelivery] = useState<DeliveryMode>(subscription?.delivery ?? entry.delivery ?? 'direct')
  const [params, setParams] = useState<EventParameterValues>(subscription?.params ?? entry.params ?? {})
  const hasParameters = entry.parameters !== undefined && entry.parameters.length > 0
  const submit = (): void => {
    const nextName = name.trim() === '' ? fallbackName : name.trim()
    if (subscription === undefined) {
      void onCreate({ kind: entry.kind, name: nextName, delivery, ...(hasParameters ? { params } : {}) })
    } else {
      void onUpdate(subscription.id, { name: nextName, delivery, ...(hasParameters ? { params } : {}) })
    }
    onDone()
  }
  return (
    <EventDetailShell
      t={t}
      title={subscription?.name ?? t('contextSubscriptionDefaultName', { name: entry.nameZh })}
      subtitle={entry.description}
      badges={(
        <>
          <span className={subscription?.enabled === false ? css.badgeMuted : css.badgeOk}>
            {subscription === undefined
              ? t('contextUnsubscribed')
              : subscription.enabled ? t('contextSubscribed') : t('turnPaused')}
          </span>
          <span className={css.badgeMuted}>{ttlText(t, entry.ttlMs)}</span>
          {entry.backlog === 0 ? null : (
            <span className={css.badgeMuted}>{t('contextBacklog', { count: String(entry.backlog) })}</span>
          )}
          <code className={css.contextId}>{entry.kind}</code>
        </>
      )}
      onBack={onDone}
      footer={(
        <>
          <div className={css.footerActions}>
            {subscription === undefined ? null : (
              <>
                <button
                  type="button"
                  className={css.footerButton}
                  disabled={busy}
                  onClick={() => { void onPause(subscription.id, !subscription.enabled) }}
                >
                  {subscription.enabled ? t('turnPause') : t('turnResume')}
                </button>
                <button
                  type="button"
                  className={css.footerButton}
                  disabled={busy}
                  onClick={() => { void actionOk(onDelete(subscription.id)).then(ok => { if (ok) onDone() }) }}
                >
                  {t('unsubscribe')}
                </button>
              </>
            )}
          </div>
          <div className={css.footerPrimary}>
            <button type="button" className={css.primaryButton} disabled={busy} onClick={submit}>
              {subscription === undefined ? t('eventSubscribe') : t('save')}
            </button>
          </div>
        </>
      )}
    >
      <p className={css.hint}>{t('eventContextConfigHint')}</p>
      <div className={css.field}>
        <label className={css.fieldLabel} htmlFor={`context-subscription-name-${entry.kind}`}>{t('subscriptionName')}</label>
        <input
          id={`context-subscription-name-${entry.kind}`}
          className={css.input}
          value={name}
          placeholder={t('subscriptionNamePlaceholder')}
          onChange={(event) => { setName(event.currentTarget.value) }}
        />
      </div>
      {entry.parameters === undefined || entry.parameters.length === 0 ? null : (
        <ParameterEditor
          key={`${entry.kind}:${JSON.stringify(subscription?.params ?? entry.params ?? {})}`}
          t={t}
          entry={entry}
          initial={subscription?.params ?? entry.params ?? {}}
          disabled={busy}
          onChange={setParams}
          showSave={false}
        />
      )}
      <DeliveryField
        t={t}
        value={delivery}
        onChange={setDelivery}
        label={t('contextDeliveryLabel')}
        directLabel={t('contextDeliveryDirect')}
        queueLabel={t('contextDeliveryQueue')}
        hint={t('contextDeliveryHint')}
      />
    </EventDetailShell>
  )
}

/** Event-page settings: the HTTP-poll host allowlist. */
function EventSettingsPanel({
  t, busy, settings, onUpdateSettings, onDone,
}: {
  readonly t: T
  readonly busy: boolean
  readonly settings?: GateSettings | undefined
  readonly onUpdateSettings: (hosts: readonly string[]) => Promise<boolean> | boolean | void
  readonly onDone: () => void
}): ReactNode {
  const [allowlist, setAllowlist] = useState(settings?.httpPollAllowedHosts.join('\n') ?? '')
  return (
    <EventDetailShell
      t={t}
      title={t('eventSettingsTitle')}
      subtitle={t('eventSettingsCardHint')}
      onBack={onDone}
      footer={(
        <div className={css.footerPrimary}>
          <button
            type="button"
            className={css.primaryButton}
            disabled={busy || settings === undefined}
            onClick={() => { void onUpdateSettings(allowlist.split(/\r?\n/).map(host => host.trim()).filter(host => host !== '')) }}
          >
            {t('saveSettings')}
          </button>
        </div>
      )}
    >
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('allowlistTitle')}</h3>
        <p className={css.hint}>{t('allowlistHint')}</p>
        <textarea
          className={css.textarea}
          rows={5}
          value={allowlist}
          placeholder={t('httpPollAllowlistPlaceholder')}
          onChange={(event) => { setAllowlist(event.currentTarget.value) }}
        />
      </section>
    </EventDetailShell>
  )
}

/** Edit the definition of a custom rule; subscriptions are separate instances. */
function RuleDefinitionPanel({
  t, rule, busy, ruleResult, onUpdate, onTest, onPause, onCancel, onDone,
}: {
  readonly t: T
  readonly rule: EventRule
  readonly busy: boolean
  readonly ruleResult?: { readonly id: string; readonly detail: string } | undefined
  readonly onUpdate: (id: string, draft: EventRuleDraft, previous: EventRule) => Promise<boolean> | boolean | void
  readonly onTest: (id: string) => void
  readonly onPause: (id: string, paused: boolean) => Promise<boolean> | boolean | void
  readonly onCancel: (id: string) => Promise<boolean> | boolean | void
  readonly onDone: () => void
}): ReactNode {
  const formId = useId()
  const editable = rule.trigger.kind !== 'composite'
  return (
    <EventDetailShell
      t={t}
      title={rule.name}
      subtitle={`${t('eventDefinitionBadge')} · ${triggerText(t, rule.trigger)}`}
      badges={(
        <>
          <span className={rule.enabled ? css.badgeOk : css.badgeMuted}>
            {rule.enabled ? t('ruleEnabled') : t('rulePaused')}
          </span>
          <span className={css.badgeMuted}>{t('ruleFireCount', { count: String(rule.fireCount) })}</span>
          {rule.nextDueAt === undefined ? null : (
            <span className={css.badgeMuted}>{t('ruleNextDue', { time: new Date(rule.nextDueAt).toISOString() })}</span>
          )}
        </>
      )}
      onBack={onDone}
      footer={(
        <>
          <div className={css.footerActions}>
            <button type="button" className={css.footerButton} disabled={busy} onClick={() => { onTest(rule.id) }}>
              {t('ruleTest')}
            </button>
            <button
              type="button"
              className={css.footerButton}
              disabled={busy}
              onClick={() => { void onPause(rule.id, rule.enabled) }}
            >
              {rule.enabled ? t('rulePause') : t('ruleResume')}
            </button>
            <button
              type="button"
              className={css.footerButton}
              disabled={busy}
              onClick={() => { void actionOk(onCancel(rule.id)).then(ok => { if (ok) onDone() }) }}
            >
              {t('ruleCancel')}
            </button>
          </div>
          <div className={css.footerPrimary}>
            {editable ? (
              <button type="submit" form={formId} className={css.primaryButton} disabled={busy}>
                {t('eventSaveRule')}
              </button>
            ) : null}
          </div>
        </>
      )}
    >
      <p className={css.hint}>{t('eventRuleDefinitionHint')}</p>
      {rule.lastError === undefined ? null : <p className={css.failure}>{rule.lastError}</p>}
      {ruleResult?.id === rule.id ? <p className={css.notice}>{t('ruleTestResult', { detail: ruleResult.detail })}</p> : null}
      {editable ? (
        <RuleForm
          key={`${rule.id}:${String(rule.updatedAt)}`}
          t={t}
          formId={formId}
          hideActions
          initial={rule}
          onSubmit={(draftRule) => { void onUpdate(rule.id, draftRule, rule) }}
        />
      ) : (
        <p className={css.hint}>{t('editCompositeUnavailable')}</p>
      )}
      <code className={css.contextId}>
        {t('ruleGeneratedKind', { kind: `agent.script.${rule.id.replaceAll('-', '').toLowerCase()}` })}
      </code>
    </EventDetailShell>
  )
}

/** Configure one named subscription to a custom rule's generated event. */
function RuleSubscriptionPanel({
  t, rule, subscription, defaultName, busy, onCreate, onUpdate, onDelete, onPause, onDone,
}: {
  readonly t: T
  readonly rule: EventRule
  readonly subscription?: RuleSubscriptionRecord | undefined
  readonly defaultName: string
  readonly busy: boolean
  readonly onCreate: (ruleId: string, draft: RuleSubscriptionDraft) => Promise<RuleSubscriptionRecord | undefined> | RuleSubscriptionRecord | undefined | void
  readonly onUpdate: (id: string, patch: RuleSubscriptionPatch) => Promise<RuleSubscriptionRecord | undefined> | RuleSubscriptionRecord | undefined | void
  readonly onDelete: (id: string) => Promise<boolean> | boolean | void
  readonly onPause: (id: string, enabled: boolean) => Promise<boolean> | boolean | void
  readonly onDone: (record: RuleSubscriptionRecord | undefined) => void
}): ReactNode {
  const formId = useId()
  const nameId = `${formId}-name`
  const [name, setName] = useState(subscription?.name ?? defaultName)
  const [delivery, setDelivery] = useState<DeliveryMode>(subscription?.delivery ?? 'direct')
  const [wake, setWake] = useState(subscription?.wake ?? true)
  const submit = async (event: { preventDefault(): void }): Promise<void> => {
    event.preventDefault()
    if (name.trim() === '') return
    const record = subscription === undefined
      ? await onCreate(rule.id, { name: name.trim(), delivery, wake })
      : await onUpdate(subscription.id, { name: name.trim(), delivery, wake })
    if (record !== undefined) onDone(record)
  }
  return (
    <EventDetailShell
      t={t}
      title={subscription?.name ?? `${rule.name} · ${t('subscribeNewEvent')}`}
      subtitle={`${t('eventDefinitionBadge')} · ${rule.name}`}
      badges={subscription === undefined ? (
        <span className={css.badgeMuted}>{t('newSubscriptionBadge')}</span>
      ) : (
        <>
          <span className={subscription.enabled ? css.badgeOk : css.badgeMuted}>
            {subscription.enabled ? t('turnEnabled') : t('turnPaused')}
          </span>
          <span className={css.badgeMuted} data-rule-subscription-delivery={subscription.delivery}>
            {subscription.delivery === 'queue' ? t('deliveryQueue') : t('deliveryDirect')}
          </span>
        </>
      )}
      onBack={() => { onDone(undefined) }}
      footer={(
        <>
          <div className={css.footerActions}>
            {subscription === undefined ? null : (
              <>
                <button
                  type="button"
                  className={css.footerButton}
                  disabled={busy}
                  onClick={() => { void onPause(subscription.id, !subscription.enabled) }}
                >
                  {subscription.enabled ? t('turnPause') : t('turnResume')}
                </button>
                <button
                  type="button"
                  className={css.footerButton}
                  disabled={busy}
                  onClick={() => { void actionOk(onDelete(subscription.id)).then(ok => { if (ok) onDone(undefined) }) }}
                >
                  {t('turnUnsubscribe')}
                </button>
              </>
            )}
          </div>
          <div className={css.footerPrimary}>
            <button
              type="submit"
              form={formId}
              className={css.primaryButton}
              disabled={busy || name.trim() === ''}
            >
              {subscription === undefined ? t('eventSubscribe') : t('eventSaveConfig')}
            </button>
          </div>
        </>
      )}
    >
      <form id={formId} className={css.configForm} onSubmit={(event) => { void submit(event) }}>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor={nameId}>{t('subscriptionName')}</label>
          <input
            id={nameId}
            className={css.input}
            required
            value={name}
            placeholder={t('subscriptionNamePlaceholder')}
            onChange={(event) => { setName(event.currentTarget.value) }}
          />
        </div>
        <p className={css.hint}>{t('eventRuleSubscriptionHint')}</p>
        <label className={css.inlineLabel}>
          <input type="checkbox" checked={wake} onChange={(event) => { setWake(event.currentTarget.checked) }} />
          {t('ruleWakeSimple')}
        </label>
        <DeliveryField
          t={t}
          value={delivery}
          onChange={setDelivery}
          label={t('turnDeliveryLabel')}
          directLabel={t('turnDeliveryDirect')}
          queueLabel={t('turnDeliveryQueue')}
          hint={t('turnDeliveryHintSimple')}
        />
      </form>
    </EventDetailShell>
  )
}

/** Rule creation, with its submit action anchored at the panel's bottom-right. */
function CreateRulePanel({
  t, busy, onCreate, onDone,
}: {
  readonly t: T
  readonly busy: boolean
  readonly onCreate: (draft: EventRuleDraft) => Promise<EventRule | undefined> | EventRule | undefined | void
  readonly onDone: () => void
}): ReactNode {
  const formId = useId()
  return (
    <EventDetailShell
      t={t}
      title={t('createEventRule')}
      subtitle={t('createEventRuleHint')}
      onBack={onDone}
      footer={(
        <div className={css.footerPrimary}>
          <button type="submit" form={formId} className={css.primaryButton} disabled={busy}>
            {t('eventCreateRuleSubmit')}
          </button>
        </div>
      )}
    >
      <RuleForm
        t={t}
        formId={formId}
        hideActions
        onSubmit={(draftRule) => {
          void Promise.resolve(onCreate(draftRule)).then((created) => {
            if (created !== undefined) onDone()
          })
        }}
      />
    </EventDetailShell>
  )
}

/** Left column list: every named subscription instance, never an event definition. */
function SubscriptionList({
  t, rows, onSelect,
}: {
  readonly t: T
  readonly rows: readonly SubscriptionRow[]
  readonly onSelect: (selection: LeftSelection) => void
}): ReactNode {
  if (rows.length === 0) {
    return (
      <div className={css.eventsListPanel}>
        <div className={css.columnEmpty}>
          <h3 className={css.columnEmptyTitle}>{t('noSubscriptionsTitle')}</h3>
          <p className={css.columnEmptyHint}>{t('noSubscriptionsHint')}</p>
        </div>
      </div>
    )
  }
  return (
    <div className={css.eventsListPanel}>
      <p className={css.panelHint}>{t('subscriptionListHint')}</p>
      <ul className={css.subscriptionList}>
        {rows.map(row => (
          <li key={row.key}>
            <button type="button" className={css.subscriptionRow} onClick={() => { onSelect(row.selection) }}>
              <span className={css.eventNavMarker} aria-hidden="true">
                <span className={css.eventNavDot} />
              </span>
              <span className={css.eventNavBody}>
                <span className={css.eventNavLabel}>{row.title}</span>
                <span className={css.eventNavMeta}>{row.meta}</span>
              </span>
              <span className={css.eventTypeChevron} aria-hidden="true">›</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Render the 事件 view as two equal columns: left edits subscriptions, right creates them. */
export function EventsView({
  t, pending, failure, snapshot, sessionId, pendingKind,
  settings, onUpdateSettings,
  onRuleCreate, onRuleUpdate, onRuleTest, onRulePause, onRuleCancel,
  onRuleSubscriptionCreate, onRuleSubscriptionUpdate, onRuleSubscriptionDelete, onRuleSubscriptionPause,
  onContextSubscriptionCreate, onContextSubscriptionUpdate, onContextSubscriptionDelete, onContextSubscriptionPause,
  ruleResult, turnList, onTurnCreate, onTurnUpdate, onTurnUnsubscribe, onTurnPause,
}: EventsViewProps): ReactNode {
  const [leftSelection, setLeftSelection] = useState<LeftSelection | undefined>(undefined)
  const [rightSelection, setRightSelection] = useState<RightSelection>({ kind: 'list' })
  const rules = snapshot.rules ?? []
  const turnSubscriptions = turnList?.subscriptions ?? []
  const ruleSubscriptions = snapshot.ruleSubscriptions ?? []
  const members = (turnList?.members ?? []).filter(member => member.sessionId !== sessionId)
  const contexts = snapshot.contexts.filter(entry =>
    !entry.kind.startsWith(RULE_KIND_PREFIX) && entry.kind !== TURN_MESSAGE_KIND)
  const rows: SubscriptionRow[] = []
  turnSubscriptions.forEach((subscription, index) => {
    rows.push({
      key: `turn:${subscription.id}`,
      selection: { kind: 'turn', subscriptionId: subscription.id },
      title: subscription.name ?? t('turnSubscriptionDefaultName', { count: String(index + 1) }),
      meta: `${subscription.enabled ? '' : `${t('turnPaused')} · `}${
        t('turnSourceCount', { count: String(subscription.sources.length) })
      } · ${subscription.delivery === 'queue' ? t('deliveryQueueShort') : t('deliveryDirectShort')}`,
    })
  })
  for (const entry of contexts) {
    for (const subscription of entry.contextSubscriptions ?? []) {
      rows.push({
        key: `context:${subscription.id}`,
        selection: { kind: 'context', subscriptionId: subscription.id },
        title: subscription.name ?? entry.nameZh,
        meta: `${subscription.enabled ? '' : `${t('turnPaused')} · `}${entry.nameZh} · ${
          subscription.delivery === 'queue' ? t('deliveryQueueShort') : t('deliveryDirectShort')
        }`,
      })
    }
  }
  for (const subscription of ruleSubscriptions) {
    const definition = rules.find(rule => rule.id === subscription.ruleId)
    rows.push({
      key: `rule:${subscription.id}`,
      selection: { kind: 'rule', subscriptionId: subscription.id },
      title: subscription.name,
      meta: `${subscription.enabled ? '' : `${t('turnPaused')} · `}${definition?.name ?? t('eventRuleDescription')} · ${
        subscription.delivery === 'queue' ? t('deliveryQueueShort') : t('deliveryDirectShort')
      }`,
    })
  }
  const activeLeft = leftSelection !== undefined
    && leftSelectionValid(leftSelection, contexts, turnSubscriptions, ruleSubscriptions)
    ? leftSelection
    : undefined
  const activeRight = rightSelectionValid(rightSelection, contexts, rules)
    ? rightSelection
    : { kind: 'list' as const }
  const leftTurn = activeLeft?.kind === 'turn'
    ? turnSubscriptions.find(subscription => subscription.id === activeLeft.subscriptionId)
    : undefined
  const leftRuleSubscription = activeLeft?.kind === 'rule'
    ? ruleSubscriptions.find(subscription => subscription.id === activeLeft.subscriptionId)
    : undefined
  const leftContext = activeLeft?.kind === 'context'
    ? contexts.find(entry =>
      (entry.contextSubscriptions ?? []).some(subscription => subscription.id === activeLeft.subscriptionId))
    : undefined
  const leftContextSubscription = activeLeft?.kind === 'context'
    ? leftContext?.contextSubscriptions?.find(subscription => subscription.id === activeLeft.subscriptionId)
    : undefined
  const rightRule = activeRight.kind === 'rule-new' || activeRight.kind === 'edit-rule'
    ? rules.find(rule => rule.id === activeRight.ruleId)
    : undefined
  const rightContext = activeRight.kind === 'context-new'
    ? contexts.find(entry => entry.kind === activeRight.contextKind)
    : undefined
  const busy = pending || pendingKind !== undefined
  const defaultTurnName = t('turnSubscriptionDefaultName', { count: String(turnSubscriptions.length + 1) })
  const rightRuleSubscriptionCount = rightRule === undefined
    ? 0
    : ruleSubscriptions.filter(subscription => subscription.ruleId === rightRule.id).length
  const defaultRuleName = rightRule === undefined
    ? ''
    : t('ruleSubscriptionDefaultName', { name: rightRule.name, count: String(rightRuleSubscriptionCount + 1) })
  return (
    <ViewShell t={t} pending={busy} failure={failure}>
      <div className={css.eventsSplit} data-daybreak-sentinel-panel data-conversation-composer-overlay="">
        <section className={css.eventColumn}>
          <header className={css.columnHeader}>
            <h2 className={css.columnTitle}>{t('subscribedEventsTitle')}</h2>
            {rows.length === 0 ? null : <span className={css.columnCount}>{rows.length}</span>}
          </header>
          <div className={css.columnBody}>
            {activeLeft === undefined ? (
              <SubscriptionList t={t} rows={rows} onSelect={setLeftSelection} />
            ) : null}
            {activeLeft?.kind === 'turn' && leftTurn !== undefined ? (
              <TurnEventPanel
                key={leftTurn.id}
                t={t}
                subscription={leftTurn}
                defaultName={defaultTurnName}
                members={members}
                busy={busy}
                onCreate={onTurnCreate ?? (() => undefined)}
                onUpdate={onTurnUpdate ?? (() => undefined)}
                onUnsubscribe={onTurnUnsubscribe ?? (() => false)}
                onPause={onTurnPause ?? (() => false)}
                onDone={(record) => { setLeftSelection(record === undefined ? undefined : { kind: 'turn', subscriptionId: record.id }) }}
              />
            ) : null}
            {activeLeft?.kind === 'rule' && leftRuleSubscription !== undefined ? (
              (() => {
                const definition = rules.find(rule => rule.id === leftRuleSubscription.ruleId)
                return definition === undefined ? null : (
                  <RuleSubscriptionPanel
                    key={leftRuleSubscription.id}
                    t={t}
                    rule={definition}
                    subscription={leftRuleSubscription}
                    defaultName={leftRuleSubscription.name}
                    busy={busy}
                    onCreate={onRuleSubscriptionCreate}
                    onUpdate={onRuleSubscriptionUpdate}
                    onDelete={onRuleSubscriptionDelete}
                    onPause={onRuleSubscriptionPause}
                    onDone={(record) => {
                      setLeftSelection(record === undefined ? undefined : { kind: 'rule', subscriptionId: record.id })
                    }}
                  />
                )
              })()
            ) : null}
            {activeLeft?.kind === 'context' && leftContext !== undefined ? (
              <ContextSubscriptionPanel
                key={leftContextSubscription?.id ?? leftContext.kind}
                t={t}
                entry={leftContext}
                subscription={leftContextSubscription}
                busy={busy}
                onCreate={onContextSubscriptionCreate}
                onUpdate={onContextSubscriptionUpdate}
                onDelete={onContextSubscriptionDelete}
                onPause={onContextSubscriptionPause}
                onDone={() => { setLeftSelection(undefined) }}
              />
            ) : null}
          </div>
        </section>
        <section className={css.eventColumn}>
          <header className={css.columnHeader}>
            <h2 className={css.columnTitle}>{t('newEventPanelTitle')}</h2>
          </header>
          <div className={css.columnBody}>
            {activeRight.kind === 'list' ? (
              <NewEventPanel
                t={t}
                contexts={contexts}
                rules={rules}
                onSelect={setRightSelection}
              />
            ) : null}
            {activeRight.kind === 'create-rule' ? (
              <CreateRulePanel
                t={t}
                busy={busy}
                onCreate={onRuleCreate}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'edit-rule' && rightRule !== undefined ? (
              <RuleDefinitionPanel
                key={rightRule.id}
                t={t}
                rule={rightRule}
                busy={busy}
                ruleResult={ruleResult}
                onUpdate={onRuleUpdate}
                onTest={onRuleTest}
                onPause={onRulePause}
                onCancel={onRuleCancel}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'turn-new' ? (
              <TurnEventPanel
                key="turn-new"
                t={t}
                defaultName={defaultTurnName}
                members={members}
                busy={busy}
                onCreate={onTurnCreate ?? (() => undefined)}
                onUpdate={onTurnUpdate ?? (() => undefined)}
                onUnsubscribe={onTurnUnsubscribe ?? (() => false)}
                onPause={onTurnPause ?? (() => false)}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'rule-new' && rightRule !== undefined ? (
              <RuleSubscriptionPanel
                key={`rule-new:${rightRule.id}`}
                t={t}
                rule={rightRule}
                defaultName={defaultRuleName}
                busy={busy}
                onCreate={onRuleSubscriptionCreate}
                onUpdate={onRuleSubscriptionUpdate}
                onDelete={onRuleSubscriptionDelete}
                onPause={onRuleSubscriptionPause}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'context-new' && rightContext !== undefined ? (
              <ContextSubscriptionPanel
                key={`new:${rightContext.kind}`}
                t={t}
                entry={rightContext}
                busy={busy}
                onCreate={onContextSubscriptionCreate}
                onUpdate={onContextSubscriptionUpdate}
                onDelete={onContextSubscriptionDelete}
                onPause={onContextSubscriptionPause}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'settings' ? (
              <EventSettingsPanel
                t={t}
                busy={busy}
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
          </div>
        </section>
      </div>
    </ViewShell>
  )
}

/** Props of the 定时 view. */
export interface TimersViewProps extends ViewShellProps {
  readonly snapshot: TimerSnapshot
  readonly onCreateTimer: (draft: TimerDraft) => void
  readonly onUpdateTimer: (id: string, draft: TimerDraft) => void
  readonly onPauseTimer: (id: string, paused: boolean) => void
  readonly onCancelTimer: (id: string) => void
  readonly onCreatePreset: (draft: TimerDraft) => void
  readonly onUpdatePreset: (presetId: string, draft: TimerDraft) => void
  readonly onAdoptPreset: (presetId: string) => void
  readonly onDeletePreset: (presetId: string) => void
  readonly onCreateAbsence: (draft: AbsenceDraft) => void
  readonly onUpdateAbsence: (id: string, draft: AbsenceDraft) => void
  readonly onCancelAbsence: (id: string) => void
  readonly onCleanup: (filter: import('../types.ts').CleanupFilter) => void
}

function timerTitle(t: T, timer: TimerInstance): string {
  return `${timer.name}${timer.enabled ? '' : t('disabledSuffix')}`
}

/** One item opened in the left timer-editing column. Presets are templates, not scheduled timers. */
type TimerLeftSelection =
  | { readonly kind: 'timer'; readonly id: string }
  | { readonly kind: 'absence'; readonly id: string }

/** One destination opened in the right timer-creation column. */
type TimerRightSelection =
  | { readonly kind: 'list' }
  | { readonly kind: 'timer-new' }
  | { readonly kind: 'preset-new' }
  | { readonly kind: 'preset'; readonly id: string }
  | { readonly kind: 'absence-new' }
  | { readonly kind: 'settings' }

/** One row of the left timer list. */
interface TimerListRow {
  readonly key: string
  readonly selection: TimerLeftSelection
  readonly title: string
  readonly meta: string
}

/** The right column's creation menu. */
function TimerCreateList({
  t, presets, onSelect,
}: {
  readonly t: T
  readonly presets: readonly TimerPreset[]
  readonly onSelect: (selection: TimerRightSelection) => void
}): ReactNode {
  return (
    <div className={css.eventsListPanel}>
      <p className={css.panelHint}>{t('newTimerPanelHint')}</p>
      <button type="button" className={css.createEventRow} onClick={() => { onSelect({ kind: 'preset-new' }) }}>
        <span className={css.createEventIcon} aria-hidden="true">+</span>
        <span className={css.createEventBody}>
          <span className={css.createEventTitle}>{t('presetCreateCardTitle')}</span>
          <span className={css.createEventHint}>{t('presetCreateCardHint')}</span>
        </span>
        <span className={css.eventTypeChevron} aria-hidden="true">›</span>
      </button>
      <section className={css.existingSection}>
        <h3 className={css.existingTitle}>{t('moreCreateTitle')}</h3>
        <ul className={css.eventTypeList}>
          <li>
            <button type="button" className={css.eventTypeRow} onClick={() => { onSelect({ kind: 'timer-new' }) }}>
              <span className={css.eventTypeBody}>
                <span className={css.eventTypeTitleRow}>
                  <span className={css.eventTypeTitle}>{t('timerCreateCardTitle')}</span>
                </span>
                <span className={css.eventTypeDesc}>{t('timerCreateCardHint')}</span>
              </span>
              <span className={css.eventTypeChevron} aria-hidden="true">›</span>
            </button>
          </li>
          <li>
            <button type="button" className={css.eventTypeRow} onClick={() => { onSelect({ kind: 'absence-new' }) }}>
              <span className={css.eventTypeBody}>
                <span className={css.eventTypeTitleRow}>
                  <span className={css.eventTypeTitle}>{t('absenceCreateCardTitle')}</span>
                </span>
                <span className={css.eventTypeDesc}>{t('absenceCreateCardHint')}</span>
              </span>
              <span className={css.eventTypeChevron} aria-hidden="true">›</span>
            </button>
          </li>
        </ul>
      </section>
      {presets.length === 0 ? null : (
        <section className={css.existingSection}>
          <h3 className={css.existingTitle}>{t('existingPresetsTitle')}</h3>
          <ul className={css.eventTypeList}>
            {presets.map(preset => (
              <li key={preset.id}>
                <button type="button" className={css.eventTypeRow} onClick={() => { onSelect({ kind: 'preset', id: preset.id }) }}>
                  <span className={css.eventTypeBody}>
                    <span className={css.eventTypeTitleRow}>
                      <span className={css.eventTypeTitle}>{preset.name}</span>
                      <span className={css.eventTypeDesc}>{scheduleText(t, preset.schedule)}</span>
                    </span>
                    <span className={css.eventTypeDesc}>{preset.content}</span>
                  </span>
                  <span className={css.eventTypeChevron} aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className={css.existingSection}>
        <h3 className={css.existingTitle}>{t('manageTitle')}</h3>
        <ul className={css.eventTypeList}>
          <li>
            <button type="button" className={css.eventTypeRow} onClick={() => { onSelect({ kind: 'settings' }) }}>
              <span className={css.eventTypeBody}>
                <span className={css.eventTypeTitleRow}>
                  <span className={css.eventTypeTitle}>{t('cleanupTitle')}</span>
                </span>
                <span className={css.eventTypeDesc}>{t('cleanupHint')}</span>
              </span>
              <span className={css.eventTypeChevron} aria-hidden="true">›</span>
            </button>
          </li>
        </ul>
      </section>
    </div>
  )
}

/** The left column's existing scheduled-item list. */
function TimerScheduleList({
  t, rows, onSelect,
}: {
  readonly t: T
  readonly rows: readonly TimerListRow[]
  readonly onSelect: (selection: TimerLeftSelection) => void
}): ReactNode {
  if (rows.length === 0) {
    return (
      <div className={css.eventsListPanel}>
        <div className={css.columnEmpty}>
          <h3 className={css.columnEmptyTitle}>{t('noTimersTitle')}</h3>
          <p className={css.columnEmptyHint}>{t('noTimersHint')}</p>
        </div>
      </div>
    )
  }
  return (
    <div className={css.eventsListPanel}>
      <p className={css.panelHint}>{t('timerListHint')}</p>
      <ul className={css.subscriptionList}>
        {rows.map(row => (
          <li key={row.key}>
            <button type="button" className={css.subscriptionRow} onClick={() => { onSelect(row.selection) }}>
              <span className={css.eventNavMarker} aria-hidden="true">
                <span className={css.eventNavDot} />
              </span>
              <span className={css.eventNavBody}>
                <span className={css.eventNavLabel}>{row.title}</span>
                <span className={css.eventNavMeta}>{row.meta}</span>
              </span>
              <span className={css.eventTypeChevron} aria-hidden="true">›</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Create/edit one timer in either column. */
function TimerPanel({
  t, timer, busy, onCreate, onUpdate, onPause, onCancel, onDone,
}: {
  readonly t: T
  readonly timer?: TimerInstance | undefined
  readonly busy: boolean
  readonly onCreate: (draft: TimerDraft) => void
  readonly onUpdate: (id: string, draft: TimerDraft) => void
  readonly onPause: (id: string, paused: boolean) => void
  readonly onCancel: (id: string) => void
  readonly onDone: () => void
}): ReactNode {
  const formId = useId()
  const submit = (draft: TimerDraft): void => {
    if (timer === undefined) onCreate(draft)
    else onUpdate(timer.id, draft)
    onDone()
  }
  return (
    <EventDetailShell
      t={t}
      title={timer?.name ?? t('timerCreateTitle')}
      subtitle={timer === undefined ? t('timerPanelHint') : scheduleText(t, timer.schedule)}
      badges={timer === undefined ? undefined : (
        <>
          <span className={timer.enabled ? css.badgeOk : css.badgeMuted}>
            {timer.enabled ? t('ruleEnabled') : t('rulePaused')}
          </span>
          <span className={css.badgeMuted}>
            {timer.nextDueAt === null ? t('timerFinished') : t('timerNextDue', { time: new Date(timer.nextDueAt).toISOString() })}
          </span>
          <span className={css.badgeMuted}>{t('ruleFireCount', { count: String(timer.firedCount) })}</span>
        </>
      )}
      onBack={onDone}
      footer={(
        <>
          <div className={css.footerActions}>
            {timer === undefined ? null : (
              <>
                <button type="button" className={css.footerButton} disabled={busy} onClick={() => { onPause(timer.id, timer.enabled) }}>
                  {timer.enabled ? t('timerPause') : t('timerResume')}
                </button>
                <button type="button" className={css.footerButton} disabled={busy} onClick={() => { onCancel(timer.id); onDone() }}>
                  {t('timerCancel')}
                </button>
              </>
            )}
          </div>
          <div className={css.footerPrimary}>
            <button type="submit" form={formId} className={css.primaryButton} disabled={busy}>
              {timer === undefined ? t('timerCreate') : t('save')}
            </button>
          </div>
        </>
      )}
    >
      <TimerForm
        t={t}
        formId={formId}
        hideActions
        withName
        initial={timer === undefined ? undefined : timerFormInitial(timer)}
        onSubmit={submit}
      />
    </EventDetailShell>
  )
}

/** Create/edit one timer preset in either column. */
function PresetPanel({
  t, preset, busy, onCreate, onUpdate, onAdopt, onDelete, onDone,
}: {
  readonly t: T
  readonly preset?: TimerPreset | undefined
  readonly busy: boolean
  readonly onCreate: (draft: TimerDraft) => void
  readonly onUpdate: (id: string, draft: TimerDraft) => void
  readonly onAdopt: (id: string) => void
  readonly onDelete: (id: string) => void
  readonly onDone: () => void
}): ReactNode {
  const formId = useId()
  const submit = (draft: TimerDraft): void => {
    if (preset === undefined) onCreate(draft)
    else onUpdate(preset.id, draft)
    onDone()
  }
  return (
    <EventDetailShell
      t={t}
      title={preset?.name ?? t('presetCreateTitle')}
      subtitle={preset === undefined ? t('presetPanelHint') : scheduleText(t, preset.schedule)}
      badges={preset === undefined ? undefined : <span className={css.badgeMuted}>{t('presetTypeLabel')}</span>}
      onBack={onDone}
      footer={(
        <>
          <div className={css.footerActions}>
            {preset === undefined ? null : (
              <>
                <button type="button" className={css.footerButton} disabled={busy} onClick={() => { onAdopt(preset.id); onDone() }}>
                  {t('presetAdopt')}
                </button>
                <button type="button" className={css.footerButton} disabled={busy} onClick={() => { onDelete(preset.id); onDone() }}>
                  {t('presetDelete')}
                </button>
              </>
            )}
          </div>
          <div className={css.footerPrimary}>
            <button type="submit" form={formId} className={css.primaryButton} disabled={busy}>
              {preset === undefined ? t('presetCreate') : t('save')}
            </button>
          </div>
        </>
      )}
    >
      <TimerForm
        t={t}
        formId={formId}
        hideActions
        withName
        withTarget={false}
        initial={preset === undefined ? undefined : presetFormInitial(preset)}
        onSubmit={submit}
      />
    </EventDetailShell>
  )
}

/** Create/edit one absence reminder in either column. */
function AbsencePanel({
  t, absence, busy, onCreate, onUpdate, onCancel, onDone,
}: {
  readonly t: T
  readonly absence?: AbsenceTimer | undefined
  readonly busy: boolean
  readonly onCreate: (draft: AbsenceDraft) => void
  readonly onUpdate: (id: string, draft: AbsenceDraft) => void
  readonly onCancel: (id: string) => void
  readonly onDone: () => void
}): ReactNode {
  const formId = useId()
  const submit = (draft: AbsenceDraft): void => {
    if (absence === undefined) onCreate(draft)
    else onUpdate(absence.id, draft)
    onDone()
  }
  return (
    <EventDetailShell
      t={t}
      title={absence?.name ?? t('absenceCreateTitle')}
      subtitle={absence === undefined ? t('absencePanelHint') : `${absence.kinds.join(' / ')} · ${String(Math.round(absence.quietMs / 1000))}s`}
      badges={absence === undefined ? undefined : (
        <>
          <span className={absence.fired ? css.badgeError : css.badgeMuted}>
            {absence.fired ? t('absenceFired') : t('absenceArmed')}
          </span>
          <span className={css.badgeMuted}>{t('absenceLastSeen', { time: new Date(absence.lastSeenAt).toISOString() })}</span>
        </>
      )}
      onBack={onDone}
      footer={(
        <>
          <div className={css.footerActions}>
            {absence === undefined ? null : (
              <button type="button" className={css.footerButton} disabled={busy} onClick={() => { onCancel(absence.id); onDone() }}>
                {t('absenceCancel')}
              </button>
            )}
          </div>
          <div className={css.footerPrimary}>
            <button type="submit" form={formId} className={css.primaryButton} disabled={busy}>
              {absence === undefined ? t('absenceCreate') : t('save')}
            </button>
          </div>
        </>
      )}
    >
      <AbsenceForm t={t} formId={formId} hideActions initial={absence} onSubmit={submit} />
    </EventDetailShell>
  )
}

/** Bulk cleanup, shown in the timer view's management column. */
function TimerCleanupPanel({
  t, busy, onCleanup, onDone,
}: {
  readonly t: T
  readonly busy: boolean
  readonly onCleanup: (filter: import('../types.ts').CleanupFilter) => void
  readonly onDone: () => void
}): ReactNode {
  const [cleanupName, setCleanupName] = useState('')
  const [cleanupTag, setCleanupTag] = useState('')
  const [cleanupKinds, setCleanupKinds] = useState<readonly CleanupKind[]>(['timer', 'preset', 'absence', 'rule'])
  const [cleanupConfirm, setCleanupConfirm] = useState(false)
  return (
    <EventDetailShell
      t={t}
      title={t('cleanupTitle')}
      subtitle={t('cleanupHint')}
      onBack={onDone}
      footer={(
        <div className={css.footerPrimary}>
          <button type="button" className={css.primaryButton} onClick={onDone}>{t('eventBack')}</button>
        </div>
      )}
    >
      <section className={css.formSection}>
        <h3 className={css.formSectionTitle}>{t('cleanupTitle')}</h3>
        <p className={css.hint}>{t('cleanupHint')}</p>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor="timer-cleanup-name">{t('cleanupName')}</label>
          <input id="timer-cleanup-name" className={css.input} value={cleanupName} onChange={(event) => { setCleanupName(event.currentTarget.value) }} />
        </div>
        <div className={css.field}>
          <label className={css.fieldLabel} htmlFor="timer-cleanup-tag">{t('cleanupTag')}</label>
          <input id="timer-cleanup-tag" className={css.input} value={cleanupTag} onChange={(event) => { setCleanupTag(event.currentTarget.value) }} />
        </div>
        <div className={css.inline}>
          {(['timer', 'preset', 'absence', 'rule'] as const).map(kind => (
            <label key={kind} className={css.inlineLabel}>
              <input
                type="checkbox"
                checked={cleanupKinds.includes(kind)}
                onChange={(event) => {
                  setCleanupKinds(current => event.currentTarget.checked
                    ? [...current, kind]
                    : current.filter(entry => entry !== kind))
                }}
              />
              {kind}
            </label>
          ))}
        </div>
        <div className={css.formActions}>
          <button
            type="button"
            className={css.secondary}
            disabled={busy || (cleanupName.trim() === '' && cleanupTag.trim() === '')}
            onClick={() => {
              if (!cleanupConfirm) { setCleanupConfirm(true); return }
              setCleanupConfirm(false)
              onCleanup({
                kinds: cleanupKinds,
                ...(cleanupName.trim() === '' ? {} : { name: cleanupName.trim() }),
                ...(cleanupTag.trim() === '' ? {} : { tag: cleanupTag.trim() }),
              })
            }}
          >{cleanupConfirm ? t('cleanupConfirm') : t('cleanupRun')}</button>
          <button
            type="button"
            className={css.secondary}
            disabled={busy}
            onClick={() => {
              if (!cleanupConfirm) { setCleanupConfirm(true); return }
              setCleanupConfirm(false)
              onCleanup({ testData: true, kinds: cleanupKinds })
            }}
          >{cleanupConfirm ? t('cleanupConfirm') : t('cleanupTestData')}</button>
        </div>
      </section>
    </EventDetailShell>
  )
}

/** Render the 定时 view as two independent columns: left edits, right creates. */
export function TimersView({
  t, pending, failure, snapshot, onCreateTimer, onUpdateTimer, onPauseTimer, onCancelTimer,
  onCreatePreset, onUpdatePreset, onAdoptPreset, onDeletePreset, onCreateAbsence, onUpdateAbsence, onCancelAbsence,
  onCleanup,
}: TimersViewProps): ReactNode {
  const [leftSelection, setLeftSelection] = useState<TimerLeftSelection | undefined>(undefined)
  const [rightSelection, setRightSelection] = useState<TimerRightSelection>({ kind: 'list' })
  const rows: TimerListRow[] = []
  for (const timer of snapshot.timers) {
    rows.push({
      key: `timer:${timer.id}`,
      selection: { kind: 'timer', id: timer.id },
      title: timerTitle(t, timer),
      meta: `${t('timerTypeLabel')} · ${scheduleText(t, timer.schedule)}${timer.nextDueAt === null
        ? ` · ${t('timerFinished')}`
        : ` · ${t('timerNextDue', { time: new Date(timer.nextDueAt).toISOString() })}`}`,
    })
  }
  for (const absence of snapshot.absences) {
    rows.push({
      key: `absence:${absence.id}`,
      selection: { kind: 'absence', id: absence.id },
      title: absence.name ?? absence.kinds.join(' / '),
      meta: `${t('absenceTypeLabel')} · ${absence.fired ? t('absenceFired') : t('absenceArmed')} · ${String(Math.round(absence.quietMs / 1000))}s`,
    })
  }
  const activeLeft = leftSelection === undefined ? undefined : (
    leftSelection.kind === 'timer' && snapshot.timers.some(timer => timer.id === leftSelection.id)
      ? leftSelection
      : leftSelection.kind === 'absence' && snapshot.absences.some(absence => absence.id === leftSelection.id)
        ? leftSelection
        : undefined
  )
  const activeRight = rightSelection
  const selectedTimer = activeLeft?.kind === 'timer'
    ? snapshot.timers.find(timer => timer.id === activeLeft.id)
    : undefined
  const selectedAbsence = activeLeft?.kind === 'absence'
    ? snapshot.absences.find(absence => absence.id === activeLeft.id)
    : undefined
  const selectedRightPreset = activeRight.kind === 'preset'
    ? snapshot.presets.find(preset => preset.id === activeRight.id)
    : undefined
  return (
    <ViewShell t={t} pending={pending} failure={failure}>
      <div className={css.eventsSplit} data-daybreak-sentinel-panel data-conversation-composer-overlay="">
        <section className={css.eventColumn} data-timers-column="scheduled">
          <header className={css.columnHeader}>
            <h2 className={css.columnTitle}>{t('scheduledTimersTitle')}</h2>
            {rows.length === 0 ? null : <span className={css.columnCount}>{rows.length}</span>}
          </header>
          <div className={css.columnBody}>
            {activeLeft === undefined ? (
              <TimerScheduleList t={t} rows={rows} onSelect={setLeftSelection} />
            ) : null}
            {activeLeft?.kind === 'timer' && selectedTimer !== undefined ? (
              <TimerPanel
                key={selectedTimer.id}
                t={t}
                timer={selectedTimer}
                busy={pending}
                onCreate={onCreateTimer}
                onUpdate={onUpdateTimer}
                onPause={onPauseTimer}
                onCancel={onCancelTimer}
                onDone={() => { setLeftSelection(undefined) }}
              />
            ) : null}
            {activeLeft?.kind === 'absence' && selectedAbsence !== undefined ? (
              <AbsencePanel
                key={selectedAbsence.id}
                t={t}
                absence={selectedAbsence}
                busy={pending}
                onCreate={onCreateAbsence}
                onUpdate={onUpdateAbsence}
                onCancel={onCancelAbsence}
                onDone={() => { setLeftSelection(undefined) }}
              />
            ) : null}
          </div>
        </section>
        <section className={css.eventColumn} data-timers-column="create">
          <header className={css.columnHeader}>
            <h2 className={css.columnTitle}>{t('newTimerPanelTitle')}</h2>
          </header>
          <div className={css.columnBody}>
            {activeRight.kind === 'list' ? (
              <TimerCreateList t={t} presets={snapshot.presets} onSelect={setRightSelection} />
            ) : null}
            {activeRight.kind === 'timer-new' ? (
              <TimerPanel
                t={t}
                busy={pending}
                onCreate={onCreateTimer}
                onUpdate={onUpdateTimer}
                onPause={onPauseTimer}
                onCancel={onCancelTimer}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'preset-new' ? (
              <PresetPanel
                t={t}
                busy={pending}
                onCreate={onCreatePreset}
                onUpdate={onUpdatePreset}
                onAdopt={onAdoptPreset}
                onDelete={onDeletePreset}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'preset' && selectedRightPreset !== undefined ? (
              <PresetPanel
                key={selectedRightPreset.id}
                t={t}
                preset={selectedRightPreset}
                busy={pending}
                onCreate={onCreatePreset}
                onUpdate={onUpdatePreset}
                onAdopt={onAdoptPreset}
                onDelete={onDeletePreset}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'absence-new' ? (
              <AbsencePanel
                t={t}
                busy={pending}
                onCreate={onCreateAbsence}
                onUpdate={onUpdateAbsence}
                onCancel={onCancelAbsence}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
            {activeRight.kind === 'settings' ? (
              <TimerCleanupPanel
                t={t}
                busy={pending}
                onCleanup={onCleanup}
                onDone={() => { setRightSelection({ kind: 'list' }) }}
              />
            ) : null}
          </div>
        </section>
      </div>
    </ViewShell>
  )
}
