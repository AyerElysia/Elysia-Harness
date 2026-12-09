/**
 * Browser-side Remote adapter for Hoarding-Calico.
 *
 * @module @elysium/hoarding-calico/client/api
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {
  AccountDraft, AccountStatus, HoardingCalicoSnapshot, NapCatDiscovery, QqLoginStart, QqLoginWait,
  QqOneClickResult, SessionOption, SubscriptionDraft,
} from '../types.ts'

/** One refused Remote call. */
export class HoardingCalicoRemoteError extends Error {
  /**
   * @param code - `hoardingCalico/<CODE>` as answered by the Host.
   * @param message - Host explanation.
   */
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'HoardingCalicoRemoteError'
  }
}

/** Every settings-page operation. */
export interface HoardingCalicoApi {
  state(signal: AbortSignal): Promise<HoardingCalicoSnapshot>
  setMode(mode: 'standalone' | 'managed', signal: AbortSignal): Promise<HoardingCalicoSnapshot>
  upsertAccount(draft: AccountDraft, signal: AbortSignal): Promise<HoardingCalicoSnapshot>
  deleteAccount(id: string, signal: AbortSignal): Promise<HoardingCalicoSnapshot>
  testAccount(id: string, signal: AbortSignal): Promise<AccountStatus>
  upsertSubscription(draft: SubscriptionDraft, signal: AbortSignal): Promise<HoardingCalicoSnapshot>
  deleteSubscription(id: string, signal: AbortSignal): Promise<HoardingCalicoSnapshot>
  listSessions(signal: AbortSignal): Promise<readonly SessionOption[]>
  discoverNapCat(signal: AbortSignal): Promise<NapCatDiscovery>
  adoptNapCat(instanceId: string, signal: AbortSignal): Promise<HoardingCalicoSnapshot>
  qqLoginStart(accountId: string, signal: AbortSignal): Promise<QqLoginStart>
  qqLoginWait(accountId: string, signal: AbortSignal): Promise<QqLoginWait>
  qqOneClick(accountId: string, signal: AbortSignal): Promise<QqOneClickResult>
}

const ENDPOINTS = {
  state: 'hoardingCalico/state',
  setMode: 'hoardingCalico/setMode',
  upsertAccount: 'hoardingCalico/upsertAccount',
  deleteAccount: 'hoardingCalico/deleteAccount',
  testAccount: 'hoardingCalico/testAccount',
  upsertSubscription: 'hoardingCalico/upsertSubscription',
  deleteSubscription: 'hoardingCalico/deleteSubscription',
  listSessions: 'hoardingCalico/listSessions',
  discoverNapCat: 'hoardingCalico/discoverNapCat',
  adoptNapCat: 'hoardingCalico/adoptNapCat',
  qqLoginStart: 'hoardingCalico/qqLoginStart',
  qqLoginWait: 'hoardingCalico/qqLoginWait',
  qqOneClick: 'hoardingCalico/qqOneClick',
} as const

/** Create one API bound to the connection RPC. */
export function createHoardingCalicoApi(rpc: Pick<ClientConnectionRpc, 'call'>): HoardingCalicoApi {
  async function invoke<T>(endpoint: string, args: object, signal: AbortSignal): Promise<T> {
    const result = await rpc.call('/api', endpoint, { args }, signal)
    signal.throwIfAborted()
    if (!result.ok) throw new HoardingCalicoRemoteError(result.error.code, result.error.message)
    return result.value as T
  }
  return {
    state: signal => invoke<HoardingCalicoSnapshot>(ENDPOINTS.state, {}, signal),
    setMode: (mode, signal) => invoke<HoardingCalicoSnapshot>(ENDPOINTS.setMode, { mode }, signal),
    upsertAccount: (draft, signal) => invoke<HoardingCalicoSnapshot>(ENDPOINTS.upsertAccount, { draft }, signal),
    deleteAccount: (id, signal) => invoke<HoardingCalicoSnapshot>(ENDPOINTS.deleteAccount, { id }, signal),
    testAccount: (id, signal) => invoke<AccountStatus>(ENDPOINTS.testAccount, { id }, signal),
    upsertSubscription: (draft, signal) => invoke<HoardingCalicoSnapshot>(ENDPOINTS.upsertSubscription, { draft }, signal),
    deleteSubscription: (id, signal) => invoke<HoardingCalicoSnapshot>(ENDPOINTS.deleteSubscription, { id }, signal),
    listSessions: signal => invoke<readonly SessionOption[]>(ENDPOINTS.listSessions, {}, signal),
    discoverNapCat: signal => invoke<NapCatDiscovery>(ENDPOINTS.discoverNapCat, {}, signal),
    adoptNapCat: (instanceId, signal) => invoke<HoardingCalicoSnapshot>(ENDPOINTS.adoptNapCat, { instanceId }, signal),
    qqLoginStart: (accountId, signal) => invoke<QqLoginStart>(ENDPOINTS.qqLoginStart, { accountId }, signal),
    qqLoginWait: (accountId, signal) => invoke<QqLoginWait>(ENDPOINTS.qqLoginWait, { accountId }, signal),
    qqOneClick: (accountId, signal) => invoke<QqOneClickResult>(ENDPOINTS.qqOneClick, { accountId }, signal),
  }
}
