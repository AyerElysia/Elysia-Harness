/**
 * Session-group surfaces. `GroupPage` is the global, ownerless board: it reads
 * one group snapshot at a time, long-polls for revisions, and owns every
 * mutation and dialog. It never reads a current session or a session store.
 * `GroupPicker` and `GroupTracker` remain for the new-conversation hero and
 * the conversation header, where membership of the creating session matters.
 *
 * @module @elysium/daybreak-sentinel/client/GroupPage
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconCloseOutlineRegular, IconPlusOutlineRegular, Menu,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { GroupApi, GroupBoardApi } from './api.ts'
import type { GroupPickerSnapshot } from '../types.ts'
import type {
  GroupBoardColumn, GroupBoardEntry, GroupBoardEntryDetail, GroupBoardSnapshot,
} from '../group-board-types.ts'
import type { SessionInfo } from '../types.ts'
import type { DaybreakSentinelTranslate } from './DaybreakSentinelView.tsx'
import { describeFailure } from './errors.ts'
import { currentSession, groupedSession, refreshSessionGroup, setGroupRefresher } from './session-state.ts'
import { SessionGroupIcon } from './SessionGroupIcon.tsx'
import {
  AddMemberDialog, CreateGroupDialog, DeleteGroupDialog, GroupBoard, RenameGroupDialog, type BoardMember,
} from './GroupBoard.tsx'
import { GroupBoardDetail } from './GroupBoardDetail.tsx'
import css from './DaybreakSentinelPage.module.css'

/** Menu id for the explicit "no group" row. */
const NO_GROUP = '::no-group'
/** Menu id for the creation row pinned below the list. */
const CREATE_GROUP = '::create-group'
/** The exclusive older-page cursor is an event entry's seq, when one exists. */
function oldestEntrySeq(entries: readonly GroupBoardEntry[]): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const ref = entries[index]?.detailRef
    if (ref?.kind === 'session-event') return String(ref.seq)
  }
  return undefined
}
/** Local key that remembers the last viewed board. */
const STORAGE_KEY = 'elyh.daybreak-sentinel.board.group'
/** Local key for system-prompt card visibility; hidden by default. */
const SHOW_SYSTEM_KEY = 'elyh.daybreak-sentinel.board.showSystem'
/** Local key for the linked-only entry filter; off by default. */
const LINKED_ONLY_KEY = 'elyh.daybreak-sentinel.board.linkedOnly'

function readStoredGroup(): string | undefined {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

function writeStoredGroup(groupId: string | undefined): void {
  try {
    if (groupId === undefined) window.localStorage.removeItem(STORAGE_KEY)
    else window.localStorage.setItem(STORAGE_KEY, groupId)
  } catch {
    // Private mode or a blocked storage partition keeps the in-memory choice.
  }
}

function readStoredShowSystem(): boolean {
  try {
    return window.localStorage.getItem(SHOW_SYSTEM_KEY) === '1'
  } catch {
    return false
  }
}

function writeStoredShowSystem(show: boolean): void {
  try {
    window.localStorage.setItem(SHOW_SYSTEM_KEY, show ? '1' : '0')
  } catch {
    // Private mode or a blocked storage partition keeps the in-memory choice.
  }
}

function readStoredLinkedOnly(): boolean {
  try {
    return window.localStorage.getItem(LINKED_ONLY_KEY) === '1'
  } catch {
    return false
  }
}

function writeStoredLinkedOnly(linkedOnly: boolean): void {
  try {
    window.localStorage.setItem(LINKED_ONLY_KEY, linkedOnly ? '1' : '0')
  } catch {
    // Private mode or a blocked storage partition keeps the in-memory choice.
  }
}

/** Renderless tracker that feeds the active Session and its group membership. */
export function GroupTracker({ api, sessionId, t, useSessions }: {
  readonly api: GroupApi
  readonly sessionId: string
  readonly t: DaybreakSentinelTranslate
  readonly useSessions: PropsRuntime<'conversation.session.header.utilities'>['useSessions']
}): ReactNode {
  // The tracker is mounted by the Conversation, so this read is the selected
  // main-view session; it only prevents a stale tracker from winning after a
  // rapid session switch.
  const activeMain = useSessions(state => Object.values(state.byId)
    .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id)
  useEffect(() => {
    // The tracker mounts from the selected Conversation; a tracker for a
    // session that lost the main view must not overwrite the newer selection.
    if (activeMain !== undefined && activeMain !== sessionId) return
    currentSession.set(sessionId)
    let alive = true
    const check = async (): Promise<void> => {
      try {
        const snapshot = await api.groups(sessionId)
        if (alive) groupedSession.set(snapshot.sessionGroup[sessionId] !== undefined)
      } catch {
        // A group read failure must not hide tabs for a session that is
        // already grouped; the next mount or mutation retries.
      }
    }
    setGroupRefresher((id) => {
      if (id === sessionId) void check()
    })
    void check()
    return () => {
      alive = false
      setGroupRefresher(() => {})
      // Keep currentSession for conversation tabs: opening the sidebar panel
      // unmounts this tracker, while the board reads no session identity.
    }
  }, [api, sessionId, activeMain])
  return (
    <span className={css.headerGroupSlot} data-daybreak-sentinel-header-group>
      <GroupPicker api={api} sessionId={sessionId} t={t} />
    </span>
  )
}

/** New-conversation group picker: one compact chip and one-line creation. */
export function GroupPicker({ api, sessionId, t, onChange }: {
  readonly api: GroupApi
  readonly sessionId: string
  readonly t: DaybreakSentinelTranslate
  /** Notified after every successful membership or creation change. */
  readonly onChange?: () => void
}): ReactNode {
  const [snapshot, setSnapshot] = useState<GroupPickerSnapshot | undefined>(undefined)
  const [menuOpen, setMenuOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const next = await api.picker(sessionId)
      setSnapshot(next)
      groupedSession.set(next.selectedGroupId !== undefined)
    } catch {
      // A blank Session may not be Catalogue-visible yet. The picker stays
      // usable (create or select) and surfaces a real error only on a gesture.
      setSnapshot(previous => previous ?? { options: [] })
    }
  }, [api, sessionId])

  useEffect(() => {
    setSnapshot(undefined)
    setFailure(undefined)
    setCreating(false)
    setMenuOpen(false)
    void load()
  }, [load])

  useEffect(() => {
    if (creating) inputRef.current?.focus()
  }, [creating])

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setFailure(undefined)
    try {
      await action()
      await load()
      refreshSessionGroup(sessionId)
      onChange?.()
    } catch (error: unknown) {
      setFailure(describeFailure(error, t))
    } finally {
      setBusy(false)
    }
  }

  const selectedGroupId = snapshot?.selectedGroupId
  const selected = selectedGroupId === undefined
    ? undefined
    : snapshot?.options.find(option => option.id === selectedGroupId)
  const label = selected?.name ?? t('groupNone')
  const options = snapshot?.options ?? []

  const items: MenuEntry[] = [
    { type: 'label', id: 'daybreak-sentinel-group-label', text: t('groupPickerLabel') },
    { id: NO_GROUP, label: t('groupNone') },
  ]
  if (options.length > 0) {
    items.push({ type: 'separator', id: 'daybreak-sentinel-group-separator' })
    for (const option of options) {
      items.push({ id: option.id, label: option.name, icon: <SessionGroupIcon /> })
    }
  }

  const submitCreate = (): void => {
    const value = name.trim()
    if (value === '' || busy) return
    void run(async () => {
      await api.create(sessionId, value)
      setName('')
      setCreating(false)
    })
  }

  const chip = (
    <button
      type="button"
      className={css.groupChip}
      aria-label={`${t('groupPickerLabel')}：${label}`}
      title={t('groupPickerLabel')}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      disabled={busy}
      onClick={() => {
        setFailure(undefined)
        setMenuOpen(open => !open)
        void load()
      }}
    >
      <SessionGroupIcon />
      <span className={css.groupChipLabel}>{label}</span>
      <IconChevronDownOutlineRegular className={css.groupChevron} size={12} />
    </button>
  )

  return (
    <div className={css.groupPicker} data-daybreak-sentinel-group-picker data-busy={busy || undefined}>
      {creating ? (
        <form
          className={css.groupCreateInline}
          onSubmit={(event) => {
            event.preventDefault()
            submitCreate()
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            setCreating(false)
            setName('')
            setFailure(undefined)
          }}
        >
          <input
            ref={inputRef}
            className={css.groupCreateInput}
            value={name}
            placeholder={t('groupCreatePlaceholder')}
            aria-label={t('groupCreatePlaceholder')}
            disabled={busy}
            onChange={(event) => { setName(event.currentTarget.value) }}
          />
          <button
            type="submit"
            className={css.groupIconButton}
            aria-label={t('submit')}
            disabled={busy || name.trim() === ''}
          >
            <IconCheckOutlineRegular size={14} />
          </button>
          <button
            type="button"
            className={css.groupIconButton}
            aria-label={t('cancel')}
            disabled={busy}
            onClick={() => {
              setCreating(false)
              setName('')
              setFailure(undefined)
            }}
          >
            <IconCloseOutlineRegular size={14} />
          </button>
        </form>
      ) : (
        <Menu
          open={menuOpen}
          anchor={chip}
          items={items}
          footer={[{
            id: CREATE_GROUP,
            label: t('groupCreate'),
            icon: <IconPlusOutlineRegular size={16} />,
            disabled: busy,
          }]}
          selectedId={selectedGroupId ?? NO_GROUP}
          onSelect={(id) => {
            setMenuOpen(false)
            if (id === CREATE_GROUP) {
              setCreating(true)
              return
            }
            if (id === NO_GROUP) {
              void run(() => api.assign(sessionId, null))
              return
            }
            void run(() => api.assign(sessionId, id))
          }}
          onClose={() => { setMenuOpen(false) }}
          portal
          compact
          minWidthFromAnchor
          className={css.groupMenu}
        />
      )}
      {failure === undefined ? null : (
        <span className={css.groupFailure} role="alert" title={failure}>{failure}</span>
      )}
    </div>
  )
}

type BoardDialog = 'create' | 'rename' | 'delete' | 'add'

/** Global session-group board panel. */
export function GroupPage({ api, t, manageSession, openSession }: {
  readonly api: GroupBoardApi
  readonly t: DaybreakSentinelTranslate
  readonly manageSession?: ((sessionId: string, tab: 'events' | 'timers') => void) | undefined
  readonly openSession?: ((sessionId: string) => void) | undefined
}): ReactNode {
  const [snapshot, setSnapshot] = useState<GroupBoardSnapshot | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [selectedGroupId, setSelectedGroupId] = useState<string | undefined>(() => readStoredGroup())
  const [showSystem, setShowSystem] = useState<boolean>(() => readStoredShowSystem())
  const [linkedOnly, setLinkedOnly] = useState<boolean>(() => readStoredLinkedOnly())
  const [dialog, setDialog] = useState<BoardDialog | undefined>(undefined)
  const [candidates, setCandidates] = useState<readonly SessionInfo[] | undefined>(undefined)
  const [candidatesLoading, setCandidatesLoading] = useState(false)
  const [candidatesError, setCandidatesError] = useState<string | undefined>(undefined)
  const [activeEntry, setActiveEntry] = useState<GroupBoardEntry | undefined>(undefined)
  const [detail, setDetail] = useState<GroupBoardEntryDetail | undefined>(undefined)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | undefined>(undefined)
  const [loadingOlder, setLoadingOlder] = useState<Readonly<Record<string, boolean>>>({})
  const [cursors, setCursors] = useState<Readonly<Record<string, string | undefined>>>({})
  const detailSeq = useRef(0)
  const previousGroupId = useRef<string | undefined>(undefined)

  const groupId = snapshot?.group?.id

  const load = useCallback(async (requested: string | undefined, signal?: AbortSignal, surface = false): Promise<void> => {
    try {
      const next = await api.board(requested, signal)
      if (signal?.aborted === true) return
      if (previousGroupId.current !== next.group?.id) {
        previousGroupId.current = next.group?.id
        setCursors({})
      }
      // Silent revision refreshes must not drop pages the user already loaded:
      // keep entries older than the refreshed window, deduplicated by id.
      setSnapshot(previous => {
        if (previous === undefined || previous.group?.id !== next.group?.id) return next
        return {
          ...next,
          columns: next.columns.map(column => {
            const before = previous.columns.find(item => item.sessionId === column.sessionId)
            if (before === undefined) return column
            const nextIds = new Set(column.entries.map(item => item.id))
            const oldestNext = column.entries[column.entries.length - 1]?.at ?? Number.POSITIVE_INFINITY
            const older = before.entries.filter(item => !nextIds.has(item.id) && item.at < oldestNext)
            if (older.length === 0) return column
            return {
              ...column,
              entries: [...column.entries, ...older],
              hasMore: column.hasMore || before.hasMore,
            }
          }),
        }
      })
      setLoading(false)
      setError(undefined)
      if (next.group !== undefined) {
        setSelectedGroupId(next.group.id)
        writeStoredGroup(next.group.id)
      }
    } catch (caught: unknown) {
      if (signal?.aborted === true) return
      setLoading(false)
      if (surface) setError(describeFailure(caught, t))
    }
  }, [api, t])

  useEffect(() => {
    const controller = new AbortController()
    void load(readStoredGroup(), controller.signal, true)
    return () => { controller.abort() }
  }, [load])

  // Long poll the Host's revision so activity appears without a timer sweep.
  useEffect(() => {
    if (snapshot === undefined) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const revision = snapshot.revision
    const tick = async (): Promise<void> => {
      try {
        const next = await api.wait(revision, controller.signal)
        if (controller.signal.aborted) return
        if (next === revision) {
          timer = setTimeout(() => { void tick() }, 1000)
          return
        }
        await load(snapshot.group?.id, controller.signal, false)
      } catch {
        if (controller.signal.aborted) return
        timer = setTimeout(() => { void tick() }, 1500)
      }
    }
    void tick()
    return () => {
      controller.abort()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [api, load, snapshot])

  const refreshCandidates = useCallback(async (id: string): Promise<void> => {
    setCandidatesLoading(true)
    setCandidatesError(undefined)
    try {
      const result = await api.candidates(id)
      setCandidates(result.sessions)
    } catch (caught: unknown) {
      setCandidatesError(describeFailure(caught, t))
    } finally {
      setCandidatesLoading(false)
    }
  }, [api, t])

  const selectGroup = (id: string): void => {
    setSelectedGroupId(id)
    writeStoredGroup(id)
    void load(id, undefined, true)
  }

  const createGroup = async (name: string): Promise<void> => {
    const before = new Set(snapshot?.groups.map(group => group.id) ?? [])
    setBusy(true)
    setError(undefined)
    try {
      const next = await api.createGroup(name)
      setSnapshot(next)
      setLoading(false)
      // The Host selects the created group in its reply; fall back to diffing
      // group ids so a newer Host that keeps the old selection still lands on it.
      const created = next.group ?? next.groups.find(group => !before.has(group.id))
      if (created !== undefined) {
        setSelectedGroupId(created.id)
        writeStoredGroup(created.id)
        if (next.group?.id !== created.id) setSnapshot(await api.board(created.id))
      }
      setDialog(undefined)
    } catch (caught: unknown) {
      setError(describeFailure(caught, t))
    } finally {
      setBusy(false)
    }
  }

  const renameGroup = async (name: string): Promise<void> => {
    if (groupId === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      const next = await api.renameGroup(groupId, name)
      setSnapshot(next)
      setDialog(undefined)
    } catch (caught: unknown) {
      setError(describeFailure(caught, t))
    } finally {
      setBusy(false)
    }
  }

  const deleteGroup = async (): Promise<void> => {
    if (groupId === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      const next = await api.deleteGroup(groupId)
      if (readStoredGroup() === groupId) writeStoredGroup(undefined)
      setSelectedGroupId(next.group?.id)
      writeStoredGroup(next.group?.id)
      setSnapshot(next)
      setDialog(undefined)
    } catch (caught: unknown) {
      setError(describeFailure(caught, t))
    } finally {
      setBusy(false)
    }
  }

  const addMembers = async (sessionIds: readonly string[]): Promise<void> => {
    if (groupId === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      const next = await api.addMembers(groupId, sessionIds)
      setSnapshot(next)
      setDialog(undefined)
    } catch (caught: unknown) {
      setError(describeFailure(caught, t))
    } finally {
      setBusy(false)
    }
  }

  const removeMember = async (sessionId: string): Promise<void> => {
    if (groupId === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      const next = await api.removeMember(groupId, sessionId)
      setSnapshot(next)
      await refreshCandidates(groupId)
    } catch (caught: unknown) {
      setError(describeFailure(caught, t))
    } finally {
      setBusy(false)
    }
  }

  const openAddMember = (): void => {
    if (groupId === undefined) return
    setCandidates(undefined)
    setCandidatesError(undefined)
    setDialog('add')
    void refreshCandidates(groupId)
  }

  const openEntry = async (entry: GroupBoardEntry): Promise<void> => {
    if (groupId === undefined) return
    const seq = ++detailSeq.current
    setActiveEntry(entry)
    setDetail(undefined)
    setDetailError(undefined)
    setDetailLoading(true)
    try {
      const result = await api.entry(groupId, entry.sessionId, entry.id)
      if (seq !== detailSeq.current) return
      setDetail(result)
    } catch (caught: unknown) {
      if (seq === detailSeq.current) setDetailError(describeFailure(caught, t))
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false)
    }
  }

  const closeEntry = (): void => {
    detailSeq.current += 1
    setActiveEntry(undefined)
    setDetail(undefined)
    setDetailError(undefined)
    setDetailLoading(false)
  }

  const loadOlder = async (column: GroupBoardColumn): Promise<void> => {
    if (groupId === undefined) return
    setLoadingOlder(previous => ({ ...previous, [column.sessionId]: true }))
    try {
      // The Host cursor is exclusive: the seq of the oldest loaded event entry.
      // Seed it on the first click from the column itself, then reuse the next
      // cursor the Host returns.
      const before = cursors[column.sessionId] ?? oldestEntrySeq(column.entries)
      const page = await api.column(groupId, column.sessionId, before)
      setSnapshot(current => {
        if (current === undefined) return current
        return {
          ...current,
          columns: current.columns.map(item => {
            if (item.sessionId !== column.sessionId) return item
            const existing = new Set(item.entries.map(entry => entry.id))
            return {
              ...item,
              entries: [...item.entries, ...page.entries.filter(entry => !existing.has(entry.id))],
              hasMore: page.hasMore,
            }
          }),
        }
      })
      setCursors(previous => ({ ...previous, [column.sessionId]: page.next }))
    } catch (caught: unknown) {
      setError(describeFailure(caught, t))
    } finally {
      setLoadingOlder(previous => {
        const next = { ...previous }
        delete next[column.sessionId]
        return next
      })
    }
  }

  const members: readonly BoardMember[] = (snapshot?.group?.memberSessionIds ?? []).map((sessionId) => ({
    sessionId,
    title: snapshot?.columns.find(column => column.sessionId === sessionId)?.title,
  }))

  return (
    <div className={css.groupPageHost} data-daybreak-sentinel-groups>
      <GroupBoard
        snapshot={snapshot}
        loading={loading}
        error={error}
        selectedGroupId={groupId ?? selectedGroupId}
        busy={busy}
        onSelectGroup={selectGroup}
        onCreateGroup={() => { setDialog('create') }}
        onRenameGroup={() => { setDialog('rename') }}
        onDeleteGroup={() => { setDialog('delete') }}
        onAddMember={openAddMember}
        onOpenEntry={(entry) => { void openEntry(entry) }}
        onOpenSession={openSession}
        showSystem={showSystem}
        onShowSystemChange={(next) => { setShowSystem(next); writeStoredShowSystem(next) }}
        linkedOnly={linkedOnly}
        onLinkedOnlyChange={(next) => { setLinkedOnly(next); writeStoredLinkedOnly(next) }}
        onLoadOlder={(column) => { void loadOlder(column) }}
        loadingOlder={loadingOlder}
        manageSession={manageSession}
        t={t}
      />
      <CreateGroupDialog
        open={dialog === 'create'}
        busy={busy}
        onClose={() => { setDialog(undefined) }}
        onSubmit={createGroup}
        t={t}
      />
      <RenameGroupDialog
        open={dialog === 'rename'}
        initialName={snapshot?.group?.name ?? ''}
        busy={busy}
        onClose={() => { setDialog(undefined) }}
        onSubmit={renameGroup}
        t={t}
      />
      <DeleteGroupDialog
        open={dialog === 'delete'}
        groupName={snapshot?.group?.name ?? ''}
        busy={busy}
        onClose={() => { setDialog(undefined) }}
        onConfirm={deleteGroup}
        t={t}
      />
      <AddMemberDialog
        open={dialog === 'add'}
        candidates={candidates ?? []}
        members={members}
        busy={busy}
        loading={candidatesLoading}
        error={candidatesError}
        onClose={() => { setDialog(undefined) }}
        onAdd={addMembers}
        onRemove={removeMember}
        t={t}
      />
      <GroupBoardDetail
        open={activeEntry !== undefined}
        entry={activeEntry}
        detail={detail}
        loading={detailLoading}
        error={detailError}
        onClose={closeEntry}
        t={t}
      />
    </div>
  )
}
