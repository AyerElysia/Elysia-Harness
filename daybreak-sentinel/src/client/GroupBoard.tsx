/**
 * Global session-group board. One column per group member, ordered by latest
 * activity, with independent column feeds, entry-to-entry flow curves, a
 * per-column bottom dock, and the group management dialogs.
 *
 * The board is global and ownerless: it receives only group and session data,
 * never a current session, a session store, or a group tracker. The container
 * (`GroupPage`) owns reads and mutations; this module renders what it is given.
 *
 * @module @elysium/daybreak-sentinel/client/GroupBoard
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  AnimatedRows, Button, IconAlarmClockOutlineRegular, IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular, IconContextInjectionOutlineRegular, IconEditOutlineRegular,
  IconPlusOutlineRegular, IconSearchOutlineRegular, IconTrashOutlineRegular, IconUsersOutlineRegular,
  Input, Menu, Modal, StateDot, Switch, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  GroupBoardColumn, GroupBoardEntry, GroupBoardEntryKind, GroupBoardSnapshot,
} from '../group-board-types.ts'
import type { SessionInfo } from '../types.ts'
import { BOARD_ENTRY_KIND_KEYS, BOARD_STATUS_KEYS } from './locales.ts'
import { SessionGroupIcon } from './SessionGroupIcon.tsx'
import { GroupFlowRail } from './GroupFlowRail.tsx'
import type { DaybreakSentinelTranslate } from './DaybreakSentinelView.tsx'
import css from './GroupBoard.module.css'

/** Layout measurement is meaningful only in the browser; SSR keeps effects inert. */
const useBoardLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** One member row shown by the add-member dialog. */
export interface BoardMember {
  /** Member session id. */
  readonly sessionId: string
  /** Durable title, when known. */
  readonly title?: string | undefined
}

/** Sort columns newest activity first, with a stable tiebreak. */
export function sortColumnsByActivity(columns: readonly GroupBoardColumn[]): readonly GroupBoardColumn[] {
  return [...columns].sort((left, right) =>
    right.latestActivityAt - left.latestActivityAt || left.sessionId.localeCompare(right.sessionId))
}

/** Hide current members and match a case-insensitive id or title substring. */
export function filterCandidates(
  sessions: readonly SessionInfo[],
  memberIds: ReadonlySet<string>,
  query: string,
): readonly SessionInfo[] {
  const needle = query.trim().toLowerCase()
  return sessions.filter(session => !memberIds.has(session.sessionId)).filter(session =>
    needle === ''
    || session.sessionId.toLowerCase().includes(needle)
    || (session.title ?? '').toLowerCase().includes(needle))
}

/** Toggle one id in an immutable selection. */
export function toggleSelection(selected: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** Render an epoch timestamp as a fixed UTC clock so all columns agree. */
export function formatBoardClock(at: number): string {
  return new Date(at).toISOString().slice(11, 19)
}

function kindText(t: DaybreakSentinelTranslate, kind: GroupBoardEntryKind): string {
  const key = BOARD_ENTRY_KIND_KEYS[kind]
  return key === undefined ? kind : t(key)
}

function statusText(t: DaybreakSentinelTranslate, status: 'ok' | 'pending' | 'failed'): string {
  return t(BOARD_STATUS_KEYS[status])
}

function peerText(peer: { readonly sessionId: string; readonly title?: string }): string {
  return peer.title !== undefined && peer.title !== '' ? peer.title : peer.sessionId
}

function statusTone(status: 'ok' | 'pending' | 'failed'): 'success' | 'warning' | 'danger' {
  return status === 'ok' ? 'success' : status === 'failed' ? 'danger' : 'warning'
}

/** Per-session accent palette; the same palette drives column and quick-pick dots. */
const SESSION_ACCENTS = [
  { value: '#4f7cff' },
  { value: '#14b8a6' },
  { value: '#22c55e' },
  { value: '#eab308' },
  { value: '#f97316' },
  { value: '#ef4444' },
  { value: '#ec4899' },
  { value: '#8b5cf6' },
  { value: '#6366f1' },
  { value: '#64748b' },
] as const

/** Four quick-pick accents shown directly in each column header. */
const QUICK_ACCENTS = [5, 3, 2, 0] as const

const COLORS_STORAGE_KEY = 'elyh.daybreak-sentinel.board.columnColors'

function hashAccent(sessionId: string): number {
  let hash = 0
  for (let index = 0; index < sessionId.length; index += 1) {
    hash = (hash * 31 + sessionId.charCodeAt(index)) >>> 0
  }
  return hash % SESSION_ACCENTS.length
}

function readStoredColors(): Record<string, number> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(COLORS_STORAGE_KEY)
    if (raw === null) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const result: Record<string, number> = {}
    for (const [sessionId, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < SESSION_ACCENTS.length) {
        result[sessionId] = value
      }
    }
    return result
  } catch {
    return {}
  }
}

function writeStoredColors(colors: Record<string, number>): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(COLORS_STORAGE_KEY, JSON.stringify(colors))
  } catch {
    // Private mode or a blocked storage partition keeps the in-memory choice.
  }
}

function accentFor(colors: Record<string, number>, sessionId: string): number {
  return colors[sessionId] ?? hashAccent(sessionId)
}

/** Props of the board presentation. */
export interface GroupBoardProps {
  /** The loaded snapshot, or undefined before the first read. */
  readonly snapshot: GroupBoardSnapshot | undefined
  /** Whether the first read is still pending. */
  readonly loading: boolean
  /** Localized read or mutation failure. */
  readonly error?: string | undefined
  /** Selected group id, persisted by the container. */
  readonly selectedGroupId?: string | undefined
  /** Whether a mutation is in flight. */
  readonly busy?: boolean | undefined
  /** Switch the viewed board. */
  readonly onSelectGroup: (groupId: string) => void
  /** Open the create-group dialog. */
  readonly onCreateGroup: () => void
  /** Open the rename dialog. */
  readonly onRenameGroup: () => void
  /** Open the delete dialog. */
  readonly onDeleteGroup: () => void
  /** Open the add-member dialog. */
  readonly onAddMember: () => void
  /** Open the entry detail drawer. */
  readonly onOpenEntry: (entry: GroupBoardEntry) => void
  /** Open one column's session from its header. */
  readonly onOpenSession?: ((sessionId: string) => void) | undefined
  /** Whether internal system-prompt cards are visible. */
  readonly showSystem?: boolean | undefined
  /** Toggle internal system-prompt cards. */
  readonly onShowSystemChange?: ((show: boolean) => void) | undefined
  /** Whether to show only entries participating in a data-flow edge. */
  readonly linkedOnly?: boolean | undefined
  /** Toggle the linked-only filter. */
  readonly onLinkedOnlyChange?: ((linkedOnly: boolean) => void) | undefined
  /** Load one older page into a column. */
  readonly onLoadOlder: (column: GroupBoardColumn) => void
  /** Per-column older-page requests in flight. */
  readonly loadingOlder: Readonly<Record<string, boolean>>
  /** Best-effort navigation into the session's DaybreakSentinel views. */
  readonly manageSession?: ((sessionId: string, tab: 'events' | 'timers') => void) | undefined
  /** Board copy. */
  readonly t: DaybreakSentinelTranslate
}

function GroupSelector({ groups, selectedId, busy, onSelect, t }: {
  readonly groups: GroupBoardSnapshot['groups']
  readonly selectedId: string | undefined
  readonly busy: boolean
  readonly onSelect: (groupId: string) => void
  readonly t: DaybreakSentinelTranslate
}): ReactNode {
  const [open, setOpen] = useState(false)
  const selected = groups.find(group => group.id === selectedId) ?? groups[0]
  const label = selected?.name ?? t('boardNoSelection')
  const chip = (
    <button
      type="button"
      className={css.groupChip}
      aria-label={`${t('groupPickerLabel')}：${label}`}
      title={t('groupPickerLabel')}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={busy}
      onClick={() => { setOpen(value => !value) }}
    >
      <SessionGroupIcon />
      <span className={css.groupChipLabel}>{label}</span>
      <IconChevronDownOutlineRegular className={css.groupChevron} size={12} />
    </button>
  )
  return (
    <Menu
      open={open}
      anchor={chip}
      items={groups.map(group => ({ id: group.id, label: group.name, icon: <SessionGroupIcon /> }))}
      selectedId={selected?.id}
      onSelect={(id) => { setOpen(false); onSelect(id) }}
      onClose={() => { setOpen(false) }}
      portal
      compact
      minWidthFromAnchor
      className={css.groupMenu}
    />
  )
}

function EntryRow({ entry, active, onHover, onOpen, t }: {
  readonly entry: GroupBoardEntry
  readonly active: boolean
  readonly onHover: (entryId: string | undefined) => void
  readonly onOpen: (entry: GroupBoardEntry) => void
  readonly t: DaybreakSentinelTranslate
}): ReactNode {
  return (
    <button
      type="button"
      className={active ? `${css.entry} ${css.entryActive}` : css.entry}
      data-entry-id={entry.id}
      data-entry-kind={entry.kind}
      onPointerEnter={() => { onHover(entry.id) }}
      onPointerLeave={() => { onHover(undefined) }}
      onFocus={() => { onHover(entry.id) }}
      onBlur={() => { onHover(undefined) }}
      onClick={() => { onOpen(entry) }}
    >
      <span className={css.entryTop}>
        <Tag tone="quiet" className={css.entryTag}>{kindText(t, entry.kind)}</Tag>
        <span className={css.entryTime}>{formatBoardClock(entry.at)}</span>
        {entry.status === undefined ? null : (
          <Tag tone={statusTone(entry.status)} className={css.entryStatus}>{statusText(t, entry.status)}</Tag>
        )}
      </span>
      <span className={css.entryPreview}>{entry.preview}</span>
      {entry.source === undefined && (entry.targets === undefined || entry.targets.length === 0) ? null : (
        <span className={css.entryPeers}>
          {entry.source === undefined ? null : <span>{peerText(entry.source)}</span>}
          {entry.targets === undefined || entry.targets.length === 0 ? null : (
            <span>→ {entry.targets.map(peerText).join('、')}</span>
          )}
        </span>
      )}
    </button>
  )
}

/** Bottom dock summarising the next time event and the last inbound trigger. */
export function ColumnDock({ column, manageSession, t, expanded, onExpandedChange }: {
  readonly column: GroupBoardColumn
  readonly manageSession?: ((sessionId: string, tab: 'events' | 'timers') => void) | undefined
  readonly t: DaybreakSentinelTranslate
  /** Whether the full trigger/time panel replaces the column feed. */
  readonly expanded: boolean
  /** Ask the containing column to switch between summary and full panel. */
  readonly onExpandedChange: (expanded: boolean) => void
}): ReactNode {
  const triggers = column.triggerEvents.filter(def => def.enabled)
  const times = column.timeEvents.filter(def => def.enabled)
  const next = column.nextTimeEvent
  const last = column.lastTriggerEvent

  return (
    <div className={css.dock} data-daybreak-sentinel-dock data-expanded={expanded ? 'true' : undefined}>
      {expanded ? (
        <div className={css.dockExpanded}>
          <section className={css.dockSection} data-section="trigger">
            <div className={css.dockSectionHeader}>
              <h3 className={css.dockSectionTitle}>{t('boardTriggerSection')}</h3>
              {manageSession === undefined ? null : (
                <button
                  type="button"
                  className={css.dockManageButton}
                  aria-label={t('boardManageTriggers')}
                  title={t('boardManageTriggers')}
                  onClick={() => { manageSession(column.sessionId, 'events') }}
                >
                  {t('boardManage')}
                </button>
              )}
            </div>
            {triggers.length === 0 ? <p className={css.dockEmpty}>{t('boardNoTriggerEvents')}</p> : triggers.map(def => (
              <div key={def.id} className={css.dockItem}>
                <span className={css.dockItemName}>{def.name}</span>
                {def.description === undefined ? null : <span className={css.dockItemMeta}>{def.description}</span>}
              </div>
            ))}
          </section>
          <section className={css.dockSection} data-section="time">
            <div className={css.dockSectionHeader}>
              <h3 className={css.dockSectionTitle}>{t('boardTimeSection')}</h3>
              {manageSession === undefined ? null : (
                <button
                  type="button"
                  className={css.dockManageButton}
                  aria-label={t('boardManageTimers')}
                  title={t('boardManageTimers')}
                  onClick={() => { manageSession(column.sessionId, 'timers') }}
                >
                  {t('boardManage')}
                </button>
              )}
            </div>
            {times.length === 0 ? <p className={css.dockEmpty}>{t('boardNoTimeEvents')}</p> : times.map(def => (
              <div key={def.id} className={css.dockItem}>
                <span className={css.dockItemName}>{def.name}</span>
                <span className={css.dockItemMeta}>{def.scheduleText}</span>
              </div>
            ))}
          </section>
          <button type="button" className={`${css.dockToggle} ${css.dockCollapse}`} onClick={() => { onExpandedChange(false) }}>
            <IconChevronDownOutlineRegular size={12} />
            {t('boardCollapse')}
          </button>
        </div>
      ) : (
        <>
          {next === undefined ? null : (
            <div className={css.dockRow}>
              <IconAlarmClockOutlineRegular size={12} className={css.dockIcon} />
              <span className={css.dockLabel}>{t('boardNextTime')}</span>
              <span className={css.dockValue}>{next.scheduleText}</span>
              {next.dueAt === undefined ? null : <span className={css.dockMeta}>{formatBoardClock(next.dueAt)}</span>}
            </div>
          )}
          {last === undefined ? null : (
            <div className={`${css.dockRow} ${css.dockRowTrigger}`}>
              <IconContextInjectionOutlineRegular size={12} className={css.dockIcon} />
              <span className={css.dockLabel}>{t('boardLastTrigger')}</span>
              <span className={css.dockValue}>{last.name}</span>
              <span className={css.dockMeta}>
                {last.source === undefined ? last.summary : t('boardFromSession', { name: peerText(last.source) })}
              </span>
            </div>
          )}
          <button
            type="button"
            className={`${css.dockToggle} ${css.dockExpand}`}
            onClick={() => { onExpandedChange(true) }}
            aria-expanded={false}
            data-expand-dock
          >
            <IconChevronUpOutlineRegular size={12} />
            {t('boardExpand')}
          </button>
        </>
      )}
    </div>
  )
}

/** Four quick accents plus a full palette for one session column. */
function ColumnColorPicker({ colorIndex, onSelect, t }: {
  readonly colorIndex: number
  readonly onSelect: (index: number) => void
  readonly t: DaybreakSentinelTranslate
}): ReactNode {
  const [open, setOpen] = useState(false)
  const choose = (index: number): void => {
    onSelect(index)
    setOpen(false)
  }
  return (
    <div className={css.colorPicker}>
      {QUICK_ACCENTS.map(index => (
        <button
          key={index}
          type="button"
          className={css.colorDot}
          style={{ backgroundColor: SESSION_ACCENTS[index]?.value }}
          aria-label={t('boardColorOption', { n: String(index + 1) })}
          onClick={() => { choose(index) }}
        />
      ))}
      <button
        type="button"
        className={css.colorRainbow}
        aria-label={t('boardChooseColor')}
        title={t('boardChooseColor')}
        aria-expanded={open}
        onClick={() => { setOpen(value => !value) }}
      />
      {open ? (
        <div className={css.colorMenu} role="menu" aria-label={t('boardChooseColor')}>
          {SESSION_ACCENTS.map((accent, index) => (
            <button
              key={index}
              type="button"
              role="menuitemradio"
              aria-checked={index === colorIndex}
              aria-label={t('boardColorOption', { n: String(index + 1) })}
              className={index === colorIndex ? `${css.colorOption} ${css.colorOptionActive}` : css.colorOption}
              style={{ backgroundColor: accent.value }}
              onClick={() => { choose(index) }}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function BoardColumn({ column, activeEntryId, relatedEntryIds, loadingOlder, onHoverEntry, onOpenEntry, onOpenSession, accentIndex, onAccentChange, onLoadOlder, manageSession, t }: {
  readonly column: GroupBoardColumn
  readonly activeEntryId: string | undefined
  readonly relatedEntryIds: ReadonlySet<string> | undefined
  readonly loadingOlder: boolean
  readonly onHoverEntry: (entryId: string | undefined) => void
  readonly onOpenEntry: (entry: GroupBoardEntry) => void
  readonly onOpenSession?: ((sessionId: string) => void) | undefined
  readonly accentIndex: number
  readonly onAccentChange: (index: number) => void
  readonly onLoadOlder: (column: GroupBoardColumn) => void
  readonly manageSession?: ((sessionId: string, tab: 'events' | 'timers') => void) | undefined
  readonly t: DaybreakSentinelTranslate
}): ReactNode {
  const feedRef = useRef<HTMLDivElement>(null)
  const previous = useRef<{
    readonly ids: ReadonlySet<string>
    readonly firstId: string | undefined
    readonly height: number
  }>({ ids: new Set(), firstId: undefined, height: 0 })
  const [newCount, setNewCount] = useState(0)
  const [dockExpanded, setDockExpanded] = useState(false)

  useBoardLayoutEffect(() => {
    const feed = feedRef.current
    if (feed === null) return
    const ids = new Set(column.entries.map(entry => entry.id))
    // Only entries inserted above the previous first row are new activity;
    // older pages loaded at the bottom must not show the indicator or move the
    // reader's position.
    const previousFirstId = previous.current.firstId
    const firstIndex = previousFirstId === undefined
      ? column.entries.length
      : column.entries.findIndex(entry => entry.id === previousFirstId)
    const addedAtTop = (firstIndex < 0 ? column.entries : column.entries.slice(0, firstIndex))
      .filter(entry => !previous.current.ids.has(entry.id)).length
    const previousHeight = previous.current.height
    if (previousHeight > 0 && addedAtTop > 0) {
      if (feed.scrollTop > 4) {
        feed.scrollTop += Math.max(0, feed.scrollHeight - previousHeight)
        setNewCount(count => count + addedAtTop)
      } else {
        feed.scrollTop = 0
        setNewCount(0)
      }
    } else if (feed.scrollTop <= 4) {
      setNewCount(0)
    }
    previous.current = { ids, firstId: column.entries[0]?.id, height: feed.scrollHeight }
  }, [column.entries])

  const scrollToTop = (): void => {
    const feed = feedRef.current
    if (feed !== null) feed.scrollTop = 0
    setNewCount(0)
  }

  return (
    <section
      className={css.column}
      data-column-session={column.sessionId}
      data-row-key={column.sessionId}
      role="listitem"
      style={{ '--column-accent': SESSION_ACCENTS[accentIndex]?.value } as CSSProperties}
    >
      <div className={css.columnHeaderWrap}>
        <button
          type="button"
          className={css.columnHeader}
          onClick={() => { onOpenSession?.(column.sessionId) }}
          disabled={onOpenSession === undefined}
          data-open-session={column.sessionId}
          aria-label={t('boardOpenSession', { title: column.title })}
        >
          <div className={css.columnTitleRow}>
            <StateDot state={column.running ? 'ongoing' : 'idle'} size={column.running ? 12 : 8} />
            <h2 className={css.columnTitle} title={column.title}>{column.title}</h2>
          </div>
          {column.context === undefined ? null : (
            <span className={css.columnMetaText}>
              {t('boardContextSummary', {
                subscribed: String(column.context.subscribed),
                backlog: String(column.context.backlog),
              })}
            </span>
          )}
        </button>
        <ColumnColorPicker colorIndex={accentIndex} onSelect={onAccentChange} t={t} />
      </div>
      {dockExpanded ? (
        <ColumnDock
          column={column}
          manageSession={manageSession}
          t={t}
          expanded
          onExpandedChange={setDockExpanded}
        />
      ) : (
        <>
          {newCount === 0 ? null : (
            <button type="button" className={css.newActivity} onClick={scrollToTop}>
              {t('boardNewActivity', { count: String(newCount) })}
            </button>
          )}
          <div className={css.feed} ref={feedRef} data-daybreak-sentinel-feed>
            {column.entries.length === 0 ? <p className={css.feedEmpty}>{t('boardNoEntries')}</p> : null}
            {column.entries.map(entry => (
              <EntryRow
                key={entry.id}
                entry={entry}
                active={activeEntryId === entry.id || relatedEntryIds?.has(entry.id) === true}
                onHover={onHoverEntry}
                onOpen={onOpenEntry}
                t={t}
              />
            ))}
            {column.hasMore ? (
              <Button
                size="sm"
                variant="ghost"
                className={css.loadOlder}
                disabled={loadingOlder}
                onClick={() => { onLoadOlder(column) }}
              >
                {t('boardLoadOlder')}
              </Button>
            ) : null}
          </div>
          <ColumnDock
            column={column}
            manageSession={manageSession}
            t={t}
            expanded={false}
            onExpandedChange={setDockExpanded}
          />
        </>
      )}
    </section>
  )
}

/**
 * Render the global board.
 * @param props - snapshot, callbacks, and copy.
 * @returns the board surface.
 */
export function GroupBoard({
  snapshot, loading, error, selectedGroupId, busy = false, onSelectGroup, onCreateGroup, onRenameGroup,
  onDeleteGroup, onAddMember, onOpenEntry, onOpenSession, showSystem = false, onShowSystemChange,
  linkedOnly = false, onLinkedOnlyChange, onLoadOlder, loadingOlder, manageSession, t,
}: GroupBoardProps): ReactNode {
  const [activeEntryId, setActiveEntryId] = useState<string | undefined>(undefined)
  const [activeFlowId, setActiveFlowId] = useState<string | undefined>(undefined)
  const [sessionColors, setSessionColors] = useState<Record<string, number>>(() => readStoredColors())
  const group = snapshot?.group
  const linkedEntryIds = new Set(snapshot?.flows.flatMap(flow => [flow.fromEntryId, flow.toEntryId]) ?? [])
  const columns = snapshot === undefined ? [] : sortColumnsByActivity(snapshot.columns.map(column => {
    const entries = column.entries.filter(entry =>
      (showSystem || entry.kind !== 'system-input') && (!linkedOnly || linkedEntryIds.has(entry.id)))
    if (entries.length === column.entries.length) return column
    return { ...column, entries, latestActivityAt: entries.reduce((latest, entry) => Math.max(latest, entry.at), 0) }
  }))
  // Entry ids change the anchor geometry even when the column order is stable.
  const columnKey = columns.map(column => column.sessionId).join('|')
  useEffect(() => {
    const ids = columns.map(column => column.sessionId)
    setSessionColors(current => {
      const used = new Set(ids.map(id => accentFor(current, id)))
      let changed = false
      const next = { ...current }
      for (const id of ids) {
        if (Object.hasOwn(next, id)) continue
        const available = SESSION_ACCENTS.map((_, index) => index).filter(index => !used.has(index))
        const pool = available.length === 0 ? SESSION_ACCENTS.map((_, index) => index) : available
        const index = pool[Math.floor(Math.random() * pool.length)] ?? 0
        next[id] = index
        used.add(index)
        changed = true
      }
      if (!changed) return current
      writeStoredColors(next)
      return next
    })
  }, [columnKey])

  const changeSessionColor = (sessionId: string, index: number): void => {
    setSessionColors(current => {
      const next = { ...current, [sessionId]: index }
      writeStoredColors(next)
      return next
    })
  }

  const layoutKey = columns.map(column => `${column.sessionId}:${column.entries.map(item => item.id).join(',')}`).join('|')

  const relatedEntryIds = (() => {
    const ids = new Set<string>()
    const flows = snapshot?.flows ?? []
    if (activeEntryId !== undefined) {
      ids.add(activeEntryId)
      for (const flow of flows) {
        if (flow.fromEntryId === activeEntryId) ids.add(flow.toEntryId)
        else if (flow.toEntryId === activeEntryId) ids.add(flow.fromEntryId)
      }
    }
    if (activeFlowId !== undefined) {
      for (const flow of flows) {
        if (flow.id !== activeFlowId) continue
        ids.add(flow.fromEntryId)
        ids.add(flow.toEntryId)
      }
    }
    return ids.size === 0 ? undefined : ids
  })()

  const hoverEntry = (entryId: string | undefined): void => {
    setActiveEntryId(entryId)
    if (entryId !== undefined) setActiveFlowId(undefined)
  }

  return (
    <div className={css.board} data-daybreak-sentinel-board>
      <header className={css.header}>
        <div className={css.headerText}>
          <h1 className={css.title}>{t('boardTitle')}</h1>
          <p className={css.hint}>{t('boardHint')}</p>
        </div>
        <div className={css.toolbar}>
          <div className={css.boardToggles}>
            <label className={css.systemToggle} title={t('boardShowSystem')}>
              <span>{t('boardShowSystem')}</span>
              <Switch
                checked={showSystem}
                onChange={(next) => { onShowSystemChange?.(next) }}
                label={t('boardShowSystem')}
                disabled={onShowSystemChange === undefined}
                className={css.blueSwitch}
              />
            </label>
            <label className={css.systemToggle} title={t('boardShowLinkedOnly')}>
              <span>{t('boardShowLinkedOnly')}</span>
              <Switch
                checked={linkedOnly}
                onChange={(next) => { onLinkedOnlyChange?.(next) }}
                label={t('boardShowLinkedOnly')}
                disabled={onLinkedOnlyChange === undefined}
                className={css.blueSwitch}
              />
            </label>
          </div>
          {snapshot === undefined || snapshot.groups.length === 0 ? null : (
            <GroupSelector
              groups={snapshot.groups}
              selectedId={selectedGroupId ?? group?.id}
              busy={busy}
              onSelect={onSelectGroup}
              t={t}
            />
          )}
          {group === undefined ? null : (
            <Button
              size="sm"
              variant="ghost"
              icon={<IconEditOutlineRegular size={14} />}
              aria-label={t('groupRename')}
              title={t('groupRename')}
              disabled={busy}
              onClick={onRenameGroup}
            />
          )}
          <Button
            size="sm"
            variant="outline"
            icon={<IconUsersOutlineRegular size={14} />}
            disabled={busy || group === undefined}
            onClick={onAddMember}
          >
            {t('groupAddMember')}
          </Button>
          {group === undefined ? null : (
            <Button
              size="sm"
              variant="ghost"
              icon={<IconTrashOutlineRegular size={14} />}
              aria-label={t('groupDelete')}
              title={t('groupDelete')}
              disabled={busy}
              onClick={onDeleteGroup}
            />
          )}
          <Button
            size="sm"
            variant="primary"
            className={css.bluePrimary}
            icon={<IconPlusOutlineRegular size={14} />}
            disabled={busy}
            onClick={onCreateGroup}
          >
            {t('groupCreate')}
          </Button>
        </div>
      </header>
      {error === undefined ? null : <p className={css.failure} role="alert">{error}</p>}
      {loading && snapshot === undefined ? <p className={css.hint}>{t('boardLoading')}</p> : null}
      {snapshot === undefined ? null : group === undefined ? (
        <div className={css.emptyState} data-daybreak-sentinel-board-empty>
          <SessionGroupIcon />
          <p className={css.emptyTitle}>{t('boardEmptyTitle')}</p>
          <p className={css.emptyHint}>{t('boardEmptyHint')}</p>
          <Button variant="primary" size="sm" className={css.bluePrimary} disabled={busy} onClick={onCreateGroup}>{t('groupCreate')}</Button>
        </div>
      ) : (
        <div className={css.boardScroll}>
          {columns.length === 0 ? (
            <p className={css.boardEmptyColumns}>{t('boardNoColumns')}</p>
          ) : (
            <AnimatedRows
              className={css.columns ?? ''}
              rowKeys={columns.map(column => column.sessionId)}
              ready
              resetKey={group.id}
              role="list"
              label={t('boardTitle')}
            >
              {columns.map(column => (
                <BoardColumn
                  key={column.sessionId}
                  column={column}
                  activeEntryId={activeEntryId}
                  relatedEntryIds={relatedEntryIds}
                  loadingOlder={loadingOlder[column.sessionId] === true}
                  onHoverEntry={hoverEntry}
                  onOpenEntry={onOpenEntry}
                  onOpenSession={onOpenSession}
                  accentIndex={accentFor(sessionColors, column.sessionId)}
                  onAccentChange={(index) => { changeSessionColor(column.sessionId, index) }}
                  onLoadOlder={onLoadOlder}
                  manageSession={manageSession}
                  t={t}
                />
              ))}
              <GroupFlowRail
                flows={snapshot.flows}
                layoutKey={layoutKey}
                activeEntryId={activeEntryId}
                activeFlowId={activeFlowId}
                onHoverFlow={(flowId) => {
                  setActiveFlowId(flowId)
                  if (flowId !== undefined) setActiveEntryId(undefined)
                }}
              />
            </AnimatedRows>
          )}
        </div>
      )}
    </div>
  )
}

/** Props shared by the create and rename dialogs. */
export interface NameDialogProps {
  /** Whether the dialog is open. */
  readonly open: boolean
  /** Whether a request is in flight. */
  readonly busy: boolean
  /** Close command. */
  readonly onClose: () => void
  /** Submit one trimmed name. */
  readonly onSubmit: (name: string) => void | Promise<void>
  /** Board copy. */
  readonly t: DaybreakSentinelTranslate
}

/** Create-group dialog; a name only, and the group starts empty. */
export function CreateGroupDialog({ open, busy, onClose, onSubmit, t }: NameDialogProps): ReactNode {
  const [name, setName] = useState('')
  useEffect(() => { if (open) setName('') }, [open])
  const submit = (): void => {
    const value = name.trim()
    if (value === '' || busy) return
    void Promise.resolve(onSubmit(value))
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('boardCreateTitle')}
      closeLabel={t('boardClose')}
      footer={(
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t('boardCancel')}</Button>
          <Button variant="primary" size="sm" disabled={busy || name.trim() === ''} onClick={submit}>
            {t('boardCreateSubmit')}
          </Button>
        </>
      )}
    >
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('boardCreateName')}</span>
        <Input
          value={name}
          placeholder={t('groupCreatePlaceholder')}
          disabled={busy}
          data-modal-autofocus
          onChange={(event) => { setName(event.currentTarget.value) }}
        />
      </label>
    </Modal>
  )
}

/** Rename-group dialog. */
export function RenameGroupDialog({ open, initialName, busy, onClose, onSubmit, t }: NameDialogProps & {
  readonly initialName: string
}): ReactNode {
  const [name, setName] = useState(initialName)
  useEffect(() => { if (open) setName(initialName) }, [open, initialName])
  const submit = (): void => {
    const value = name.trim()
    if (value === '' || busy) return
    void Promise.resolve(onSubmit(value))
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('boardRenameTitle')}
      closeLabel={t('boardClose')}
      footer={(
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t('boardCancel')}</Button>
          <Button variant="primary" size="sm" disabled={busy || name.trim() === ''} onClick={submit}>
            {t('boardRenameSubmit')}
          </Button>
        </>
      )}
    >
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('boardCreateName')}</span>
        <Input
          value={name}
          disabled={busy}
          data-modal-autofocus
          onChange={(event) => { setName(event.currentTarget.value) }}
        />
      </label>
    </Modal>
  )
}

/** Delete-group confirmation; members become ungrouped and keep their data. */
export function DeleteGroupDialog({ open, groupName, busy, onClose, onConfirm, t }: {
  readonly open: boolean
  readonly groupName: string
  readonly busy: boolean
  readonly onClose: () => void
  readonly onConfirm: () => void | Promise<void>
  readonly t: DaybreakSentinelTranslate
}): ReactNode {
  return (
    <Modal
      open={open}
      onClose={onClose}
      tone="warning"
      title={t('boardDeleteTitle')}
      description={t('boardDeleteBody')}
      closeLabel={t('boardClose')}
      footer={(
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t('boardCancel')}</Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => { void Promise.resolve(onConfirm()) }}
          >
            {t('boardDeleteConfirm')}
          </Button>
        </>
      )}
    >
      <p className={css.dialogHint}>{groupName}</p>
    </Modal>
  )
}

/** Add-member dialog: search, multi-select, and removable current members. */
export function AddMemberDialog({ open, candidates, members, busy, loading, error, onClose, onAdd, onRemove, t }: {
  readonly open: boolean
  readonly candidates: readonly SessionInfo[]
  readonly members: readonly BoardMember[]
  readonly busy: boolean
  readonly loading: boolean
  readonly error?: string | undefined
  readonly onClose: () => void
  readonly onAdd: (sessionIds: readonly string[]) => void | Promise<void>
  readonly onRemove: (sessionId: string) => void | Promise<void>
  readonly t: DaybreakSentinelTranslate
}): ReactNode {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [confirming, setConfirming] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelected(new Set())
    setConfirming(undefined)
  }, [open])

  const memberIds = new Set(members.map(member => member.sessionId))
  const visible = filterCandidates(candidates, memberIds, query)
  const submit = (): void => {
    if (busy || selected.size === 0) return
    const ids = [...selected]
    void Promise.resolve(onAdd(ids)).then(() => { setSelected(new Set()) })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('boardAddTitle')}
      closeLabel={t('boardClose')}
      footer={(
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t('boardCancel')}</Button>
          <Button variant="primary" size="sm" disabled={busy || selected.size === 0} onClick={submit}>
            {t('boardAddSelected', { count: String(selected.size) })}
          </Button>
        </>
      )}
    >
      <div className={css.dialogBody}>
        <Input
          icon={<IconSearchOutlineRegular size={14} />}
          value={query}
          placeholder={t('boardAddSearch')}
          aria-label={t('boardAddSearch')}
          disabled={busy}
          data-modal-autofocus
          onChange={(event) => { setQuery(event.currentTarget.value) }}
        />
        <section className={css.dialogSection}>
          <h3 className={css.dialogSectionTitle}>{t('boardAddMembersSection')}</h3>
          <ul className={css.memberList}>
            {members.map(member => (
              <li key={member.sessionId} className={css.memberRow}>
                <span className={css.memberBody}>
                  <span className={css.memberName}>{member.title ?? member.sessionId}</span>
                  <span className={css.memberId}>{member.sessionId}</span>
                </span>
                <span className={css.memberActions}>
                  {confirming === member.sessionId ? (
                    <>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setConfirming(undefined) }}>
                        {t('boardCancel')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setConfirming(undefined)
                          void Promise.resolve(onRemove(member.sessionId))
                        }}
                      >
                        {t('boardRemoveConfirm')}
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setConfirming(member.sessionId) }}>
                      {t('groupRemoveMember')}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className={css.dialogSection}>
          <h3 className={css.dialogSectionTitle}>{t('boardAddCandidatesSection')}</h3>
          {error === undefined ? null : <p className={css.failure} role="alert">{error}</p>}
          {loading ? <p className={css.hint}>{t('boardLoading')}</p> : null}
          {!loading && visible.length === 0 ? <p className={css.hint}>{t('boardAddNone')}</p> : null}
          <ul className={css.candidateList}>
            {visible.map(session => (
              <li key={session.sessionId} className={css.candidateRow}>
                <label className={css.candidateCheck}>
                  <input
                    type="checkbox"
                    checked={selected.has(session.sessionId)}
                    disabled={busy}
                    onChange={() => { setSelected(current => toggleSelection(current, session.sessionId)) }}
                  />
                  <span className={css.candidateBody}>
                    <span className={css.candidateTitle}>{session.title ?? session.sessionId}</span>
                    <span className={css.candidateMeta}>{session.sessionId}</span>
                  </span>
                </label>
                {session.groupId === undefined ? null : (
                  <Tag tone="warning">{session.groupName ?? t('boardAddOtherGroup')}</Tag>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Modal>
  )
}
