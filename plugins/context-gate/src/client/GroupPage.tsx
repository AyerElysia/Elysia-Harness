/**
 * Session-group management page and the compact new-conversation group
 * picker. The picker mirrors the official workspace chip: one row-height
 * control, a menu for the groups, and creation only after an explicit choice.
 *
 * @module @elysia/context-gate/client/GroupPage
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconCloseOutlineRegular, IconPlusOutlineRegular, Menu,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { GroupApi } from './api.ts'
import type { GroupPickerSnapshot, GroupSnapshot } from '../types.ts'
import type { ContextGateTranslate } from './ContextGateView.tsx'
import { describeFailure } from './errors.ts'
import { currentSession, groupedSession, refreshSessionGroup, setGroupRefresher } from './session-state.ts'
import { SessionGroupIcon } from './SessionGroupIcon.tsx'
import css from './ContextGatePage.module.css'

/** Menu id for the explicit "no group" row. */
const NO_GROUP = '::no-group'
/** Menu id for the creation row pinned below the list. */
const CREATE_GROUP = '::create-group'

/** Renderless tracker that feeds the active Session and its group membership. */
export function GroupTracker({ api, sessionId, t, useSessions }: {
  readonly api: GroupApi
  readonly sessionId: string
  readonly t: ContextGateTranslate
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
      // Keep currentSession for the group page: opening the sidebar panel
      // unmounts this tracker, but the panel still manages this session.
    }
  }, [api, sessionId, activeMain])
  return (
    <span className={css.headerGroupSlot} data-context-gate-header-group>
      <GroupPicker api={api} sessionId={sessionId} t={t} />
    </span>
  )
}

/** New-conversation and management-page group picker: one compact chip, menu,
 * and one-line creation. */
export function GroupPicker({ api, sessionId, t, onChange }: {
  readonly api: GroupApi
  readonly sessionId: string
  readonly t: ContextGateTranslate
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
    { type: 'label', id: 'context-gate-group-label', text: t('groupPickerLabel') },
  ]
  if (snapshot?.ownedGroupId !== undefined) {
    items.push({ type: 'label', id: 'context-gate-group-owner-hint', text: t('groupOwnerLeaveHint') })
  }
  items.push({ id: NO_GROUP, label: t('groupNone') })
  if (options.length > 0) {
    items.push({ type: 'separator', id: 'context-gate-group-separator' })
    for (const option of options) {
      items.push({
        id: option.id,
        label: option.name,
        icon: <SessionGroupIcon />,
      })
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
    <div className={css.groupPicker} data-context-gate-group-picker data-busy={busy || undefined}>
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
            disabled: busy || selectedGroupId !== undefined,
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

/** Sidebar main panel that manages session groups. */
export function GroupPage({ api, t, useSessions }: {
  readonly api: GroupApi
  readonly t: ContextGateTranslate
  readonly useSessions: PropsRuntime<'main'>['useSessions']
}): ReactNode {
  // `retainedBy.mainView` names the Session while the Conversation is mounted.
  // Opening this panel unmounts it, so fall back to the tracker's retained id.
  const retainedSessionId = useSessions(state => Object.values(state.byId)
    .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id) as string | undefined
  const sessionId = retainedSessionId ?? currentSession.getSnapshot()
  const [snapshot, setSnapshot] = useState<GroupSnapshot | undefined>(undefined)
  const [member, setMember] = useState('')
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<string | undefined>(undefined)
  const [renaming, setRenaming] = useState<{ readonly id: string; readonly value: string } | undefined>(undefined)

  // `surface` keeps the first read silent: a brand-new Conversation may not be
  // Catalogue-visible yet, and an empty group list is not a failure. A real
  // refusal is shown only after a gesture.
  const load = useCallback(async (surface = false): Promise<void> => {
    if (sessionId === undefined) return
    try {
      setSnapshot(await api.groups(sessionId))
    } catch (error: unknown) {
      if (surface) setFailure(describeFailure(error, t))
    }
  }, [api, sessionId, t])
  useEffect(() => {
    setSnapshot(undefined)
    setFailure(undefined)
    void load()
  }, [load])

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setFailure(undefined)
    try {
      await action()
      await load(true)
      if (sessionId !== undefined) refreshSessionGroup(sessionId)
    } catch (error: unknown) {
      setFailure(describeFailure(error, t))
    } finally {
      setBusy(false)
    }
  }

  if (sessionId === undefined) {
    return <div className={css.page} data-context-gate-groups><p className={css.hint}>{t('groupNoCurrent')}</p></div>
  }

  const groups = snapshot?.groups ?? []
  const ownedGroup = groups.find(group => group.ownerSessionId === sessionId)

  return (
    <div className={css.page} data-context-gate-groups>
      <section className={css.section}>
        <h2 className={css.sectionTitle}>{t('groupsTitle')}</h2>
        <p className={css.hint}>{t('groupsHint')}</p>
        {failure === undefined ? null : <p className={css.failure} role="alert">{failure}</p>}
        <div className={css.inline} data-context-gate-group-switch>
          <span className={css.inlineLabel}>{t('groupCurrentLabel')}</span>
          <GroupPicker
            api={api}
            sessionId={sessionId}
            t={t}
            onChange={() => { void load(true) }}
          />
        </div>
        <p className={css.hint}>{t('groupSwitchHint')}</p>
        {groups.length === 0 ? <p className={css.hint}>{t('groupEmpty')}</p> : null}
        <ul className={css.contextList}>
          {groups.map(group => (
            <li key={group.id} className={css.contextRow} data-group-id={group.id}>
              <span className={css.badgeRow}>
                {renaming?.id === group.id ? (
                  <input
                    className={css.input}
                    value={renaming.value}
                    onChange={(event) => { setRenaming({ id: group.id, value: event.currentTarget.value }) }}
                  />
                ) : <span className={css.contextName}>{group.name}</span>}
                <span className={css.badgeMuted}>{group.ownerSessionId === sessionId ? t('groupOwner') : t('groupMember')}</span>
              </span>
              <p className={css.contextDescription}>{t('groupMembers')}</p>
              <ul>
                {group.members.map(memberInfo => (
                  <li key={memberInfo.sessionId}>
                    <code className={css.contextId}>{memberInfo.title ?? memberInfo.sessionId}</code>
                    {group.ownerSessionId === sessionId && memberInfo.sessionId !== sessionId ? (
                      <button
                        type="button"
                        className={css.secondary}
                        disabled={busy}
                        onClick={() => { void run(() => api.removeMember(sessionId, group.id, memberInfo.sessionId)) }}
                      >{t('groupRemoveMember')}</button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <span className={css.formActions}>
                {group.ownerSessionId !== sessionId ? null : renaming?.id === group.id ? (
                  <>
                    <button
                      type="button"
                      className={css.secondary}
                      onClick={() => {
                        if (renaming.value.trim() === '') return
                        void run(async () => {
                          await api.rename(sessionId, group.id, renaming.value.trim())
                          setRenaming(undefined)
                        })
                      }}
                    >{t('save')}</button>
                    <button type="button" className={css.secondary} onClick={() => { setRenaming(undefined) }}>{t('cancel')}</button>
                  </>
                ) : (
                  <button type="button" className={css.secondary} disabled={busy} onClick={() => { setRenaming({ id: group.id, value: group.name }) }}>{t('groupRename')}</button>
                )}
                <button
                  type="button"
                  className={css.secondary}
                  disabled={busy}
                  onClick={() => {
                    if (confirming !== group.id) { setConfirming(group.id); return }
                    setConfirming(undefined)
                    void run(() => api.remove(sessionId, group.id))
                  }}
                >{confirming === group.id ? t('confirmDelete') : t('groupDelete')}</button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className={css.section}>
        <h2 className={css.sectionTitle}>{t('groupAddMember')}</h2>
        <div className={css.groupCreate}>
          <input className={css.input} value={member} placeholder={t('groupMemberId')} onChange={(event) => { setMember(event.currentTarget.value) }} />
          <button
            type="button"
            className={css.secondary}
            disabled={busy || member.trim() === '' || ownedGroup === undefined}
            onClick={() => {
              if (ownedGroup === undefined) return
              void run(async () => { await api.addMember(sessionId, ownedGroup.id, member.trim()); setMember('') })
            }}
          >{t('groupAddMember')}</button>
        </div>
        <p className={css.hint}>{t('groupAddHint')}</p>
      </section>
    </div>
  )
}