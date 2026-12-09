/**
 * Browser half: three native Conversation views named 事件, 定时, and 日志.
 * They render context subscriptions and parameters, per-session timers and
 * absence reminders, custom-event rules, and the recent injection log.
 *
 * All three views are registered unconditionally: context subscriptions and
 * time events belong to the session, not to the tool face, so they must work
 * whether or not the tool editing mode is on and whether or not any tool
 * plugin is mounted. Their orders complete the documented strip:
 * 工具(20) | 预设(21) | 事件(22) | 定时(23) | 日志(24).
 *
 * @module @elysium/daybreak-sentinel/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { createDaybreakSentinelApi, createGroupApi, createGroupBoardApi, type GroupApi } from './api.ts'
import { NS, en, zh, type DaybreakSentinelLocaleKey } from './locales.ts'
import { DaybreakSentinelPage, type DaybreakSentinelPageInjected } from './DaybreakSentinelPage.tsx'
import type { PanelTab } from './DaybreakSentinelView.tsx'
import { GroupPage, GroupPicker, GroupTracker } from './GroupPage.tsx'
import { SessionGroupIcon } from './SessionGroupIcon.tsx'
import { groupedSession } from './session-state.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Daybreak Sentinel views copy. */
    daybreakSentinel: DaybreakSentinelLocaleKey
  }
}

/** Services this plugin needs; all of them exist in the Web shell. */
export const inject = ['slots', 'locale', 'connection']

/** One top-level view the daybreak sentinel contributes. */
export interface ContextView {
  readonly id: string
  readonly tab: PanelTab
  readonly label: 'tabEvents' | 'tabTimers' | 'tabLog'
  readonly order: number
}

/** The three root views and their documented strip order (22 / 23 / 24). */
export const CONTEXT_VIEWS: readonly ContextView[] = [
  { id: 'daybreak-sentinel-events', tab: 'events', label: 'tabEvents', order: 22 },
  { id: 'daybreak-sentinel-timers', tab: 'timers', label: 'tabTimers', order: 23 },
  { id: 'daybreak-sentinel-log', tab: 'log', label: 'tabLog', order: 24 },
]

/**
 * Register the dictionaries and the three session-scoped views; every
 * registration belongs to this plugin's fiber and leaves with it.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const { rpc } = ctx.get('connection') as ConnectionHandle
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'daybreak-sentinel: dictionaries')
  const t = ctx.locale.bind(NS)
  const groupApi = createGroupApi(rpc)
  const boardApi = createGroupBoardApi(rpc)
  const panelId = 'session-groups' as MainPanelId

  /** Open one session's conversation from the column header. */
  const openSession = (sessionId: string): void => {
    const workspace = ctx.get('uiWorkspace', false) as { openSession?(target: string): void } | undefined
    workspace?.openSession?.(sessionId)
  }

  // Best-effort manage navigation: retain/open the session, activate the
  // DaybreakSentinel target on its Conversation binding, then click the visible tab
  // because the shell's tab selection lives in its own store and is not a
  // public service method. Missing services leave the board fully usable and
  // simply omit the manage buttons.
  const manageSession = (sessionId: string, tab: 'events' | 'timers'): void => {
    const workspace = ctx.get('uiWorkspace', false) as { openSession?(target: string): void } | undefined
    workspace?.openSession?.(sessionId)
    const conversation = ctx.get('uiConversation', false) as {
      binding?(target: string): { activate?(viewId: string): unknown } | undefined
    } | undefined
    try {
      conversation?.binding?.(sessionId)?.activate?.(tab === 'events' ? 'daybreak-sentinel-events' : 'daybreak-sentinel-timers')
    } catch (error: unknown) {
      // A missing conversation binding is not fatal to the board; the session
      // still opens and the user can pick the tab manually.
    }
    const label = tab === 'events' ? t('tabEvents') : t('tabTimers')
    const clickTab = (attempt: number): void => {
      const targetTab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')]
        .find(element => element.textContent?.trim() === label)
      if (targetTab !== undefined) {
        targetTab.click()
        return
      }
      if (attempt < 20) setTimeout(() => { clickTab(attempt + 1) }, 50)
    }
    setTimeout(() => { clickTab(0) }, 0)
  }

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: panelId,
    locale: NS,
    inject: (): {
      readonly api: ReturnType<typeof createGroupBoardApi>
      readonly manageSession: (sessionId: string, tab: 'events' | 'timers') => void
      readonly openSession: (sessionId: string) => void
    } => ({
      api: boardApi,
      manageSession,
      openSession,
    }),
  }, GroupPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: panelId,
    order: 31,
    locale: NS,
    label: () => t('groupsTitle'),
  }, SessionGroupIcon))
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'daybreak-sentinel-session-tracker',
    order: 90,
    locale: NS,
    inject: (sessionId: SessionId): { readonly api: GroupApi; readonly sessionId: string; readonly t: typeof t } => ({
      api: groupApi,
      sessionId,
      t,
    }),
  }, GroupTracker))
  ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
    name: 'conversation.hero.options',
    id: 'daybreak-sentinel-group-picker',
    order: 40,
    locale: NS,
    inject: (sessionId: SessionId): { readonly api: GroupApi; readonly sessionId: string } => ({
      api: groupApi,
      sessionId,
    }),
  }, GroupPicker))

  // Tabs are a global roster, so Daybreak Sentinel contributes its three entries only
  // while the active Session is grouped. An ungrouped Session therefore shows
  // only 对话, exactly as documented.
  ctx.effect(() => {
    let disposers: (() => void)[] = []
    const sync = (): void => {
      if (disposers.length > 0) {
        for (const dispose of disposers) dispose()
        disposers = []
      }
      if (!groupedSession.getSnapshot()) return
      for (const view of CONTEXT_VIEWS) {
        disposers.push(ctx.slots.register({
          name: 'conversation.view',
          id: view.id,
          order: view.order,
          locale: NS,
          label: () => t(view.label),
          inject: (sessionId: SessionId): DaybreakSentinelPageInjected => ({
            api: createDaybreakSentinelApi(rpc, sessionId),
            tab: view.tab,
            sessionId,
          }),
        }, DaybreakSentinelPage))
      }
    }
    const unsubscribe = groupedSession.subscribe(sync)
    sync()
    return () => {
      unsubscribe()
      for (const dispose of disposers) dispose()
      disposers = []
    }
  }, 'daybreak-sentinel: grouped views')
}