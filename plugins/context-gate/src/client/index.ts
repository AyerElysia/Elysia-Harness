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
 * @module @elysia/context-gate/client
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
import { createContextGateApi, createGroupApi, type GroupApi } from './api.ts'
import { NS, en, zh, type ContextGateLocaleKey } from './locales.ts'
import { ContextGatePage, type ContextGatePageInjected } from './ContextGatePage.tsx'
import type { PanelTab } from './ContextGateView.tsx'
import { GroupPage, GroupPicker, GroupTracker } from './GroupPage.tsx'
import { SessionGroupIcon } from './SessionGroupIcon.tsx'
import { groupedSession } from './session-state.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Context gate views copy. */
    contextGate: ContextGateLocaleKey
  }
}

/** Services this plugin needs; all of them exist in the Web shell. */
export const inject = ['slots', 'locale', 'connection']

/** One top-level view the context gate contributes. */
export interface ContextView {
  readonly id: string
  readonly tab: PanelTab
  readonly label: 'tabEvents' | 'tabTimers' | 'tabLog'
  readonly order: number
}

/** The three root views and their documented strip order (22 / 23 / 24). */
export const CONTEXT_VIEWS: readonly ContextView[] = [
  { id: 'context-gate-events', tab: 'events', label: 'tabEvents', order: 22 },
  { id: 'context-gate-timers', tab: 'timers', label: 'tabTimers', order: 23 },
  { id: 'context-gate-log', tab: 'log', label: 'tabLog', order: 24 },
]

/**
 * Register the dictionaries and the three session-scoped views; every
 * registration belongs to this plugin's fiber and leaves with it.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const { rpc } = ctx.get('connection') as ConnectionHandle
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'context-gate: dictionaries')
  const t = ctx.locale.bind(NS)
  const groupApi = createGroupApi(rpc)
  const panelId = 'session-groups' as MainPanelId

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: panelId,
    locale: NS,
    inject: (): { readonly api: GroupApi } => ({ api: groupApi }),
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
    id: 'context-gate-session-tracker',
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
    id: 'context-gate-group-picker',
    order: 40,
    locale: NS,
    inject: (sessionId: SessionId): { readonly api: GroupApi; readonly sessionId: string } => ({
      api: groupApi,
      sessionId,
    }),
  }, GroupPicker))

  // Tabs are a global roster, so Context Gate contributes its three entries only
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
          inject: (sessionId: SessionId): ContextGatePageInjected => ({
            api: createContextGateApi(rpc, sessionId),
            tab: view.tab,
            sessionId,
          }),
        }, ContextGatePage))
      }
    }
    const unsubscribe = groupedSession.subscribe(sync)
    sync()
    return () => {
      unsubscribe()
      for (const dispose of disposers) dispose()
      disposers = []
    }
  }, 'context-gate: grouped views')
}