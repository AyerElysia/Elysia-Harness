/**
 * Board projection: ownerless group shape, column ordering, session-send,
 * turn, and definition-create flows, history paging, and cold session reads.
 * The projection is driven by an in-memory evidence seam so the behavior is
 * asserted without a live Agent or Session Controller.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DaybreakSentinelStore } from '../src/state.ts'
import { GroupBoard, type BoardCatalogSession, type BoardEventRecord, type GroupBoardDeps } from '../src/group-board.ts'
import { RELAY_SECTION, RELAY_SOURCE } from '../src/context-bus.ts'
import { SESSION_ENVELOPE_SECTION, TURN_ENVELOPE_SECTION } from '../src/constants.ts'
import type { AbsenceTimer, EventLogEntry, EventRule, ResolvedContextKind, SessionGroup, TimerInstance } from '../src/types.ts'

interface BoardOptions {
  readonly groups?: readonly SessionGroup[]
  readonly events?: Readonly<Record<string, readonly BoardEventRecord[]>>
  readonly timers?: readonly TimerInstance[]
  readonly absences?: readonly AbsenceTimer[]
  readonly rules?: readonly EventRule[]
  readonly createdBy?: Readonly<Record<string, string>>
  readonly titles?: Readonly<Record<string, string>>
  readonly catalog?: readonly BoardCatalogSession[]
  readonly hasMore?: Readonly<Record<string, boolean>>
  readonly eventLog?: Readonly<Record<string, readonly EventLogEntry[]>>
}

function makeBoard(options: BoardOptions = {}): GroupBoard {
  const groups = options.groups ?? []
  const events = options.events ?? {}
  const deps: GroupBoardDeps = {
    groups: () => groups,
    group: id => groups.find(group => group.id === id),
    readEvents: async (sessionId, _maxMessages, _signal, throughSeq) => ({
      records: (events[sessionId] ?? []).filter(event => throughSeq === undefined || event.seq <= throughSeq),
      hasMore: options.hasMore?.[sessionId] ?? false,
    }),
    sessionCreatedBy: sessionId => options.createdBy?.[sessionId],
    titleOf: async sessionId => options.titles?.[sessionId],
    runningOf: () => false,
    timers: () => options.timers ?? [],
    absences: () => options.absences ?? [],
    rules: () => options.rules ?? [],
    contextKinds: () => [] as readonly ResolvedContextKind[],
    isSubscribed: () => false,
    queueBacklog: () => 0,
    ruleSubscriptions: () => [],
    turnSubscriptions: () => [],
    eventLog: sessionId => options.eventLog?.[sessionId] ?? [],
    catalog: async () => options.catalog ?? [],
  }
  return new GroupBoard(deps)
}

function group(id: string, members: readonly string[]): SessionGroup {
  return { id, name: id, memberSessionIds: members, createdAt: 1, updatedAt: 1 }
}

function userMessage(seq: number, time: number, text: string): BoardEventRecord {
  return { seq, time, type: 'user/message', data: { content: [{ type: 'text', text }], source: { kind: 'user' } } }
}

function relayMessage(seq: number, time: number, text: string, envelope: Record<string, unknown>, section = SESSION_ENVELOPE_SECTION): BoardEventRecord {
  return {
    seq,
    time,
    type: 'user/message',
    data: {
      content: [{ type: 'text', text }],
      source: { kind: RELAY_SOURCE, form: 'snapshot', sections: [{ name: section, text: JSON.stringify(envelope) }] },
    },
  }
}

function queuedRelay(seq: number, time: number, text: string, envelopes: readonly Record<string, unknown>[]): BoardEventRecord {
  return {
    seq,
    time,
    type: 'user/message',
    data: {
      content: [{ type: 'text', text }],
      source: {
        kind: RELAY_SOURCE,
        form: 'snapshot',
        sections: [
          { name: RELAY_SECTION + ':agent.turn.message', text },
          ...envelopes.map(envelope => ({ name: TURN_ENVELOPE_SECTION, text: JSON.stringify(envelope) })),
        ],
      },
    },
  }
}

function mixedQueueRelay(seq: number, time: number, text: string, envelopes: readonly { readonly section: string; readonly envelope: Record<string, unknown> }[]): BoardEventRecord {
  return {
    seq,
    time,
    type: 'user/message',
    data: {
      content: [{ type: 'text', text }],
      source: {
        kind: RELAY_SOURCE,
        form: 'snapshot',
        sections: [
          { name: RELAY_SECTION + ':agent.turn.message', text },
          ...envelopes.map(entry => ({ name: entry.section, text: JSON.stringify(entry.envelope) })),
        ],
      },
    },
  }
}

function contextRelay(seq: number, time: number, kind: string, text: string): BoardEventRecord {
  return {
    seq,
    time,
    type: 'user/message',
    data: {
      content: [{ type: 'text', text }],
      source: { kind: RELAY_SOURCE, form: 'snapshot', sections: [{ name: RELAY_SECTION + ':' + kind, text }] },
    },
  }
}

function toolCall(seq: number, time: number, callId: string, name: string, args: Record<string, unknown>): BoardEventRecord {
  return { seq, time, type: 'tool/call', data: { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) } }
}

function toolResult(seq: number, time: number, callId: string, text = 'ok'): BoardEventRecord {
  return {
    seq,
    time,
    type: 'tool/result',
    data: {
      turn: 1,
      step: 1,
      message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text }] },
    },
  }
}

function turnEnd(seq: number, time: number, turn: number): BoardEventRecord {
  return { seq, time, type: 'turn/end', data: { turn, reason: { kind: 'completed' } } }
}

const SIGNAL = new AbortController().signal

describe('group board snapshot', () => {
  it('returns an empty board when no group exists', async () => {
    const snapshot = await makeBoard().snapshot(undefined, SIGNAL)
    expect(snapshot.groups).toEqual([])
    expect(snapshot.group).toBeUndefined()
    expect(snapshot.columns).toEqual([])
    expect(snapshot.flows).toEqual([])
  })

  it('selects the first group by creation order and orders columns by newest activity', async () => {
    const first = group('g1', ['s1', 's2'])
    const second = group('g2', ['s3'])
    const board = makeBoard({
      groups: [first, second],
      events: {
        s1: [userMessage(1, 100, 'older')],
        s2: [userMessage(1, 200, 'newer')],
        s3: [userMessage(1, 50, 'other group')],
      },
    })
    const snapshot = await board.snapshot(undefined, SIGNAL)
    expect(snapshot.group?.id).toBe('g1')
    expect(snapshot.groups.map(option => option.id)).toEqual(['g1', 'g2'])
    expect(snapshot.columns.map(column => column.sessionId)).toEqual(['s2', 's1'])
    await expect(board.snapshot('missing', SIGNAL)).rejects.toMatchObject({ code: 'GROUP_UNKNOWN' })

    const selected = await board.snapshot('g2', SIGNAL)
    expect(selected.group?.id).toBe('g2')
    expect(selected.columns.map(column => column.sessionId)).toEqual(['s3'])
  })

  it('projects a session-send entry and flows it to the received input', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2'])],
      events: {
        s1: [
          toolCall(1, 100, 'c1', 'session_send', { targets: ['s2'], text: 'hello' }),
          toolResult(2, 105, 'c1'),
        ],
        s2: [
          relayMessage(1, 110, 'hello', {
            senderSessionId: 's1', targetSessionId: 's2', messageId: 'm1', conversationId: 'm1',
          }),
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const sender = snapshot.columns.find(column => column.sessionId === 's1')
    const send = sender?.entries.find(entry => entry.kind === 'session-send')
    expect(send?.status).toBe('ok')
    expect(send?.targets?.map(peer => peer.sessionId)).toContain('s2')
    expect(snapshot.flows).toContainEqual(expect.objectContaining({
      kind: 'session-send', fromSessionId: 's1', toSessionId: 's2',
    }))
  })

  it('projects a turn-end entry and flows it to the turn input', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2'])],
      events: {
        s1: [turnEnd(1, 200, 1)],
        s2: [
          relayMessage(1, 210, 'turn text', {
            kind: 'turn', senderSessionId: 's1', targetSessionId: 's2', messageId: 'm2', conversationId: 'm2',
          }, TURN_ENVELOPE_SECTION),
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const receiver = snapshot.columns.find(column => column.sessionId === 's2')
    expect(receiver?.entries[0]?.kind).toBe('turn-input')
    expect(snapshot.flows).toContainEqual(expect.objectContaining({
      kind: 'turn', fromSessionId: 's1', toSessionId: 's2',
    }))
  })

  it('flows every queued turn envelope to one merged input', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2', 's3'])],
      events: {
        s1: [turnEnd(1, 100, 1)],
        s3: [turnEnd(1, 200, 1)],
        s2: [queuedRelay(1, 300, '[context] 2 context event(s) for this step.', [
          { kind: 'turn', senderSessionId: 's1', targetSessionId: 's2', messageId: 'q1', conversationId: 'q1', turn: 1 },
          { kind: 'turn', senderSessionId: 's3', targetSessionId: 's2', messageId: 'q2', conversationId: 'q2', turn: 1 },
        ])],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const receiver = snapshot.columns.find(column => column.sessionId === 's2')
    const input = receiver?.entries.find(entry => entry.kind === 'turn-input')
    expect(input).toBeDefined()
    expect(input?.sources?.map(peer => peer.sessionId)).toEqual(expect.arrayContaining(['s1', 's3']))
    const turnFlows = snapshot.flows.filter(flow => flow.kind === 'turn' && flow.toEntryId === input?.id)
    expect(turnFlows).toHaveLength(2)
    expect(new Set(turnFlows.map(flow => flow.fromSessionId))).toEqual(new Set(['s1', 's3']))
  })

  it('flows mixed queued turn and session envelopes into one input', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2'])],
      events: {
        s1: [
          turnEnd(1, 100, 1),
          toolCall(2, 110, 'c1', 'session_send', { targets: ['s2'], text: 'hello' }),
          toolResult(3, 115, 'c1'),
        ],
        s2: [mixedQueueRelay(1, 300, '[context] 2 context event(s) for this step.', [
          { section: TURN_ENVELOPE_SECTION, envelope: { kind: 'turn', senderSessionId: 's1', targetSessionId: 's2', messageId: 'q1', conversationId: 'q1', turn: 1 } },
          { section: SESSION_ENVELOPE_SECTION, envelope: { senderSessionId: 's1', targetSessionId: 's2', messageId: 'q2', conversationId: 'q2' } },
        ])],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const input = snapshot.columns.find(column => column.sessionId === 's2')?.entries.find(entry => entry.kind === 'turn-input')
    const incoming = snapshot.flows.filter(flow => flow.toEntryId === input?.id)
    expect(incoming.map(flow => flow.kind).sort()).toEqual(['session-send', 'turn'])
  })

  it('projects a cross-session definition creation and its event-created row', async () => {
    const timer: TimerInstance = {
      id: 't1', ownerSessionId: 's2', createdBySessionId: 's1', name: '提醒', content: '喝水',
      schedule: { kind: 'after', afterMs: 60_000 }, wake: true, anchorAt: 290, enabled: true,
      nextDueAt: 60_290, firedCount: 0, createdAt: 300, updatedAt: 300,
    }
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2'])],
      timers: [timer],
      events: {
        s1: [
          toolCall(1, 290, 'c1', 'timer_create', { name: '提醒', targetSession: 's2', afterSeconds: 60 }),
          toolResult(2, 295, 'c1'),
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const owner = snapshot.columns.find(column => column.sessionId === 's2')
    const created = owner?.entries.find(entry => entry.kind === 'event-created')
    expect(created?.source?.sessionId).toBe('s1')
    expect(snapshot.flows).toContainEqual(expect.objectContaining({
      kind: 'event-create', fromSessionId: 's1', toSessionId: 's2',
      fromEntryId: 'evt:s1:1', toEntryId: 'definition:t1:event',
    }))
  })

  it('keeps event-created rows and arrows after the live definition is deleted', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2'])],
      events: {
        s1: [
          toolCall(1, 290, 'c1', 'timer_create', { name: '一次性提醒', targetSession: 's2', afterSeconds: 60 }),
          toolResult(2, 295, 'c1'),
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const owner = snapshot.columns.find(column => column.sessionId === 's2')
    const created = owner?.entries.find(entry => entry.kind === 'event-created')
    expect(created).toBeDefined()
    expect(snapshot.flows).toContainEqual(expect.objectContaining({
      kind: 'event-create', fromSessionId: 's1', toSessionId: 's2', toEntryId: created?.id,
    }))
  })

  it('keeps the latest 100 entries and pages older ones by cursor', async () => {
    const events: BoardEventRecord[] = []
    for (let seq = 1; seq <= 150; seq += 1) events.push(userMessage(seq, seq, 'message ' + String(seq)))
    const board = makeBoard({ groups: [group('g1', ['s1'])], events: { s1: events } })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const column = snapshot.columns[0]
    expect(column?.entries).toHaveLength(100)
    expect(column?.entries[0]?.preview).toBe('message 150')
    expect(column?.hasMore).toBe(true)

    const page = await board.columnPage('g1', 's1', '51', SIGNAL)
    expect(page.entries).toHaveLength(50)
    expect(page.entries[0]?.preview).toBe('message 50')
    expect(page.next).toBe('1')
    expect(page.hasMore).toBe(false)
  })

  it('keeps hasMore true when the event window is truncated below 100 entries', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1'])],
      events: { s1: [userMessage(1, 10, 'one'), userMessage(2, 20, 'two')] },
      hasMore: { s1: true },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    expect(snapshot.columns[0]?.entries).toHaveLength(2)
    expect(snapshot.columns[0]?.hasMore).toBe(true)
  })

  it('shows the source session title instead of a raw session id in the last trigger', async () => {
    const board = makeBoard({
      groups: [group('g1', ['session-s1'])],
      titles: { 'session-s1': '主意识' },
      eventLog: {
        'session-s1': [{
          id: 'row-1', eventId: 'event-1', kind: 'agent.turn.message', source: 'daybreak-sentinel.turn',
          summary: '来自会话 session-s1 的 turn 25 消息', outcome: 'consumed', at: 100,
        }],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    expect(snapshot.columns[0]?.lastTriggerEvent?.summary).toBe('来自会话 主意识 的 turn 25 消息')
    expect(snapshot.columns[0]?.lastTriggerEvent?.source?.title).toBe('主意识')
  })

  it('classifies DSH prompt and time context as context inputs, not external', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1'])],
      events: {
        s1: [
          { seq: 1, time: 10, type: 'user/message', data: { content: [{ type: 'text', text: '[prompt-files] System prompt loaded: SOUL.md' }], source: { kind: 'elysia-prompt-change', form: 'snapshot', sections: [] } } },
          { seq: 2, time: 20, type: 'user/message', data: { content: [{ type: 'text', text: 'Time sampled while preparing turn 1, step 1' }], source: { kind: 'time-context', form: 'snapshot', sections: [] } } },
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    expect(snapshot.columns[0]?.entries.map(entry => entry.kind)).toEqual(['system-input', 'system-input'])
  })

  it('separates time wake entries from event trigger entries', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1'])],
      events: {
        s1: [
          contextRelay(1, 10, 'agent.timer', 'timer fired'),
          contextRelay(2, 20, 'provider.custom', 'custom event'),
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    expect(snapshot.columns[0]?.entries.map(entry => entry.kind)).toEqual(['trigger-event', 'time-event'])
  })

  it('does not expose a timer or absence injection as the last trigger', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1'])],
      events: {
        s1: [
          userMessage(1, 10, 'human input'),
          contextRelay(2, 20, 'agent.timer', 'timer fired'),
          contextRelay(3, 30, 'agent.absence', 'absence fired'),
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    expect(snapshot.columns[0]?.lastTriggerEvent).toBeUndefined()
  })

  it('matches a turn flow to the envelope turn number, not the latest earlier turn', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2'])],
      events: {
        s1: [turnEnd(1, 200, 1), turnEnd(2, 300, 2)],
        s2: [
          relayMessage(1, 310, 'second turn', {
            kind: 'turn', turn: 2, senderSessionId: 's1', targetSessionId: 's2', messageId: 'm2', conversationId: 'm2',
          }, TURN_ENVELOPE_SECTION),
        ],
      },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    const turnFlow = snapshot.flows.find(flow => flow.kind === 'turn')
    expect(turnFlow?.fromEntryId).toBe('evt:s1:2')
  })

  it('returns retained tool result text and status in entry detail', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1'])],
      events: {
        s1: [
          toolCall(1, 100, 'c1', 'session_send', { targets: ['s2'], text: 'hello' }),
          toolResult(2, 105, 'c1', 'delivered to s2'),
        ],
      },
    })
    const detail = await board.entryDetail('g1', 's1', 'evt:s1:1', SIGNAL)
    expect(detail.entry.status).toBe('ok')
    expect(detail.text).toContain('hello')
    expect(detail.text).toContain('delivered to s2')
    expect(detail.raw).toMatchObject({ result: expect.anything() })
  })

  it('returns entry detail scoped to its own column', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1', 's2'])],
      events: { s1: [userMessage(1, 10, 'hello detail')] },
    })
    const detail = await board.entryDetail('g1', 's1', 'evt:s1:1', SIGNAL)
    expect(detail.entry.kind).toBe('human-input')
    expect(detail.text).toBe('hello detail')
    await expect(board.entryDetail('g1', 's2', 'evt:s1:1', SIGNAL)).rejects.toMatchObject({ code: 'CONTEXT_UNKNOWN' })
  })

  it('projects a cold session column from supplied events without a live title', async () => {
    const board = makeBoard({
      groups: [group('g1', ['cold'])],
      events: { cold: [userMessage(1, 10, 'cold input')] },
    })
    const snapshot = await board.snapshot('g1', SIGNAL)
    expect(snapshot.columns[0]?.title).toBe('cold')
    expect(snapshot.columns[0]?.entries.map(entry => entry.kind)).toEqual(['human-input'])
    expect(snapshot.columns[0]?.running).toBe(false)
  })

  it('lists candidate sessions outside the group with group metadata', async () => {
    const board = makeBoard({
      groups: [group('g1', ['s1'])],
      catalog: [
        { sessionId: 's1', running: false, blank: false, updatedAt: 1 },
        { sessionId: 's2', running: true, blank: false, updatedAt: 2 },
      ],
      titles: { s2: '候选' },
    })
    const candidates = await board.candidates('g1')
    expect(candidates.groupId).toBe('g1')
    expect(candidates.sessions.map(session => session.sessionId)).toEqual(['s2'])
    expect(candidates.sessions[0]?.title).toBe('候选')
    expect(candidates.sessions[0]?.running).toBe(true)
  })
})

describe('ownerless group storage', () => {
  it('creates empty groups and keeps them after members leave', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'daybreak-sentinel-board-store-'))
    onTestFinished(async () => { await rm(dir, { recursive: true, force: true }) })
    const store = await DaybreakSentinelStore.open(dir)
    const created = await store.createGroup('空组', 10)
    expect(created.memberSessionIds).toEqual([])
    await store.addGroupMember(created.id, 's1', 20)
    expect(store.groupOf('s1')).toBe(created.id)
    await store.removeGroupMember(created.id, 's1', 30)
    expect(store.groupOf('s1')).toBeUndefined()
    expect(store.group(created.id)?.memberSessionIds).toEqual([])
    await store.deleteGroup(created.id)
    expect(store.groups()).toEqual([])
  })
})
