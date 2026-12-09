import { describe, expect, it, vi } from 'vitest'
import { createHoardingCalicoApi } from '../src/client/api.ts'
import type { HoardingCalicoSnapshot } from '../src/types.ts'

const snapshot: HoardingCalicoSnapshot = {
  mode: 'standalone',
  managerAvailable: false,
  managerStatus: 'missing',
  managedKindCount: 0,
  accounts: [],
  subscriptions: [],
  backlog: { pending: 0, deliveries: 0 },
  recentConversations: [],
}

describe('Hoarding-Calico client API', () => {
  it('calls the documented state endpoint', async () => {
    const call = vi.fn(async () => ({ ok: true as const, value: snapshot }))
    const api = createHoardingCalicoApi({ call } as never)
    await expect(api.state(new AbortController().signal)).resolves.toEqual(snapshot)
    expect(call).toHaveBeenCalledWith('/api', 'hoardingCalico/state', { args: {} }, expect.any(AbortSignal))
  })

  it('surfaces a Remote error with its code', async () => {
    const call = vi.fn(async () => ({ ok: false as const, error: { code: 'hoardingCalico/ACCOUNT_UNKNOWN', message: 'no account' } }))
    const api = createHoardingCalicoApi({ call } as never)
    await expect(api.deleteAccount('missing', new AbortController().signal)).rejects.toMatchObject({
      code: 'hoardingCalico/ACCOUNT_UNKNOWN',
      message: 'no account',
    })
  })
})
