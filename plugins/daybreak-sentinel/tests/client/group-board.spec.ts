/**
 * Global session-group board presentation: empty state, group-only selector,
 * per-column feeds, hidden summary rows, expanded dock sections, the four
 * dialogs, the detail drawer, flow geometry, and the board Remote adapter.
 * The spec also asserts the board never depends on a current session.
 *
 * Rendered with `react-dom/server`: this out-of-tree package declares no
 * browser test environment, so interaction is asserted through the exported
 * pure helpers and the expanded/toggled markup the component renders.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {
  GroupBoardColumn, GroupBoardEntry, GroupBoardEntryDetail, GroupBoardSnapshot,
} from '../../src/group-board-types.ts'
import type { SessionInfo } from '../../src/types.ts'
import { zh, type DaybreakSentinelLocaleKey } from '../../src/client/locales.ts'
import type { DaybreakSentinelTranslate } from '../../src/client/DaybreakSentinelView.tsx'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', async () => {
  const React = await import('react')
  const h = React.createElement
  const icon = (): null => null
  const Button = (props: Record<string, unknown>): unknown => h('button', {
    type: 'button', disabled: props.disabled, onClick: props.onClick,
    'aria-label': props['aria-label'], title: props.title, 'data-variant': props.variant,
  }, props.children as ReactNode ?? null)
  const Input = React.forwardRef<HTMLInputElement, Record<string, unknown>>(function MockInput(props, ref) {
    return h('span', null, h('input', {
      ref, value: props.value, placeholder: props.placeholder, 'aria-label': props['aria-label'],
      disabled: props.disabled, onChange: props.onChange,
    }))
  })
  const Modal = (props: Record<string, unknown>): unknown => props.open === true
    ? h('div', { role: 'dialog', 'aria-label': props.title, 'data-modal': props.title },
      props.description === undefined ? null : h('p', null, props.description as string),
      props.children as ReactNode ?? null, props.footer as ReactNode ?? null)
    : null
  const Tag = (props: Record<string, unknown>): unknown => h('span', { 'data-tone': props.tone }, props.children as ReactNode ?? null)
  const Switch = (props: Record<string, unknown>): unknown => h('button', {
    type: 'button', role: 'switch', 'aria-checked': props.checked, 'aria-label': props.label,
    disabled: props.disabled, onClick: () => { if (typeof props.onChange === 'function') props.onChange(!props.checked) },
  })
  const StateDot = (): null => null
  const Menu = (props: Record<string, unknown>): unknown => h('span', { 'data-menu': 'true' }, props.anchor as ReactElement)
  const AnimatedRows = (props: Record<string, unknown>): unknown => h('div', {
    className: props.className, role: props.role, 'aria-label': props.label,
  }, props.children as ReactElement)
  return {
    AnimatedRows, Button, Input, Menu, Modal, StateDot, Switch, Tag,
    IconAlarmClockOutlineRegular: icon, IconCheckOutlineRegular: icon, IconChevronDownOutlineRegular: icon,
    IconChevronUpOutlineRegular: icon, IconCloseOutlineRegular: icon, IconContextInjectionOutlineRegular: icon,
    IconEditOutlineRegular: icon, IconPlusOutlineRegular: icon, IconSearchOutlineRegular: icon,
    IconTrashOutlineRegular: icon, IconUsersOutlineRegular: icon,
  }
})

import {
  AddMemberDialog, ColumnDock, CreateGroupDialog, DeleteGroupDialog, GroupBoard, RenameGroupDialog,
  filterCandidates, formatBoardClock, sortColumnsByActivity, toggleSelection,
} from '../../src/client/GroupBoard.tsx'
import { GroupBoardDetail } from '../../src/client/GroupBoardDetail.tsx'
import { flowCurve } from '../../src/client/GroupFlowRail.tsx'
import { createGroupBoardApi } from '../../src/client/api.ts'

const t = ((key: DaybreakSentinelLocaleKey, vars?: Readonly<Record<string, string>>): string => {
  const template = zh[key] ?? key
  if (vars === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match)
}) as DaybreakSentinelTranslate

function entry(id: string, sessionId: string, at: number, kind: GroupBoardEntry['kind'], preview: string): GroupBoardEntry {
  return { id, sessionId, at, kind, preview, detailRef: { kind: 'session-event', sessionId, seq: at } }
}

function column(sessionId: string, title: string, latestActivityAt: number, entries: readonly GroupBoardEntry[]): GroupBoardColumn {
  return {
    sessionId, title, running: false, latestActivityAt, entries, hasMore: false,
    triggerEvents: [], timeEvents: [],
  }
}

function emptySnapshot(): GroupBoardSnapshot {
  return { groups: [], columns: [], flows: [], revision: 0, serverNow: 0 }
}

function snapshot(overrides: Partial<GroupBoardSnapshot> = {}): GroupBoardSnapshot {
  return {
    groups: [{ id: 'g1', name: '团队' }],
    group: { id: 'g1', name: '团队', memberSessionIds: ['s1', 's2'], createdAt: 1, updatedAt: 2 },
    columns: [],
    flows: [],
    revision: 5,
    serverNow: 1_000,
    ...overrides,
  }
}

function candidate(sessionId: string, title: string, extra: Partial<SessionInfo> = {}): SessionInfo {
  return { sessionId, title, running: false, blank: false, updatedAt: 1, ...extra }
}

function boardMarkup(snapshotValue: GroupBoardSnapshot): string {
  return renderToStaticMarkup(createElement(GroupBoard, {
    snapshot: snapshotValue, loading: false, onSelectGroup: () => {}, onCreateGroup: () => {},
    onRenameGroup: () => {}, onDeleteGroup: () => {}, onAddMember: () => {}, onOpenEntry: () => {},
    onLoadOlder: () => {}, loadingOlder: {}, t,
  }))
}

describe('group board presentation', () => {
  it('renders the empty state when no group exists', () => {
    const markup = boardMarkup(emptySnapshot())
    expect(markup).toContain('data-daybreak-sentinel-board-empty')
    expect(markup).toContain('还没有会话群组')
  })

  it('offers a group selector that only switches the viewed board', () => {
    const markup = renderToStaticMarkup(createElement(GroupBoard, {
      snapshot: snapshot({ groups: [{ id: 'g1', name: '团队' }, { id: 'g2', name: '研究' }] }),
      loading: false, selectedGroupId: 'g2', onSelectGroup: () => {}, onCreateGroup: () => {},
      onRenameGroup: () => {}, onDeleteGroup: () => {}, onAddMember: () => {}, onOpenEntry: () => {},
      onLoadOlder: () => {}, loadingOlder: {}, t,
    }))
    expect(markup).toContain('aria-label="会话群组：研究"')
  })

  it('renders one feed per member column, newest activity first', () => {
    const markup = boardMarkup(snapshot({
      columns: [
        column('s1', '一号', 10, [entry('e1', 's1', 10, 'human-input', '早期输入')]),
        column('s2', '二号', 20, [entry('e2', 's2', 20, 'assistant-output', '最新回复')]),
      ],
    }))
    expect(markup).toContain('data-column-session="s1"')
    expect(markup).toContain('data-column-session="s2"')
    expect(markup).toContain('data-open-session="s1"')
    expect(markup).toContain('data-open-session="s2"')
    expect(markup).toContain('data-entry-kind="assistant-output"')
    expect(markup).toContain('--column-accent')
    expect(markup).toContain('选择列颜色')
    expect(markup).toContain('最新回复')
    expect(markup.indexOf('data-column-session="s2"')).toBeLessThan(markup.indexOf('data-column-session="s1"'))
  })

  it('hides system prompts by default and reveals them with the switch', () => {
    const system = entry('e-system', 's1', 10, 'system-input', '[prompt-files] System prompt loaded')
    const systemColumn = column('s1', '一号', 10, [system])
    const hidden = boardMarkup(snapshot({ columns: [systemColumn] }))
    expect(hidden).not.toContain('[prompt-files]')
    const shown = renderToStaticMarkup(createElement(GroupBoard, {
      snapshot: snapshot({ columns: [systemColumn] }), loading: false,
      showSystem: true, onShowSystemChange: () => {}, onSelectGroup: () => {}, onCreateGroup: () => {},
      onRenameGroup: () => {}, onDeleteGroup: () => {}, onAddMember: () => {}, onOpenEntry: () => {},
      onLoadOlder: () => {}, loadingOlder: {}, t,
    }))
    expect(shown).toContain('[prompt-files] System prompt loaded')
  })

  it('shows only flow-connected entries when the linked-only switch is on', () => {
    const linked = entry('e-linked', 's1', 10, 'human-input', '有连线的输入')
    const target = entry('e-target', 's1', 20, 'assistant-output', '有连线的输出')
    const loose = entry('e-loose', 's1', 30, 'assistant-output', '孤立输出')
    const markup = renderToStaticMarkup(createElement(GroupBoard, {
      snapshot: snapshot({
        columns: [column('s1', '一号', 30, [loose, target, linked])],
        flows: [{
          id: 'f1', kind: 'turn', fromSessionId: 's1', toSessionId: 's1',
          fromEntryId: linked.id, toEntryId: target.id, at: 20,
        }],
      }),
      loading: false, linkedOnly: true, onLinkedOnlyChange: () => {},
      onSelectGroup: () => {}, onCreateGroup: () => {}, onRenameGroup: () => {},
      onDeleteGroup: () => {}, onAddMember: () => {}, onOpenEntry: () => {},
      onLoadOlder: () => {}, loadingOlder: {}, t,
    }))
    expect(markup).toContain('有连线的输入')
    expect(markup).toContain('有连线的输出')
    expect(markup).not.toContain('孤立输出')
  })

  it('keeps the expand control when a column has nothing to summarise', () => {
    const markup = boardMarkup(snapshot({ columns: [column('s2', '二号', 20, [])] }))
    expect(markup).toContain('data-daybreak-sentinel-dock')
    expect(markup).toContain('展开')
    expect(markup).not.toContain('下一时间')
  })

  it('shows next-time and last-trigger rows only when present', () => {
    const withDock: GroupBoardColumn = {
      ...column('s2', '二号', 20, []),
      nextTimeEvent: { id: 'timer-1', kind: 'timer', name: '每日提醒', scheduleText: '每天 09:00', enabled: true },
      lastTriggerEvent: {
        id: 'evt-1', kind: 'turn', name: 'Turn 到达', summary: '来自会话 session-3', at: 30,
        source: { sessionId: 's3', title: '三号' },
      },
    }
    const markup = boardMarkup(snapshot({ columns: [withDock] }))
    expect(markup).toContain('下一时间')
    expect(markup).toContain('上次触发')
    expect(markup).toContain('来自 三号')
    expect(markup).toContain('dockRowTrigger')
    expect(markup).not.toContain('session-3')
  })
})

describe('column dock', () => {
  const dockColumn: GroupBoardColumn = {
    ...column('s1', '一号', 10, []),
    nextTimeEvent: { id: 'timer-1', kind: 'rule', name: '时间规则', scheduleText: '每小时', enabled: true },
    lastTriggerEvent: { id: 'evt-1', kind: 'context', name: '外部事件', summary: '一条消息', at: 5 },
    triggerEvents: [
      { id: 'sub-1', kind: 'turn', name: 'Turn 订阅', enabled: true },
      { id: 'sub-2', kind: 'rule', name: '停用订阅', enabled: false },
    ],
    timeEvents: [
      { id: 'time-1', kind: 'timer', name: '定时器', scheduleText: '每天 08:00', enabled: true },
    ],
  }

  it('shows summary rows and an expand control while collapsed', () => {
    const markup = renderToStaticMarkup(createElement(ColumnDock, {
      column: dockColumn, manageSession: () => {}, t, expanded: false, onExpandedChange: () => {},
    }))
    expect(markup).toContain('下一时间')
    expect(markup).toContain('上次触发')
    expect(markup).toContain('展开')
    expect(markup).toContain('dockRowTrigger')
    expect(markup.indexOf('上次触发')).toBeLessThan(markup.indexOf('展开'))
  })

  it('expands trigger above time, filters disabled definitions, and keeps collapse last', () => {
    const markup = renderToStaticMarkup(createElement(ColumnDock, {
      column: dockColumn, manageSession: () => {}, t, expanded: true, onExpandedChange: () => {},
    }))
    expect(markup).toContain('管理事件')
    expect(markup).toContain('管理定时')
    expect(markup).toContain('>事件</h3>')
    expect(markup).toContain('>定时</h3>')
    expect(markup.indexOf('>事件</h3>')).toBeLessThan(markup.indexOf('>定时</h3>'))
    expect(markup.indexOf('>事件</h3>')).toBeLessThan(markup.indexOf('aria-label="管理事件"'))
    expect(markup.indexOf('>定时</h3>')).toBeLessThan(markup.indexOf('aria-label="管理定时"'))
    expect(markup).not.toContain('停用订阅')
    expect(markup).toContain('收起')
  })
})

describe('group dialogs', () => {
  it('creates a group from a name only', () => {
    const markup = renderToStaticMarkup(createElement(CreateGroupDialog, {
      open: true, busy: false, onClose: () => {}, onSubmit: () => {}, t,
    }))
    expect(markup).toContain('新建群组')
    expect(markup).toContain('群组名称')
    expect(markup).toContain('placeholder="会话群组名称"')
    expect(markup).toContain('创建')
  })

  it('renames a group with its current name prefilled', () => {
    const markup = renderToStaticMarkup(createElement(RenameGroupDialog, {
      open: true, initialName: '旧名', busy: false, onClose: () => {}, onSubmit: () => {}, t,
    }))
    expect(markup).toContain('重命名群组')
    expect(markup).toContain('value="旧名"')
    expect(markup).toContain('保存')
  })

  it('confirms group deletion and explains what happens to members', () => {
    const markup = renderToStaticMarkup(createElement(DeleteGroupDialog, {
      open: true, groupName: '要删的群', busy: false, onClose: () => {}, onConfirm: () => {}, t,
    }))
    expect(markup).toContain('删除后成员会变为未分组')
    expect(markup).toContain('要删的群')
    expect(markup).toContain('删除')
  })

  it('hides current members from the candidate list and shows both sections', () => {
    const candidates = [candidate('s1', '成员一号'), candidate('s2', '二号'), candidate('s3', '三号')]
    const members = [{ sessionId: 's1', title: '成员一号' }]
    const markup = renderToStaticMarkup(createElement(AddMemberDialog, {
      open: true, candidates, members, busy: false, loading: false, onClose: () => {}, onAdd: () => {}, onRemove: () => {}, t,
    }))
    expect(markup).toContain('当前成员')
    expect(markup).toContain('可添加会话')
    expect(markup).toContain('搜索会话 id 或标题')
    expect(markup).toContain('二号')
    // The current member appears once (members section), not again as a candidate.
    expect(markup.split('成员一号').length - 1).toBe(1)
    expect(markup).toContain('type="checkbox"')
  })
})

describe('entry detail drawer', () => {
  it('shows full text, type, source, target, and raw payload', () => {
    const detailEntry = entry('e9', 's1', 42, 'session-send', '发送给二号')
    const detail: GroupBoardEntryDetail = {
      entry: detailEntry,
      text: '完整的发送内容',
      raw: { tool: 'session_send', args: { target: 's2' }, result: 'ok' },
    }
    const markup = renderToStaticMarkup(createElement(GroupBoardDetail, {
      open: true, entry: detailEntry, detail, loading: false, onClose: () => {}, t,
    }))
    expect(markup).toContain('动态详情')
    expect(markup).toContain('跨会话发送')
    expect(markup).toContain('完整的发送内容')
    expect(markup).toContain('原始数据')
    expect(markup).toContain('session_send')
    expect(markup).toContain('aria-label="关闭"')
  })

  it('shows the read failure instead of stale detail', () => {
    const markup = renderToStaticMarkup(createElement(GroupBoardDetail, {
      open: true, loading: false, error: '读取失败', onClose: () => {}, t,
    }))
    expect(markup).toContain('读取失败')
  })
})

describe('board helpers', () => {
  it('sorts columns by latest activity descending with an id tiebreak', () => {
    const sorted = sortColumnsByActivity([
      column('b', 'B', 10, []),
      column('a', 'A', 10, []),
      column('c', 'C', 30, []),
    ])
    expect(sorted.map(item => item.sessionId)).toEqual(['c', 'a', 'b'])
  })

  it('filters candidates by id or title and hides members', () => {
    const sessions = [candidate('s1', 'Alpha'), candidate('s2', 'Beta')]
    expect(filterCandidates(sessions, new Set(['s1']), '')).toHaveLength(1)
    expect(filterCandidates(sessions, new Set(), 'bet').map(item => item.sessionId)).toEqual(['s2'])
    expect(filterCandidates(sessions, new Set(), 's1').map(item => item.sessionId)).toEqual(['s1'])
    expect(filterCandidates(sessions, new Set(['s1']), 's1')).toHaveLength(0)
  })

  it('toggles selection immutably for multi-select', () => {
    const first = toggleSelection(new Set<string>(), 's1')
    const second = toggleSelection(first, 's1')
    expect([...first]).toEqual(['s1'])
    expect(second.size).toBe(0)
  })

  it('formats a stable UTC clock', () => {
    expect(formatBoardClock(0)).toBe('00:00:00')
  })

  it('builds a horizontal cubic curve between anchors', () => {
    expect(flowCurve({ x: 0, y: 0 }, { x: 100, y: 40 })).toBe('M 0 0 C 50 0, 50 40, 100 40')
  })
})

describe('board has no session dependency', () => {
  function source(relative: string): string {
    return readFileSync(new URL(relative, import.meta.url), 'utf8')
  }

  it.each([
    '../../src/client/GroupBoard.tsx',
    '../../src/client/GroupFlowRail.tsx',
    '../../src/client/GroupBoardDetail.tsx',
  ])('keeps %s free of session and tracker globals', (relative) => {
    const text = source(relative)
    expect(text).not.toMatch(/useSessions|currentSession|GroupTracker|session-state/)
  })

  it('keeps the board component region of GroupPage free of session globals', () => {
    const page = source('../../src/client/GroupPage.tsx')
    const boardRegion = page.slice(page.indexOf('/** Global session-group board panel. */'))
    expect(boardRegion.length).toBeGreaterThan(0)
    expect(boardRegion).not.toMatch(/useSessions|currentSession|GroupTracker|session-state/)
  })
})

interface BoardCall {
  readonly endpoint: string
  readonly args: object
}

function fakeRpc(handler: (call: BoardCall) => unknown): { rpc: Pick<ClientConnectionRpc, 'call'>; calls: BoardCall[] } {
  const calls: BoardCall[] = []
  const rpc = {
    async call(_channel: string, endpoint: string, payload: { args?: object }): Promise<unknown> {
      const call = { endpoint, args: payload.args ?? {} }
      calls.push(call)
      return handler(call)
    },
  } as unknown as Pick<ClientConnectionRpc, 'call'>
  return { rpc, calls }
}

describe('board Remote adapter', () => {
  it('binds every board endpoint and validates mutations', async () => {
    const board = snapshot()
    const { rpc, calls } = fakeRpc((call) => {
      if (call.endpoint === 'daybreakSentinel/groupBoardWait') return { ok: true, value: 9 }
      if (call.endpoint === 'daybreakSentinel/groupBoardCandidates') {
        return { ok: true, value: { groupId: 'g1', sessions: [] } }
      }
      if (call.endpoint === 'daybreakSentinel/groupBoardEntry') {
        return { ok: true, value: { entry: entry('e1', 's1', 1, 'human-input', 'x') } }
      }
      if (call.endpoint === 'daybreakSentinel/groupBoardColumn') {
        return { ok: true, value: { sessionId: 's1', entries: [], hasMore: false } }
      }
      return { ok: true, value: board }
    })
    const api = createGroupBoardApi(rpc)
    await api.board()
    await api.board('g1')
    await api.candidates('g1')
    await api.entry('g1', 's1', 'e1')
    await api.column('g1', 's1')
    const revision = await api.wait(5)
    const created = await api.createGroup('新的')
    await api.addMembers('g1', ['s2'])
    await api.removeMember('g1', 's2')
    await api.renameGroup('g1', '改名')
    await api.deleteGroup('g1')

    expect(revision).toBe(9)
    expect(created.revision).toBe(5)
    expect(calls.map(call => call.endpoint)).toEqual([
      'daybreakSentinel/groupBoard', 'daybreakSentinel/groupBoard', 'daybreakSentinel/groupBoardCandidates',
      'daybreakSentinel/groupBoardEntry', 'daybreakSentinel/groupBoardColumn', 'daybreakSentinel/groupBoardWait',
      'daybreakSentinel/boardCreateGroup', 'daybreakSentinel/boardAddMembers', 'daybreakSentinel/boardRemoveMember',
      'daybreakSentinel/boardRenameGroup', 'daybreakSentinel/boardDeleteGroup',
    ])
    expect(calls[0]?.args).toEqual({})
    expect(calls[1]?.args).toEqual({ groupId: 'g1' })
    expect(calls[3]?.args).toEqual({ groupId: 'g1', sessionId: 's1', entryId: 'e1' })
    expect(calls[4]?.args).toEqual({ groupId: 'g1', sessionId: 's1' })
    expect(calls[5]?.args).toEqual({ revision: 5 })
    expect(calls[6]?.args).toEqual({ name: '新的' })
    expect(createGroupBoardApi(rpc)).toBe(api)
  })

  it('refuses a malformed board payload instead of rendering it', async () => {
    const { rpc } = fakeRpc(() => ({ ok: true, value: { groups: 'nope' } }))
    const api = createGroupBoardApi(rpc)
    await expect(api.board()).rejects.toThrow('daybreak-sentinel/invalid-board-response')
  })
})
