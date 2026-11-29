/**
 * ElyH session groups: one group per session, owner-managed membership, and
 * the cross-session boundary every session tool and targeted definition uses.
 *
 * @module @elysia/context-gate/groups
 */

import type { ContextGateStore } from './state.ts'
import type { GroupOption, GroupPickerSnapshot, GroupSnapshot, SessionGroup } from './types.ts'
import { ContextGateError } from './errors.ts'

/** Maximum group name length in characters. */
const MAX_NAME = 80

/** Validate one group name. */
export function normalizeGroupName(value: unknown): string {
  if (typeof value !== 'string') throw new ContextGateError('GROUP_INVALID', 'session group name must be a string')
  const name = value.trim()
  if (name === '') throw new ContextGateError('GROUP_INVALID', 'session group name must not be blank')
  if (name.length > MAX_NAME) throw new ContextGateError('GROUP_INVALID', `session group name may not exceed ${String(MAX_NAME)} characters`)
  return name
}

/** Group operations backed by the gate document. */
export class GroupService {
  /** @param store - the shared gate document. */
  constructor(private readonly store: ContextGateStore) {}

  /** Every group the session owns or belongs to. */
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
      throw new ContextGateError('GROUP_UNKNOWN', `session group ${JSON.stringify(id)} does not exist`, { groupId: id })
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
      throw new ContextGateError(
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
    const selectedGroup = selectedGroupId === undefined ? undefined : this.store.group(selectedGroupId)
    const ownedGroupId = selectedGroup?.ownerSessionId === sessionId ? selectedGroupId : undefined
    return {
      options: this.options(),
      ...(selectedGroupId === undefined ? {} : { selectedGroupId }),
      ...(ownedGroupId === undefined ? {} : { ownedGroupId }),
    }
  }

  /** Snapshot limited to groups the caller owns or belongs to. */
  snapshotFor(sessionId: string): GroupSnapshot {
    const visible = new Set(this.store.groupsFor(sessionId).map(group => group.id))
    const all = this.snapshot()
    return {
      groups: all.groups.filter(group => visible.has(group.id)),
      sessionGroup: Object.fromEntries(
        Object.entries(this.store.groupMap()).filter(([, groupId]) => visible.has(groupId)),
      ),
    }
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

  /** Create one group owned by the caller. */
  async create(ownerSessionId: string, name: string): Promise<SessionGroup> {
    const existing = this.store.groupOf(ownerSessionId)
    if (existing !== undefined) {
      throw new ContextGateError('GROUP_INVALID', 'a session may belong to at most one session group', {
        sessionId: ownerSessionId,
        groupId: existing,
      })
    }
    // A session that owns a group it no longer belongs to (a document written by
    // an older build) still counts as associated: it must delete that group
    // first, otherwise it would own two groups at once.
    const owned = this.store.groups().find(group => group.ownerSessionId === ownerSessionId)
    if (owned !== undefined) {
      throw new ContextGateError('GROUP_INVALID', 'the session still owns a session group; delete it before creating another', {
        sessionId: ownerSessionId,
        groupId: owned.id,
      })
    }
    return await this.store.createGroup(ownerSessionId, normalizeGroupName(name), Date.now())
  }

  /** Rename one group; owner only. */
  async rename(actorSessionId: string, groupId: string, name: string): Promise<SessionGroup> {
    this.requireOwner(actorSessionId, groupId)
    return await this.store.renameGroup(groupId, normalizeGroupName(name), Date.now())
  }

  /** Add one member; owner only. A session may belong to at most one group. */
  async addMember(actorSessionId: string, groupId: string, targetSessionId: string): Promise<SessionGroup> {
    this.requireOwner(actorSessionId, groupId)
    if (targetSessionId === '') throw new ContextGateError('GROUP_INVALID', 'target session id must not be blank')
    const current = this.store.groupOf(targetSessionId)
    if (current !== undefined && current !== groupId) {
      throw new ContextGateError('GROUP_INVALID', 'a session may belong to at most one session group', {
        sessionId: targetSessionId,
        groupId: current,
      })
    }
    return await this.store.addGroupMember(groupId, targetSessionId, Date.now())
  }

  /** Remove one member; owner only. The owner leaves by deleting the group. */
  async removeMember(actorSessionId: string, groupId: string, targetSessionId: string): Promise<void> {
    const group = this.requireOwner(actorSessionId, groupId)
    if (targetSessionId === group.ownerSessionId) {
      throw new ContextGateError('GROUP_INVALID', 'the group owner cannot be removed; delete the group instead', {
        sessionId: targetSessionId,
        groupId,
      })
    }
    await this.store.removeGroupMember(groupId, targetSessionId, Date.now())
  }

  /** Delete one group; members become ungrouped. Owner only. */
  async deleteGroup(actorSessionId: string, groupId: string): Promise<void> {
    this.requireOwner(actorSessionId, groupId)
    await this.store.deleteGroup(groupId)
  }

  /**
   * Move the caller's own session directly into a group it may join, or clear
   * its membership.
   *
   * Membership rule: only a session may change its own group, and it may switch
   * straight from one existing group to another without clearing to 无群组
   * first. Joining never requires ownership of the target group.
   *
   * Group-owner leave rule: when the caller owns its current group, leaving
   * hands ownership to the earliest-joined remaining member, so the group stays
   * manageable and is never left ownerless. A group the caller alone belonged to
   * is deleted, exactly as if its last member had deleted it. Management of
   * *other* members stays owner-only; this method never moves another session.
   * @param sessionId - the session changing its own membership.
   * @param groupId - target group identity, or null to leave every group.
   * @throws `GROUP_UNKNOWN` when the target group does not exist.
   */
  async assignSelf(sessionId: string, groupId: string | null): Promise<void> {
    const current = this.store.groupOf(sessionId)
    if (groupId === null) {
      if (current === undefined) return
      await this.store.assignSessionGroup(sessionId, null, Date.now())
      return
    }
    if (current === groupId) return
    // Validate before writing so an unknown target leaves the current membership intact.
    this.requireGroup(groupId)
    await this.store.assignSessionGroup(sessionId, groupId, Date.now())
  }

  /** Owner-only group mutation guard. */
  private requireOwner(actorSessionId: string, groupId: string): SessionGroup {
    const group = this.requireGroup(groupId)
    if (group.ownerSessionId !== actorSessionId) {
      throw new ContextGateError('GROUP_FORBIDDEN', 'only the group owner may manage it', {
        sessionId: actorSessionId, groupId,
      })
    }
    return group
  }
}