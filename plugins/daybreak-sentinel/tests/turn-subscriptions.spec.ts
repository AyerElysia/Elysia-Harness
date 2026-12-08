/**
 * Turn subscriptions: group scope, per-source cursors, multiple subscribers,
 * restart safety, completed-turn extraction, offline sources, and queued
 * subscribers. The engine is exercised through injected stores and sinks, so
 * no live Agent or Host Session controller is required.
 */
import { describe, expect, it } from 'vitest'
import {
  TurnSubscriptions,
  extractCompletedTurn,
  type CompletedTurn,
  type TurnCursor,
  type TurnDelivery,
  type TurnDeliverySink,
  type TurnEndReason,
  type TurnLogEvent,
  type TurnSubscriptionReader,
  type TurnSubscriptionRecord,
  type TurnSubscriptionStore,
} from '../src/turn-subscriptions.ts'

class MemoryStore implements TurnSubscriptionStore {
  readonly records = new Map<string, TurnSubscriptionRecord>()

  list(): readonly TurnSubscriptionRecord[] {
    return [...this.records.values()]
  }

  async put(record: TurnSubscriptionRecord): Promise<void> {
    this.records.set(record.id, structuredClone(record))
  }

  async remove(id: string): Promise<void> {
    this.records.delete(id)
  }
}

class FakeReader implements TurnSubscriptionReader {
  readonly turns: { readonly sessionId: string; readonly turn: CompletedTurn }[] = []

  latestCursor(sourceSessionId: string): Promise<TurnCursor | undefined> {
    const list = this.turns.filter(entry => entry.sessionId === sourceSessionId)
    const last = list.at(-1)?.turn
    return Promise.resolve(last === undefined ? undefined : { turn: last.turn, seq: last.endSeq })
  }

  completedTurn(sourceSessionId: string, turn: number, endSeq: number): Promise<CompletedTurn | undefined> {
    return Promise.resolve(this.turns.find(entry => entry.sessionId === sourceSessionId
      && entry.turn.turn === turn
      && entry.turn.endSeq === endSeq)?.turn)
  }

  add(
    sessionId: string,
    turn: number,
    endSeq: number,
    texts: readonly string[],
    reason: TurnEndReason = 'completed',
  ): CompletedTurn {
    const startSeq = endSeq - texts.length - 1
    const completed: CompletedTurn = {
      turn,
      startSeq,
      endSeq,
      reason,
      messages: [{
        messageId: `${sessionId}:turn:${String(turn)}:end:${String(endSeq)}`,
        seq: endSeq,
        text: texts.join('\n\n'),
        role: 'turn',
      }],
    }
    this.turns.push({ sessionId, turn: completed })
    return completed
  }
}

class RecordingSink implements TurnDeliverySink {
  readonly deliveries: TurnDelivery[] = []
  queued = false
  duplicate = false
  throwOnce = false

  deliver(delivery: TurnDelivery): Promise<{ accepted: boolean; eventId: string; queued?: boolean; duplicate?: boolean }> {
    if (this.throwOnce) {
      this.throwOnce = false
      return Promise.reject(new Error('queue unavailable'))
    }
    this.deliveries.push(delivery)
    return Promise.resolve({
      accepted: true,
      eventId: `event-${String(this.deliveries.length)}`,
      ...(this.queued ? { queued: true } : {}),
      ...(this.duplicate ? { duplicate: true } : {}),
    })
  }
}

interface Env {
  readonly store: MemoryStore
  readonly reader: FakeReader
  readonly sink: RecordingSink
  readonly engine: TurnSubscriptions
  readonly groups: ReadonlyMap<string, string>
}

function setup(groups = new Map([
  ['s1', 'g1'], ['s2', 'g1'], ['s3', 'g1'], ['s4', 'g1'], ['x', 'g2'],
])): Env {
  const store = new MemoryStore()
  const reader = new FakeReader()
  const sink = new RecordingSink()
  let clock = 1_000
  const engine = new TurnSubscriptions({
    store,
    reader,
    sink,
    groupIdOf: sessionId => groups.get(sessionId),
    sameGroup: (left, right) => groups.get(left) !== undefined && groups.get(left) === groups.get(right),
    titleOf: sessionId => sessionId === 's1' ? '主会话' : undefined,
    now: () => {
      clock += 1
      return clock
    },
  })
  return { store, reader, sink, engine, groups }
}

describe('turn subscription validation', () => {
  it('requires a group, refuses self, and refuses a source outside the group', async () => {
    const env = setup()
    await expect(env.engine.subscribe('missing', ['s1']))
      .rejects.toMatchObject({ code: 'TURN_UNGROUPED' })
    await expect(env.engine.subscribe('s2', ['s2']))
      .rejects.toMatchObject({ code: 'TURN_INVALID' })
    await expect(env.engine.subscribe('s2', ['x']))
      .rejects.toMatchObject({ code: 'TURN_OUT_OF_GROUP' })
    await expect(env.engine.subscribe('s2', []))
      .rejects.toMatchObject({ code: 'TURN_INVALID' })
    expect(env.store.list()).toHaveLength(0)
  })
})

describe('turn subscription cursors', () => {
  it('keeps one independent cursor per source for one subscriber', async () => {
    const env = setup()
    const subscription = await env.engine.subscribe('s2', ['s1', 's3'])
    expect(subscription.sources).toEqual([
      { sessionId: 's1', cursor: { turn: 0, seq: 0 } },
      { sessionId: 's3', cursor: { turn: 0, seq: 0 } },
    ])

    env.reader.add('s1', 1, 10, ['s1 turn 1'])
    env.reader.add('s3', 1, 20, ['s3 turn 1'])
    env.reader.add('s1', 2, 30, ['s1 turn 2'])

    await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })
    await env.engine.onTurnEnd({ sourceSessionId: 's3', turn: 1, seq: 20 })
    await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 2, seq: 30 })

    expect(env.sink.deliveries.map(delivery => delivery.message.text)).toEqual([
      's1 turn 1', 's3 turn 1', 's1 turn 2',
    ])
    const stored = env.store.list()[0] as TurnSubscriptionRecord
    expect(stored.sources).toEqual([
      { sessionId: 's1', cursor: { turn: 2, seq: 30 } },
      { sessionId: 's3', cursor: { turn: 1, seq: 20 } },
    ])
    expect(env.engine.list('s2')[0]?.id).toBe(subscription.id)
  })

  it('creates multiple independent named subscriptions for the same subscriber', async () => {
    const env = setup()
    const first = await env.engine.createSubscription('s2', {
      name: '跟进主会话',
      sources: ['s1'],
      delivery: 'direct',
    })
    const second = await env.engine.createSubscription('s2', {
      name: '排队副本',
      sources: ['s1', 's3'],
      delivery: 'queue',
    })

    expect(env.engine.list('s2')).toHaveLength(2)
    expect(env.engine.list('s2').map(record => record.name)).toEqual(['跟进主会话', '排队副本'])
    expect(second.id).not.toBe(first.id)

    env.reader.add('s1', 1, 10, ['hello'])
    const outcomes = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })

    expect(outcomes).toHaveLength(2)
    expect(outcomes.every(entry => entry.delivered === 1)).toBe(true)
    expect(env.sink.deliveries.map(delivery => delivery.subscriptionId)).toEqual([first.id, second.id])
    expect(env.sink.deliveries.map(delivery => delivery.delivery)).toEqual(['direct', 'queue'])
    expect(env.sink.deliveries[0]?.dedupeKey).not.toBe(env.sink.deliveries[1]?.dedupeKey)
  })

  it('renames and reconfigures one named subscription without touching its sibling', async () => {
    const env = setup()
    const first = await env.engine.createSubscription('s2', { name: 'A', sources: ['s1'] })
    await env.engine.createSubscription('s2', { name: 'B', sources: ['s3'] })

    const updated = await env.engine.updateSubscription('s2', first.id, {
      name: 'A2',
      sources: ['s3'],
      delivery: 'queue',
      wake: false,
    })

    expect(updated.name).toBe('A2')
    expect(updated.delivery).toBe('queue')
    expect(updated.wake).toBe(false)
    expect(updated.sources.map(source => source.sessionId)).toEqual(['s3'])
    expect(env.engine.list('s2').map(record => record.name)).toEqual(['A2', 'B'])
  })

  it('lets multiple subscribers watch one source with separate records and dedupe keys', async () => {
    const env = setup()
    const first = await env.engine.subscribe('s2', ['s1'])
    const second = await env.engine.subscribe('s3', ['s1'])
    env.reader.add('s1', 1, 10, ['hello'])

    const outcomes = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })

    expect(outcomes).toHaveLength(2)
    expect(outcomes.every(entry => entry.delivered === 1)).toBe(true)
    expect(env.sink.deliveries).toHaveLength(2)
    expect(env.sink.deliveries.map(delivery => delivery.envelope.targetSessionId)).toEqual(['s2', 's3'])
    expect(env.sink.deliveries[0]?.dedupeKey).not.toBe(env.sink.deliveries[1]?.dedupeKey)
    expect(env.sink.deliveries[0]?.envelope.senderTitle).toBe('主会话')
    expect(env.sink.deliveries[0]?.envelope.conversationId).toBe('g1')
    expect(env.engine.watchers('s1').map(view => view.subscriberSessionId)).toEqual(['s2', 's3'])
    expect([first.id, second.id]).toEqual(env.store.list().map(record => record.id))
  })

  it('skips a boundary already covered by an initial cursor', async () => {
    const env = setup()
    env.reader.add('s1', 1, 10, ['old'])
    const subscription = await env.engine.subscribe('s2', ['s1'])
    expect(subscription.sources[0]?.cursor).toEqual({ turn: 1, seq: 10 })

    const outcomes = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })

    expect(outcomes[0]?.skipped).toBe(true)
    expect(env.sink.deliveries).toHaveLength(0)
    expect((env.store.list()[0] as TurnSubscriptionRecord).sources[0]?.cursor).toEqual({ turn: 1, seq: 10 })
  })
})

describe('turn subscription restart safety', () => {
  it('does not duplicate a handled turn after rebuilding the engine from the same store', async () => {
    const env = setup()
    await env.engine.subscribe('s2', ['s1'])
    env.reader.add('s1', 1, 10, ['first'])
    await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })
    expect(env.sink.deliveries).toHaveLength(1)

    const restartedSink = new RecordingSink()
    const restarted = new TurnSubscriptions({
      store: env.store,
      reader: env.reader,
      sink: restartedSink,
      groupIdOf: sessionId => env.groups.get(sessionId),
      sameGroup: (left, right) => env.groups.get(left) !== undefined && env.groups.get(left) === env.groups.get(right),
    })

    const replay = await restarted.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })
    expect(replay[0]).toMatchObject({ skipped: true, delivered: 0, detail: 'boundary already handled' })
    expect(restartedSink.deliveries).toHaveLength(0)

    env.reader.add('s1', 2, 20, ['second'])
    await restarted.onTurnEnd({ sourceSessionId: 's1', turn: 2, seq: 20 })
    expect(restartedSink.deliveries.map(delivery => delivery.message.text)).toEqual(['second'])
  })

  it('treats a sink dedupe hit as accepted and still advances the cursor', async () => {
    const env = setup()
    await env.engine.subscribe('s2', ['s1'])
    env.reader.add('s1', 1, 10, ['already queued'])
    env.sink.duplicate = true

    const outcomes = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })

    expect(outcomes[0]).toMatchObject({ delivered: 0, duplicates: 1, skipped: false })
    expect((env.store.list()[0] as TurnSubscriptionRecord).sources[0]?.cursor).toEqual({ turn: 1, seq: 10 })
  })

  it('retries a turn when the sink refused it, without advancing the cursor', async () => {
    const env = setup()
    await env.engine.subscribe('s2', ['s1'])
    env.reader.add('s1', 1, 10, ['retry me'])
    env.sink.throwOnce = true

    const failed = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })
    expect(failed[0]).toMatchObject({ delivered: 0, skipped: false, detail: 'queue unavailable' })
    expect((env.store.list()[0] as TurnSubscriptionRecord).sources[0]?.cursor).toEqual({ turn: 0, seq: 0 })

    const retried = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })
    expect(retried[0]?.delivered).toBe(1)
    expect(env.sink.deliveries).toHaveLength(1)
    expect((env.store.list()[0] as TurnSubscriptionRecord).sources[0]?.cursor).toEqual({ turn: 1, seq: 10 })
  })
})

describe('completed-turn extraction', () => {
  it('merges every visible input and the assistant output into one transcript', () => {
    const events: TurnLogEvent[] = [
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'question before the turn' }] } },
      { type: 'turn/start', seq: 2, data: { turn: 2 } },
      { type: 'user/message', seq: 3, data: { source: { kind: 'time-context' }, content: [{ type: 'text', text: 'time context' }] } },
      { type: 'user/message', seq: 4, data: { source: { kind: 'agent-instructions' }, content: [{ type: 'text', text: 'system instructions' }] } },
      { type: 'user/message', seq: 5, data: { source: { kind: 'daybreak-sentinel-context-relay' }, content: [{ type: 'text', text: 'event context' }] } },
      { type: 'assistant/message', seq: 6, data: { content: [{ type: 'text', text: 'answer A' }] } },
      { type: 'assistant/message', seq: 7, data: { content: [{ type: 'text', text: 'answer B' }] } },
      { type: 'turn/end', seq: 8, data: { turn: 2, reason: { kind: 'completed' } } },
      { type: 'assistant/message', seq: 9, data: { content: [{ type: 'text', text: 'outside' }] } },
    ]

    const turn = extractCompletedTurn(events, { sourceSessionId: 's1', turn: 2, endSeq: 8 })

    expect(turn).toMatchObject({ turn: 2, startSeq: 2, endSeq: 8, reason: 'completed' })
    expect(turn?.messages).toHaveLength(1)
    const message = turn?.messages[0]
    expect(message?.messageId).toBe('s1:turn:2:end:8')
    expect(message?.seq).toBe(8)
    expect(message?.role).toBe('turn')
    expect(message?.text).toBe([
      '[user]',
      'question before the turn',
      '',
      '[user:daybreak-sentinel-context-relay]',
      'event context',
      '',
      '[assistant]',
      'answer A',
      '',
      '[assistant]',
      'answer B',
    ].join('\n'))
    expect(message?.text).not.toContain('system instructions')
    expect(message?.text).not.toContain('time context')
    expect(message?.text).not.toContain('outside')
  })

  it('starts after the previous turn and keeps an interjection in the next turn', () => {
    const events: TurnLogEvent[] = [
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'first turn prompt' }] } },
      { type: 'turn/start', seq: 2, data: { turn: 1 } },
      { type: 'assistant/message', seq: 3, data: { content: [{ type: 'text', text: 'first answer' }] } },
      { type: 'turn/end', seq: 4, data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'user/message', seq: 5, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'second prompt' }] } },
      { type: 'turn/start', seq: 6, data: { turn: 2 } },
      { type: 'user/message', seq: 7, data: { source: { kind: 'tool-jobs' }, content: [{ type: 'text', text: 'job notification' }] } },
      { type: 'turn/end', seq: 8, data: { turn: 2, reason: { kind: 'completed' } } },
    ]

    const turn = extractCompletedTurn(events, { sourceSessionId: 's1', turn: 2, endSeq: 8 })

    expect(turn?.messages[0]?.text).toBe([
      '[user]',
      'second prompt',
      '',
      '[user:tool-jobs]',
      'job notification',
    ].join('\n'))
  })

  it('returns the closed turn with no messages when the turn contained no visible text', () => {
    const events: TurnLogEvent[] = [
      { type: 'turn/start', seq: 1, data: { turn: 3 } },
      { type: 'assistant/message', seq: 2, data: { content: [{ type: 'tool-call' }] } },
      { type: 'turn/end', seq: 3, data: { turn: 3, reason: { kind: 'completed' } } },
    ]

    const turn = extractCompletedTurn(events, { sourceSessionId: 's2', turn: 3, endSeq: 3 })

    expect(turn).toMatchObject({ turn: 3, reason: 'completed', messages: [] })
  })

  it('returns undefined for a boundary without a matching turn start', () => {
    const events: TurnLogEvent[] = [
      { type: 'assistant/message', seq: 1, data: { content: [{ type: 'text', text: 'orphan' }] } },
      { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    expect(extractCompletedTurn(events, { sourceSessionId: 's1', turn: 1, endSeq: 2 })).toBeUndefined()
  })
})

describe('turn subscription lifecycle', () => {
  it('pauses without losing the cursor and resumes on the same boundary', async () => {
    const env = setup()
    const subscription = await env.engine.subscribe('s2', ['s1'])
    env.reader.add('s1', 1, 10, ['paused'])

    await env.engine.setEnabled('s2', subscription.id, false)
    const paused = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })
    expect(paused[0]).toMatchObject({ skipped: true, delivered: 0 })
    expect(env.sink.deliveries).toHaveLength(0)

    await env.engine.setEnabled('s2', subscription.id, true)
    await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })
    expect(env.sink.deliveries).toHaveLength(1)
  })

  it('removes selected sources and the record when the last source leaves', async () => {
    const env = setup()
    const subscription = await env.engine.subscribe('s2', ['s1', 's3'])
    const removed = await env.engine.unsubscribe('s2', {
      subscriptionId: subscription.id,
      sources: ['s1'],
    })
    expect(removed).toEqual({ removedSubscriptionIds: [], removedSources: [{ subscriptionId: subscription.id, sourceSessionId: 's1' }] })
    expect(env.engine.list('s2')[0]?.sources.map(source => source.sessionId)).toEqual(['s3'])

    const rest = await env.engine.unsubscribe('s2', { subscriptionId: subscription.id, sources: ['s3'] })
    expect(rest.removedSubscriptionIds).toEqual([subscription.id])
    expect(env.engine.list('s2')).toHaveLength(0)
    expect(env.store.list()).toHaveLength(0)
  })

  it('refuses an unknown subscription and does not let another session disable it', async () => {
    const env = setup()
    const subscription = await env.engine.subscribe('s2', ['s1'])
    await expect(env.engine.setEnabled('s3', subscription.id, false))
      .rejects.toMatchObject({ code: 'TURN_UNKNOWN' })
    await expect(env.engine.unsubscribe('s3', { subscriptionId: subscription.id }))
      .rejects.toMatchObject({ code: 'TURN_UNKNOWN' })
    expect(env.engine.list('s2')[0]?.enabled).toBe(true)
  })

  it('updates the delivery path when an existing subscription is renewed', async () => {
    const env = setup()
    const first = await env.engine.subscribe('s2', ['s1'])
    expect(first.delivery).toBe('direct')

    const renewed = await env.engine.subscribe('s2', ['s1'], { delivery: 'queue' })
    expect(renewed.id).toBe(first.id)
    expect(renewed.delivery).toBe('queue')
    expect((env.store.list()[0] as TurnSubscriptionRecord).delivery).toBe('queue')

    // A renewal that names no path keeps the stored one instead of resetting it.
    const kept = await env.engine.subscribe('s2', ['s3'])
    expect(kept.delivery).toBe('queue')
    expect((env.store.list()[0] as TurnSubscriptionRecord).delivery).toBe('queue')
  })
})

describe('offline handling', () => {
  it('accepts an offline source through the reader and queues for an offline subscriber', async () => {
    const env = setup()
    env.sink.queued = true
    env.reader.add('s1', 1, 10, ['cold cursor'])
    const subscription = await env.engine.subscribe('s2', ['s1'])
    expect(subscription.sources[0]?.cursor).toEqual({ turn: 1, seq: 10 })

    env.reader.add('s1', 2, 20, ['while s2 was offline'])
    const outcomes = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 2, seq: 20 })

    expect(outcomes[0]).toMatchObject({ delivered: 1, skipped: false })
    expect(env.sink.deliveries[0]?.active).toBe(true)
    expect((env.store.list()[0] as TurnSubscriptionRecord).sources[0]?.cursor).toEqual({ turn: 2, seq: 20 })
  })

  it('disables a subscription when the subscriber leaves the source group', async () => {
    const groups = new Map([['s1', 'g1'], ['s2', 'g1']])
    const env = setup(groups)
    await env.engine.subscribe('s2', ['s1'])
    env.reader.add('s1', 1, 10, ['out of group'])
    groups.set('s2', 'g2')

    const outcomes = await env.engine.onTurnEnd({ sourceSessionId: 's1', turn: 1, seq: 10 })

    expect(outcomes[0]).toMatchObject({ delivered: 0, skipped: true })
    expect(outcomes[0]?.detail).toContain('no longer share')
    expect((env.store.list()[0] as TurnSubscriptionRecord).enabled).toBe(false)
    expect(env.sink.deliveries).toHaveLength(0)
  })
})