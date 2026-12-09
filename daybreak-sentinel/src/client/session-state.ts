/**
 * Shared browser state for the Session currently shown and whether it belongs
 * to an ElyH session group. Daybreak Sentinel tabs exist only for grouped sessions.
 *
 * @module @elysium/daybreak-sentinel/client/session-state
 */

import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

/** The Session last shown by a Conversation; retained while the group panel is open. */
export const currentSession = createSnapshotStore<string | undefined>(undefined)

/** Whether the current Session belongs to a session group. */
export const groupedSession = createSnapshotStore(false)

let refresh: ((sessionId: string) => void) | undefined

/** Install the group membership refresher owned by the client assembly. */
export function setGroupRefresher(fn: (sessionId: string) => void): void {
  refresh = fn
}

/** Re-read one session's membership after a group mutation. */
export function refreshSessionGroup(sessionId: string): void {
  refresh?.(sessionId)
}