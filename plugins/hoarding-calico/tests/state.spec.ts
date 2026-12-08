import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HoardingCalicoStore } from '../src/state.ts'
import type { ChannelAccount, InboundRecord, StandaloneSubscription } from '../src/types.ts'

const dirs: string[] = []

async function makeStore(): Promise<HoardingCalicoStore> {
  const dir = await mkdtemp(join(tmpdir(), 'hoarding-calico-state-'))
  dirs.push(dir)
  return new HoardingCalicoStore(dir)
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

const account: ChannelAccount = {
  id: 'qq-main',
  channel: 'qq',
  name: 'QQ main',
  enabled: true,
  createdAt: '2026-12-04T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
  config: { mode: 'reverse', host: '127.0.0.1', port: 8098 },
}

const subscription: StandaloneSubscription = {
  id: 'sub-1',
  channel: 'qq',
  accountId: '*',
  scope: 'all',
  conversationIds: [],
  sessionId: 'session-1',
  enabled: true,
  createdAt: '2026-12-04T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
}

const inbound: InboundRecord = {
  id: 'qq-main:qq:private:1:m1',
  accountId: 'qq-main',
  channel: 'qq',
  conversation: { id: 'qq:private:1', type: 'private' },
  message: { id: 'm1', senderId: '1', senderName: 'A', createdAt: 1 },
  text: 'hello',
  attachments: [],
  receivedAt: 1,
  expiresAt: Date.now() + 60_000,
}

describe('HoardingCalicoStore', () => {
  it('persists accounts and subscriptions and reloads them', async () => {
    const store = await makeStore()
    await store.ready
    await store.upsertAccount(account)
    await store.upsertSubscription(subscription)

    const reloaded = new HoardingCalicoStore(dirname(store.file))
    await reloaded.ready
    const state = await reloaded.read()
    expect(state.accounts).toEqual([account])
    expect(state.subscriptions).toEqual([subscription])
    expect(state.mode).toBe('standalone')
  })

  it('keeps wildcard subscriptions when an account is deleted', async () => {
    const store = await makeStore()
    await store.ready
    await store.upsertAccount(account)
    await store.upsertSubscription(subscription)
    const next = await store.deleteAccount('qq-main')
    expect(next.accounts).toHaveLength(0)
    expect(next.subscriptions).toHaveLength(1)
  })

  it('dedupes within the ttl and expires old entries', async () => {
    const store = await makeStore()
    await store.ready
    expect(await store.seen('k', 1_000)).toBe(false)
    await store.rememberDedupe('k', Date.now())
    expect(await store.seen('k', 1_000)).toBe(true)
    expect(await store.seen('k', 0)).toBe(false)
  })

  it('keeps recent inbound targets and recent conversations', async () => {
    const store = await makeStore()
    await store.ready
    await store.addPending(inbound)
    await store.rememberRecentInbound({
      channel: 'qq', accountId: 'qq-main', conversation: 'qq:private:1', messageId: 'm1', sessionIds: [], at: Date.now(),
    })
    await store.rememberConversation({
      channel: 'qq', accountId: 'qq-main', conversation: 'qq:private:1', type: 'private', lastAt: Date.now(),
    })
    const state = await store.read()
    expect(state.pending).toHaveLength(1)
    expect(state.recentInbound).toHaveLength(1)
    expect(state.recentConversations).toHaveLength(1)
  })

  it('writes a state file without secrets', async () => {
    const store = await makeStore()
    await store.ready
    await store.upsertAccount(account)
    const raw = await readFile(store.file, 'utf8')
    expect(raw).not.toContain('secret')
    expect(raw).toContain('qq-main')
  })
})
