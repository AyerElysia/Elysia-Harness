import { describe, expect, it, vi } from 'vitest'
import { createChannelImApi } from '../src/client/api.ts'
import type { ChannelImSnapshot } from '../src/types.ts'

const snapshot: ChannelImSnapshot = {
  mode: 'standalone',
  managerAvailable: false,
  managerStatus: 'missing',
  managedKindCount: 0,
  accounts: [],
  subscriptions: [],
  backlog: { pending: 0, deliveries: 0 },
  recentConversations: [],
}

describe('Channel-IM client API', () => {
  it('calls the documented state endpoint', async () => {
    const call = vi.fn(async () => ({ ok: true as const, value: snapshot }))
    const api = createChannelImApi({ call } as never)
    await expect(api.state(new AbortController().signal)).resolves.toEqual(snapshot)
    expect(call).toHaveBeenCalledWith('/api', 'channelIm/state', { args: {} }, expect.any(AbortSignal))
  })

  it('surfaces a Remote error with its code', async () => {
    const call = vi.fn(async () => ({ ok: false as const, error: { code: 'channelIm/ACCOUNT_UNKNOWN', message: 'no account' } }))
    const api = createChannelImApi({ call } as never)
    await expect(api.deleteAccount('missing', new AbortController().signal)).rejects.toMatchObject({
      code: 'channelIm/ACCOUNT_UNKNOWN',
      message: 'no account',
    })
  })
})
