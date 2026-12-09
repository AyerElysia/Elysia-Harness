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

import { GroupPicker } from '../../src/client/GroupPage.tsx'
import { zh, type DaybreakSentinelLocaleKey } from '../../src/client/locales.ts'
import type { DaybreakSentinelTranslate } from '../../src/client/DaybreakSentinelView.tsx'

const t = ((key: DaybreakSentinelLocaleKey, vars?: Readonly<Record<string, string>>): string => {
  const template = zh[key] ?? key
  if (vars === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match)
}) as DaybreakSentinelTranslate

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
    expect(markup).toContain('data-daybreak-sentinel-group-picker')
    expect(markup).toContain('aria-label="会话群组：无群组"')
    expect(markup).toContain('无群组')
    expect(markup).not.toContain('groupPickerHint')
    expect(markup).not.toContain('默认不加群组')
    expect(markup).not.toContain('placeholder="会话群组名称"')
  })

  it('hides a former owner hint: groups are ownerless', () => {
    const markup = renderToStaticMarkup(createElement(GroupPicker, { api: api(), sessionId: 's1', t }))
    expect(markup).not.toContain('离开后群组所有权')
  })
})
