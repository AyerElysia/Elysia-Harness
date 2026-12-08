/**
 * ElyH session groups: ownerless global collections of sessions, the
 * membership boundary every session tool and targeted definition uses.
 *
 * A group has no owner or administrator. Any board action may manage any
 * group; a session belongs to at most one group and may be moved between them.
 * Existing persisted documents may still carry an `ownerSessionId`; it is
 * ignored on read and never written again.
 *
 * @module @elysium/daybreak-sentinel/groups
 */

import type { DaybreakSentinelStore } from './state.ts'
import type { GroupOption, GroupPickerSnapshot, GroupSnapshot, SessionGroup } from './types.ts'
import { DaybreakSentinelError } from './errors.ts'

/** Maximum group name length in characters. */
const MAX_NAME = 80

/** Validate one group name. */
export function normalizeGroupName(value: unknown): string {
  if (typeof value !== 'string') throw new DaybreakSentinelError('GROUP_INVALID', 'session group name must be a string')
  const name = value.trim()
  if (name === '') throw new DaybreakSentinelError('GROUP_INVALID', 'session group name must not be blank')
  if (name.length > MAX_NAME) throw new DaybreakSentinelError('GROUP_INVALID', `session group name may not exceed ${String(MAX_NAME)} characters`)
  return name
}

/** Group operations backed by the gate document. */
export class GroupService {
  /** @param store - the shared gate document. */
  constructor(private readonly store: DaybreakSentinelStore) {}

  /** Every group the session belongs to (at most one). */
  forSession(sessionId: string): readonly SessionGroup[] {
    return this.store.groupsFor(sessionId)
  }

  /** One session's group id, when grouped. */
  groupIdOf(sessionId: string): string | undefined {
    return this.store.groupOf(sessionId)
  }

  /** Resolve one group or fail with a stable refusal. */
  requireGroup(id: string): SessionGroup {
    const group = this.store.group(id)
    if (group === undefined) {
      throw new DaybreakSentinelError('GROUP_UNKNOWN', `session group ${JSON.stringify(id)} does not exist`, { groupId: id })
    }
    return group
  }

  /** Whether both sessions share one group; self always passes. */
  sameGroup(left: string, right: string): boolean {
    if (left === right) return true
    const leftGroup = this.store.groupOf(left)
    return leftGroup !== undefined && leftGroup === this.store.groupOf(right)
  }

  /**
   * Assert a cross-session target is inside the caller's group.
   * @param caller - initiating session.
   * @param target - target session.
   * @throws `TARGET_OUT_OF_GROUP` when the target is outside; ungrouped callers may only target themselves.
   */
  assertSameGroup(caller: string, target: string): void {
    if (!this.sameGroup(caller, target)) {
      throw new DaybreakSentinelError(
        'TARGET_OUT_OF_GROUP',
        `session ${JSON.stringify(target)} is outside the caller's session group`,
        { callerSessionId: caller, targetSessionId: target },
      )
    }
  }

  /**
   * Every group name that may be joined from the new-conversation picker.
   * Only identity and display name leave the Host; members stay scoped.
   */
  options(): readonly GroupOption[] {
    return this.store.groups().map(group => ({ id: group.id, name: group.name }))
  }

  /** Picker payload for one session: every joinable group plus its current membership. */
  picker(sessionId: string): GroupPickerSnapshot {
    const selectedGroupId = this.store.groupOf(sessionId)
    return {
      options: this.options(),
      ...(selectedGroupId === undefined ? {} : { selectedGroupId }),
    }
  }

  /** Snapshot for the management page: every global group and its members. */
  snapshotFor(_sessionId: string): GroupSnapshot {
    return this.snapshot()
  }

  /** Snapshot used by the management page; includes every group. */
  private snapshot(): GroupSnapshot {
    return {
      groups: this.store.groups().map(group => ({
        ...group,
        members: group.memberSessionIds.map(sessionId => ({
          sessionId,
          running: false,
          blank: false,
          updatedAt: group.updatedAt,
          groupId: group.id,
          groupName: group.name,
        })),
      })),
      sessionGroup: { ...this.store.groupMap() },
    }
  }

  /**
   * Create one global group and join the caller to it. A caller already in
   * another group is moved out of it, preserving the one-group invariant.
   */
  async create(sessionId: string, name: string): Promise<SessionGroup> {
    const group = await this.store.createGroup(normalizeGroupName(name), Date.now())
    return await this.store.addGroupMember(group.id, sessionId, Date.now())
  }

  /** Rename one group. Every board caller may rename any group. */
  async rename(_actorSessionId: string, groupId: string, name: string): Promise<SessionGroup> {
    this.requireGroup(groupId)
    return await this.store.renameGroup(groupId, normalizeGroupName(name), Date.now())
  }

  /** Add one member, moving it out of any previous group and into the target group. */
  async addMember(_actorSessionId: string, groupId: string, targetSessionId: string): Promise<SessionGroup> {
    this.requireGroup(groupId)
    if (typeof targetSessionId !== 'string' || targetSessionId.trim() === '') {
      throw new DaybreakSentinelError('GROUP_INVALID', 'target session id must not be blank')
    }
    return await this.store.addGroupMember(groupId, targetSessionId, Date.now())
  }

  /** Remove one member from a group; the session becomes ungrouped. */
  async removeMember(_actorSessionId: string, groupId: string, targetSessionId: string): Promise<void> {
    this.requireGroup(groupId)
    await this.store.removeGroupMember(groupId, targetSessionId, Date.now())
  }

  /** Delete one group; every member becomes ungrouped and keeps its own data. */
  async deleteGroup(_actorSessionId: string, groupId: string): Promise<void> {
    this.requireGroup(groupId)
    await this.store.deleteGroup(groupId)
  }

  /**
   * Move the caller's own session directly into a group, or clear its
   * membership. Joined groups need no ownership: any existing group is
   * joinable, and switching straight between groups needs no intermediate
   * ungrouped state.
   * @param sessionId - the session changing its own membership.
   * @param groupId - target group identity, or null to leave every group.
   * @throws `GROUP_UNKNOWN` when the target group does not exist.
   */
  async assignSelf(sessionId: string, groupId: string | null): Promise<void> {
    const current = this.store.groupOf(sessionId)
    if (groupId === null) {
      if (current === undefined) return
      await this.store.removeSessionFromAnyGroup(sessionId, Date.now())
      return
    }
    if (current === groupId) return
    // Validate before writing so an unknown target leaves the current membership intact.
    this.requireGroup(groupId)
    await this.store.addGroupMember(groupId, sessionId, Date.now())
  }
}
