/**
 * The new-conversation group picker renders one compact selector: no
 * permanent name field, no hint paragraph, and errors only after a gesture.
 * The menu primitive is replaced with the plain anchor so the assertion stays
 * on this component's markup rather than the shared menu surface.
 */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { GroupApi } from '../../src/client/api.ts'
import type { GroupPickerSnapshot, GroupSnapshot } from '../../src/types.ts'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  Menu: ({ anchor }: { readonly anchor: unknown }) => anchor,
  IconCheckOutlineRegular: () => null,
  IconChevronDownOutlineRegular: () => null,
  IconCloseOutlineRegular: () => null,
  IconPlusOutlineRegular: () => null,
}))

import { GroupPicker, GroupPage } from '../../src/client/GroupPage.tsx'
import { currentSession } from '../../src/client/session-state.ts'
import { zh, type ContextGateLocaleKey } from '../../src/client/locales.ts'
import type { ContextGateTranslate } from '../../src/client/ContextGateView.tsx'

const t = ((key: ContextGateLocaleKey, vars?: Readonly<Record<string, string>>): string => {
  const template = zh[key] ?? key
  if (vars === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match)
}) as ContextGateTranslate

function api(): GroupApi {
  return {
    async groups(): Promise<GroupSnapshot> { return { groups: [], sessionGroup: {} } },
    async picker(): Promise<GroupPickerSnapshot> { return { options: [] } },
    async create(): Promise<GroupSnapshot> { return { groups: [], sessionGroup: {} } },
    async rename(): Promise<GroupSnapshot> { return { groups: [], sessionGroup: {} } },
    async remove(): Promise<GroupSnapshot> { return { groups: [], sessionGroup: {} } },
    async addMember(): Promise<GroupSnapshot> { return { groups: [], sessionGroup: {} } },
    async removeMember(): Promise<GroupSnapshot> { return { groups: [], sessionGroup: {} } },
    async assign(): Promise<void> {},
  }
}

describe('new-conversation group picker', () => {
  it('renders one chip with no permanent input or hint block', () => {
    const markup = renderToStaticMarkup(createElement(GroupPicker, { api: api(), sessionId: 's1', t }))
    expect(markup).toContain('data-context-gate-group-picker')
    expect(markup).toContain('aria-label="会话群组：无群组"')
    expect(markup).toContain('无群组')
    expect(markup).not.toContain('groupPickerHint')
    expect(markup).not.toContain('默认不加群组')
    expect(markup).not.toContain('placeholder="会话群组名称"')
  })
})

describe('session group page', () => {
  it('keeps managing the last Conversation session after its tracker unmounts', () => {
    currentSession.set('s1')
    const useSessions = ((selector: (state: { byId: Record<string, never> }) => unknown): unknown =>
      selector({ byId: {} })) as never
    const markup = renderToStaticMarkup(createElement(GroupPage, {
      api: api(),
      t,
      useSessions,
    }))
    expect(markup).toContain('data-context-gate-groups')
    expect(markup).not.toContain('请先打开一个会话')
    currentSession.set(undefined)
  })

  it('reuses the compact picker for switching and creating from the management page', () => {
    currentSession.set('s1')
    const useSessions = ((selector: (state: { byId: Record<string, never> }) => unknown): unknown =>
      selector({ byId: {} })) as never
    const markup = renderToStaticMarkup(createElement(GroupPage, {
      api: api(),
      t,
      useSessions,
    }))
    expect(markup).toContain('data-context-gate-group-switch')
    expect(markup).toContain('data-context-gate-group-picker')
    expect(markup).toContain('当前群组')
    expect(markup).toContain('aria-label="会话群组：无群组"')
    // No duplicate permanent creation form and no initial service failure.
    expect(markup).not.toContain('placeholder="会话群组名称"')
    expect(markup).not.toContain('群组服务暂时不可用')
    currentSession.set(undefined)
  })
})