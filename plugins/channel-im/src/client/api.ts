/**
 * Browser-side Remote adapter for Channel-IM.
 *
 * @module @elysium/channel-im/client/api
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {
  AccountDraft, AccountStatus, ChannelImSnapshot, NapCatDiscovery, QqLoginStart, QqLoginWait,
  QqOneClickResult, SessionOption, SubscriptionDraft,
} from '../types.ts'

/** One refused Remote call. */
export class ChannelImRemoteError extends Error {
  /**
   * @param code - `channelIm/<CODE>` as answered by the Host.
   * @param message - Host explanation.
   */
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'ChannelImRemoteError'
  }
}

/** Every settings-page operation. */
export interface ChannelImApi {
  state(signal: AbortSignal): Promise<ChannelImSnapshot>
  setMode(mode: 'standalone' | 'managed', signal: AbortSignal): Promise<ChannelImSnapshot>
  upsertAccount(draft: AccountDraft, signal: AbortSignal): Promise<ChannelImSnapshot>
  deleteAccount(id: string, signal: AbortSignal): Promise<ChannelImSnapshot>
  testAccount(id: string, signal: AbortSignal): Promise<AccountStatus>
  upsertSubscription(draft: SubscriptionDraft, signal: AbortSignal): Promise<ChannelImSnapshot>
  deleteSubscription(id: string, signal: AbortSignal): Promise<ChannelImSnapshot>
  listSessions(signal: AbortSignal): Promise<readonly SessionOption[]>
  discoverNapCat(signal: AbortSignal): Promise<NapCatDiscovery>
  adoptNapCat(instanceId: string, signal: AbortSignal): Promise<ChannelImSnapshot>
  qqLoginStart(accountId: string, signal: AbortSignal): Promise<QqLoginStart>
  qqLoginWait(accountId: string, signal: AbortSignal): Promise<QqLoginWait>
  qqOneClick(accountId: string, signal: AbortSignal): Promise<QqOneClickResult>
}

const ENDPOINTS = {
  state: 'channelIm/state',
  setMode: 'channelIm/setMode',
  upsertAccount: 'channelIm/upsertAccount',
  deleteAccount: 'channelIm/deleteAccount',
  testAccount: 'channelIm/testAccount',
  upsertSubscription: 'channelIm/upsertSubscription',
  deleteSubscription: 'channelIm/deleteSubscription',
  listSessions: 'channelIm/listSessions',
  discoverNapCat: 'channelIm/discoverNapCat',
  adoptNapCat: 'channelIm/adoptNapCat',
  qqLoginStart: 'channelIm/qqLoginStart',
  qqLoginWait: 'channelIm/qqLoginWait',
  qqOneClick: 'channelIm/qqOneClick',
} as const

/** Create one API bound to the connection RPC. */
export function createChannelImApi(rpc: Pick<ClientConnectionRpc, 'call'>): ChannelImApi {
  async function invoke<T>(endpoint: string, args: object, signal: AbortSignal): Promise<T> {
    const result = await rpc.call('/api', endpoint, { args }, signal)
    signal.throwIfAborted()
    if (!result.ok) throw new ChannelImRemoteError(result.error.code, result.error.message)
    return result.value as T
  }
  return {
    state: signal => invoke<ChannelImSnapshot>(ENDPOINTS.state, {}, signal),
    setMode: (mode, signal) => invoke<ChannelImSnapshot>(ENDPOINTS.setMode, { mode }, signal),
    upsertAccount: (draft, signal) => invoke<ChannelImSnapshot>(ENDPOINTS.upsertAccount, { draft }, signal),
    deleteAccount: (id, signal) => invoke<ChannelImSnapshot>(ENDPOINTS.deleteAccount, { id }, signal),
    testAccount: (id, signal) => invoke<AccountStatus>(ENDPOINTS.testAccount, { id }, signal),
    upsertSubscription: (draft, signal) => invoke<ChannelImSnapshot>(ENDPOINTS.upsertSubscription, { draft }, signal),
    deleteSubscription: (id, signal) => invoke<ChannelImSnapshot>(ENDPOINTS.deleteSubscription, { id }, signal),
    listSessions: signal => invoke<readonly SessionOption[]>(ENDPOINTS.listSessions, {}, signal),
    discoverNapCat: signal => invoke<NapCatDiscovery>(ENDPOINTS.discoverNapCat, {}, signal),
    adoptNapCat: (instanceId, signal) => invoke<ChannelImSnapshot>(ENDPOINTS.adoptNapCat, { instanceId }, signal),
    qqLoginStart: (accountId, signal) => invoke<QqLoginStart>(ENDPOINTS.qqLoginStart, { accountId }, signal),
    qqLoginWait: (accountId, signal) => invoke<QqLoginWait>(ENDPOINTS.qqLoginWait, { accountId }, signal),
    qqOneClick: (accountId, signal) => invoke<QqOneClickResult>(ENDPOINTS.qqOneClick, { accountId }, signal),
  }
}
