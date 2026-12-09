/**
 * The three context views for one session: 事件, 定时, and 日志. Each native
 * view loads its Host snapshot and turns a gesture into one Remote write.
 *
 * The session whose Conversation view renders it is the only scope. Nothing
 * here depends on 工具编辑模式 or on tool management, so the views work for any
 * session.
 *
 * @module @elysium/daybreak-sentinel/client/DaybreakSentinelPage
 */
import { useEffect, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  AbsenceDraft, AbsencePatch, ContextEntry, ContextSnapshot, DeliveryMode, EventParameterValues,
  EventSubscriptionDraft, EventSubscriptionPatch, EventSubscriptionRecord, EventRule,
  EventRuleDraft, EventRulePatch, GateSettings, RuleSubscriptionDraft, RuleSubscriptionPatch, RuleSubscriptionRecord,
  TimerDraft, TimerSnapshot, TurnListSnapshot,
} from '../types.ts'
import type {
  TurnSubscriptionDraft, TurnSubscriptionPatch, TurnSubscriptionRecord,
} from '../turn-subscriptions.ts'
import type { DaybreakSentinelApi } from './api.ts'
import { notifyContextChanged, subscribeContextChanged } from './context-events.ts'
import { describeFailure } from './errors.ts'
import {
  DaybreakSentinelFailure, DaybreakSentinelLoading, EventsView, LogView, TimersView, type PanelTab,
} from './DaybreakSentinelView.tsx'
import css from './DaybreakSentinelPage.module.css'

/** Registration-side Remote face used by the views. */
export interface DaybreakSentinelPageInjected {
  /** Host operations the views perform for this session. */
  readonly api: DaybreakSentinelApi
  /** Top-level native tab this page renders. */
  readonly tab: PanelTab
  /** Session the snapshot belongs to. */
  readonly sessionId: string
}

/** Full component props assembled by the conversation view renderer. */
export type DaybreakSentinelPageProps = PropsRuntime<'conversation.view'>
  & PropsLocale<'daybreakSentinel'>
  & InjectFace<DaybreakSentinelPageInjected>

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly snapshot: ContextSnapshot }

/**
 * Build the partial rule change for an edit. The delivery path travels with
 * every other configured field, so saving an untouched edit keeps the rule's
 * configured path instead of resetting it to direct.
 * @param rule - the submitted draft.
 * @param previous - the stored rule, used to clear a removed script.
 * @returns the patch sent to the Host.
 */
export function rulePatch(rule: EventRuleDraft, previous: EventRule): EventRulePatch {
  return {
    name: rule.name,
    trigger: rule.trigger,
    where: rule.where ?? [],
    contentTemplate: rule.contentTemplate,
    ...(rule.script === undefined
      ? (previous.script === undefined ? {} : { script: null })
      : { script: rule.script }),
    ...(rule.wake === undefined ? {} : { wake: rule.wake }),
    ...(rule.delivery === undefined ? {} : { delivery: rule.delivery }),
    ...(rule.maxFires === undefined ? {} : { maxFires: rule.maxFires }),
    ...(rule.autoDelete === undefined ? {} : { autoDelete: rule.autoDelete }),
    ...(rule.autoSubscribe === undefined ? {} : { autoSubscribe: rule.autoSubscribe }),
    ...(rule.tag === undefined ? {} : { tag: rule.tag }),
    ...(rule.webhookSecret === undefined ? {} : { webhookSecret: rule.webhookSecret }),
  }
}

/**
 * Build the partial absence change for an edit. Like rules, the delivery path
 * is part of the patch so an untouched save preserves it.
 * @param draftAbsence - the submitted draft.
 * @returns the patch sent to the Host.
 */
export function absencePatch(draftAbsence: AbsenceDraft): AbsencePatch {
  return {
    ...(draftAbsence.name === undefined ? {} : { name: draftAbsence.name }),
    kinds: draftAbsence.kinds,
    quietMs: draftAbsence.quietMs,
    ...(draftAbsence.tag === undefined ? {} : { tag: draftAbsence.tag }),
    ...(draftAbsence.maxFires === undefined ? {} : { maxFires: draftAbsence.maxFires }),
    ...(draftAbsence.autoDelete === undefined ? {} : { autoDelete: draftAbsence.autoDelete }),
    ...(draftAbsence.delivery === undefined ? {} : { delivery: draftAbsence.delivery }),
  }
}

/** Render one context view for the current session. */
export function DaybreakSentinelPage({ api, t, tab, sessionId }: DaybreakSentinelPageProps): ReactNode {
  const [request, setRequest] = useState(0)
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [timers, setTimers] = useState<TimerSnapshot | undefined>(undefined)
  const [eventSettings, setEventSettings] = useState<GateSettings | undefined>(undefined)
  const [turnList, setTurnList] = useState<TurnListSnapshot | undefined>(undefined)
  const [draft, setDraft] = useState<Readonly<Record<string, boolean>>>({})
  const [pendingKind, setPendingKind] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const [ruleResult, setRuleResult] = useState<{ readonly id: string; readonly detail: string } | undefined>(undefined)

  useEffect(() => {
    let current = true
    const controller = new AbortController()
    setLoad(previous => previous.status === 'ready' ? previous : { status: 'loading' })
    void api.list(controller.signal).then(
      (snapshot) => {
        if (!current) return
        setLoad({ status: 'ready', snapshot })
      },
      () => {
        if (current) setLoad({ status: 'error' })
      },
    )
    if (tab === 'timers') {
      void api.timers(controller.signal).then(
        (snapshot) => { if (current) setTimers(snapshot) },
        (error: unknown) => { if (current) setFailure(describeFailure(error, t)) },
      )
    }
    if (tab === 'events') {
      void api.turnList(controller.signal).then(
        (snapshot) => { if (current) setTurnList(snapshot) },
        (error: unknown) => { if (current) setFailure(describeFailure(error, t)) },
      )
      void api.settings(controller.signal).then(
        (snapshot) => { if (current) setEventSettings(snapshot) },
        (error: unknown) => { if (current) setFailure(describeFailure(error, t)) },
      )
    }
    return () => {
      current = false
      controller.abort()
    }
  }, [api, request, tab, t])

  // Subscription, timer, and rule changes are visible to the other views
  // through the browser event channel; refreshing on that event and on page
  // visibility keeps open views consistent without polling.
  useEffect(() => {
    const refresh = (): void => {
      if (document.visibilityState === 'visible') setRequest(value => value + 1)
    }
    const disposeChanges = subscribeContextChanged(refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposeChanges()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  // Drop a draft entry once the snapshot the Host returns agrees with it.
  useEffect(() => {
    if (load.status !== 'ready') return
    const contexts = load.snapshot.contexts
    setDraft((current) => {
      let changed = false
      const next: Record<string, boolean> = { ...current }
      for (const [kind, wanted] of Object.entries(current)) {
        const entry = contexts.find(candidate => candidate.kind === kind)
        if (entry !== undefined && (entry.enabledBy[sessionId] ?? false) === wanted) {
          delete next[kind]
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [load, sessionId])

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    setPending(true)
    setFailure(undefined)
    try {
      await action()
      notifyContextChanged()
      setRequest(current => current + 1)
      return true
    } catch (error: unknown) {
      setFailure(describeFailure(error, t))
      setRequest(current => current + 1)
      return false
    } finally {
      setPending(false)
    }
  }

  const toggle = async (entry: ContextEntry, enabled: boolean): Promise<boolean> => {
    if (pendingKind !== undefined) return false
    setDraft(current => ({ ...current, [entry.kind]: enabled }))
    setPendingKind(entry.kind)
    setFailure(undefined)
    try {
      await api.setContext(entry.kind, enabled, new AbortController().signal)
      setPendingKind(undefined)
      notifyContextChanged()
      setRequest(value => value + 1)
      return true
    } catch (error: unknown) {
      setPendingKind(undefined)
      setDraft((current) => {
        const next = { ...current }
        delete next[entry.kind]
        return next
      })
      setFailure(describeFailure(error, t))
      setRequest(value => value + 1)
      return false
    }
  }

  const saveParams = async (kind: string, params: EventParameterValues): Promise<boolean> => {
    return await run(() => api.setSubscriptionParams(kind, params, new AbortController().signal))
  }

  const saveDelivery = async (kind: string, delivery: DeliveryMode): Promise<boolean> => {
    return await run(() => api.setSubscriptionDelivery(kind, delivery, new AbortController().signal))
  }

  const createContextSubscription = async (draft: EventSubscriptionDraft): Promise<EventSubscriptionRecord | undefined> => {
    let created: EventSubscriptionRecord | undefined
    if (await run(async () => { created = await api.contextSubscriptionCreate(draft, new AbortController().signal) })) return created
    return undefined
  }

  const updateContextSubscription = async (id: string, patch: EventSubscriptionPatch): Promise<EventSubscriptionRecord | undefined> => {
    let updated: EventSubscriptionRecord | undefined
    if (await run(async () => { updated = await api.contextSubscriptionUpdate(id, patch, new AbortController().signal) })) return updated
    return undefined
  }

  const deleteContextSubscription = async (id: string): Promise<boolean> => {
    return await run(() => api.contextSubscriptionDelete(id, new AbortController().signal))
  }

  const pauseContextSubscription = async (id: string, enabled: boolean): Promise<boolean> => {
    return await run(() => api.contextSubscriptionPause(id, enabled, new AbortController().signal))
  }

  const subscribeFuture = async (kind: string, params: EventParameterValues): Promise<boolean> => {
    return await run(() => api.subscribeFuture(kind, params, new AbortController().signal))
  }

  const createTurnSubscription = async (
    draft: TurnSubscriptionDraft,
  ): Promise<TurnSubscriptionRecord | undefined> => {
    let record: TurnSubscriptionRecord | undefined
    const ok = await run(async () => {
      record = await api.turnSubscriptionCreate(draft, new AbortController().signal)
    })
    return ok ? record : undefined
  }

  const updateTurnSubscription = async (
    id: string,
    patch: TurnSubscriptionPatch,
  ): Promise<TurnSubscriptionRecord | undefined> => {
    let record: TurnSubscriptionRecord | undefined
    const ok = await run(async () => {
      record = await api.turnSubscriptionUpdate(id, patch, new AbortController().signal)
    })
    return ok ? record : undefined
  }

  const unsubscribeTurns = async (subscriptionId: string, sources?: readonly string[]): Promise<boolean> => {
    return await run(() => api.turnUnsubscribe({
      subscriptionId,
      ...(sources === undefined ? {} : { sources }),
    }, new AbortController().signal))
  }

  const pauseTurns = async (subscriptionId: string, enabled: boolean): Promise<boolean> => {
    return await run(() => api.turnPause(subscriptionId, enabled, new AbortController().signal))
  }

  const createRule = async (rule: EventRuleDraft): Promise<EventRule | undefined> => {
    let created: EventRule | undefined
    const ok = await run(async () => {
      created = await api.createRule(rule, new AbortController().signal)
    })
    return ok ? created : undefined
  }

  const createRuleSubscription = async (
    ruleId: string,
    draft: RuleSubscriptionDraft,
  ): Promise<RuleSubscriptionRecord | undefined> => {
    let record: RuleSubscriptionRecord | undefined
    const ok = await run(async () => {
      record = await api.ruleSubscriptionCreate(ruleId, draft, new AbortController().signal)
    })
    return ok ? record : undefined
  }

  const updateRuleSubscription = async (
    id: string,
    patch: RuleSubscriptionPatch,
  ): Promise<RuleSubscriptionRecord | undefined> => {
    let record: RuleSubscriptionRecord | undefined
    const ok = await run(async () => {
      record = await api.ruleSubscriptionUpdate(id, patch, new AbortController().signal)
    })
    return ok ? record : undefined
  }

  const deleteRuleSubscription = async (id: string): Promise<boolean> => {
    return await run(() => api.ruleSubscriptionDelete(id, new AbortController().signal))
  }

  const pauseRuleSubscription = async (id: string, enabled: boolean): Promise<boolean> => {
    return await run(async () => { await api.ruleSubscriptionUpdate(id, { enabled }, new AbortController().signal) })
  }

  const updateRule = async (id: string, rule: EventRuleDraft, previous: EventRule): Promise<boolean> => {
    return await run(() => api.updateRule(id, rulePatch(rule, previous), new AbortController().signal))
  }

  const testRule = (id: string): void => {
    setPending(true)
    setFailure(undefined)
    void api.testRule(id, new AbortController().signal).then(
      (result) => {
        setRuleResult({ id, detail: result.detail })
        setPending(false)
      },
      (error: unknown) => {
        setFailure(describeFailure(error, t))
        setPending(false)
      },
    )
  }

  const pauseRule = async (id: string, paused: boolean): Promise<boolean> => {
    return await run(() => api.pauseRule(id, !paused, new AbortController().signal))
  }

  const cancelRule = async (id: string): Promise<boolean> => {
    return await run(() => api.cancelRule(id, new AbortController().signal))
  }

  const createTimer = (draftTimer: TimerDraft): void => {
    void run(() => api.createTimer(draftTimer, new AbortController().signal))
  }

  const updateTimer = (id: string, draftTimer: TimerDraft): void => {
    void run(() => api.updateTimer(id, draftTimer, new AbortController().signal))
  }

  const pauseTimer = (id: string, paused: boolean): void => {
    void run(() => api.pauseTimer(id, paused, new AbortController().signal))
  }

  const cancelTimer = (id: string): void => {
    void run(() => api.cancelTimer(id, new AbortController().signal))
  }

  const createPreset = (draftTimer: TimerDraft): void => {
    void run(() => api.createTimerPreset(draftTimer, new AbortController().signal))
  }

  const updatePreset = (presetId: string, draftTimer: TimerDraft): void => {
    void run(() => api.updateTimerPreset(presetId, draftTimer, new AbortController().signal))
  }

  const adoptPreset = (presetId: string): void => {
    void run(() => api.adoptTimerPreset(presetId, new AbortController().signal))
  }

  const deletePreset = (presetId: string): void => {
    void run(() => api.deleteTimerPreset(presetId, new AbortController().signal))
  }

  const createAbsence = (draftAbsence: AbsenceDraft): void => {
    void run(() => api.createAbsence(draftAbsence, new AbortController().signal))
  }

  const updateAbsence = (id: string, draftAbsence: AbsenceDraft): void => {
    void run(() => api.updateAbsence(id, absencePatch(draftAbsence), new AbortController().signal))
  }

  const cancelAbsence = (id: string): void => {
    void run(() => api.cancelAbsence(id, new AbortController().signal))
  }

  const updateSettings = (hosts: readonly string[], publishDelivery?: DeliveryMode): void => {
    void run(() => api.updateSettings(hosts, publishDelivery, new AbortController().signal))
  }

  const cleanup = (filter: import('../types.ts').CleanupFilter): void => {
    void run(() => api.cleanup(filter, new AbortController().signal))
  }

  return (
    <div className={css.pageHost} aria-busy={load.status === 'loading' || pendingKind !== undefined || pending}>
      {load.status === 'loading' ? <DaybreakSentinelLoading t={t} /> : null}
      {load.status === 'error' ? (
        <DaybreakSentinelFailure t={t} onRetry={() => { setRequest(value => value + 1) }} />
      ) : null}
      {load.status === 'ready' && tab === 'events' ? (
        <EventsView
          t={t}
          pending={pending}
          failure={failure}
          snapshot={load.snapshot}
          sessionId={sessionId}
          draft={draft}
          pendingKind={pendingKind}
          onToggle={toggle}
          onParams={saveParams}
          onDelivery={saveDelivery}
          onSubscribeFuture={subscribeFuture}
          settings={eventSettings}
          onUpdateSettings={updateSettings}
          onRuleCreate={createRule}
          onRuleUpdate={updateRule}
          onRuleTest={testRule}
          onRulePause={pauseRule}
          onRuleCancel={cancelRule}
          onRuleSubscriptionCreate={createRuleSubscription}
          onRuleSubscriptionUpdate={updateRuleSubscription}
          onRuleSubscriptionDelete={deleteRuleSubscription}
          onRuleSubscriptionPause={pauseRuleSubscription}
          onContextSubscriptionCreate={createContextSubscription}
          onContextSubscriptionUpdate={updateContextSubscription}
          onContextSubscriptionDelete={deleteContextSubscription}
          onContextSubscriptionPause={pauseContextSubscription}
          ruleResult={ruleResult}
          turnList={turnList}
          onTurnCreate={createTurnSubscription}
          onTurnUpdate={updateTurnSubscription}
          onTurnUnsubscribe={unsubscribeTurns}
          onTurnPause={pauseTurns}
        />
      ) : null}
      {load.status === 'ready' && tab === 'log' ? (
        <LogView t={t} pending={pending} failure={failure} snapshot={load.snapshot} />
      ) : null}
      {load.status === 'ready' && tab === 'timers' && timers === undefined ? <DaybreakSentinelLoading t={t} /> : null}
      {load.status === 'ready' && tab === 'timers' && timers !== undefined ? (
        <TimersView
          t={t}
          pending={pending}
          failure={failure}
          snapshot={timers}
          onCreateTimer={createTimer}
          onUpdateTimer={updateTimer}
          onPauseTimer={pauseTimer}
          onCancelTimer={cancelTimer}
          onCreatePreset={createPreset}
          onUpdatePreset={updatePreset}
          onAdoptPreset={adoptPreset}
          onDeletePreset={deletePreset}
          onCreateAbsence={createAbsence}
          onUpdateAbsence={updateAbsence}
          onCancelAbsence={cancelAbsence}
          onCleanup={cleanup}
        />
      ) : null}
    </div>
  )
}