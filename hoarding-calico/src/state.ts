/**
 * Durable Hoarding-Calico state document.
 *
 * One JSON file under the plugin home. Writes are serialized and atomic. Secrets
 * are never accepted by this module; callers use `ctx.credentials` separately.
 *
 * @module @elysium/hoarding-calico/state
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  ChannelAccount, HoardingCalicoState, DedupeMap, InboundRecord, PendingDelivery,
  RecentConversation, RecentInbound, StandaloneSubscription,
} from './types.ts'
import {
  DEFAULT_MAX_DEDUPE, DEFAULT_MAX_DELIVERIES, DEFAULT_MAX_PENDING, DEFAULT_MAX_RECENT_CONVERSATIONS,
  DEFAULT_MAX_RECENT_INBOUND, STATE_VERSION,
} from './constants.ts'
import { HoardingCalicoError } from './errors.ts'

/** Limits applied to every persisted collection. */
export interface StoreLimits {
  readonly maxPending: number
  readonly maxDeliveries: number
  readonly maxDedupe: number
  readonly maxRecentInbound: number
  readonly maxRecentConversations: number
}

/** Mutable draft used inside one serialized document mutation. */
interface MutableState {
  version: 1
  mode: 'standalone' | 'managed'
  accounts: ChannelAccount[]
  subscriptions: StandaloneSubscription[]
  cursors: Record<string, unknown>
  pending: InboundRecord[]
  deliveries: PendingDelivery[]
  dedupe: Record<string, number>
  recentInbound: RecentInbound[]
  recentConversations: RecentConversation[]
  lastErrors: Record<string, string>
}

const DEFAULT_LIMITS: StoreLimits = {
  maxPending: DEFAULT_MAX_PENDING,
  maxDeliveries: DEFAULT_MAX_DELIVERIES,
  maxDedupe: DEFAULT_MAX_DEDUPE,
  maxRecentInbound: DEFAULT_MAX_RECENT_INBOUND,
  maxRecentConversations: DEFAULT_MAX_RECENT_CONVERSATIONS,
}

function emptyState(): MutableState {
  return {
    version: STATE_VERSION,
    mode: 'standalone',
    accounts: [],
    subscriptions: [],
    cursors: {},
    pending: [],
    deliveries: [],
    dedupe: {},
    recentInbound: [],
    recentConversations: [],
    lastErrors: {},
  }
}

function cloneState(value: HoardingCalicoState): MutableState {
  return structuredClone(value) as MutableState
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

function validateState(value: unknown): MutableState {
  if (!isRecord(value) || value['version'] !== STATE_VERSION) {
    throw new HoardingCalicoError('STATE_INVALID', 'hoarding-calico state document has an unsupported version')
  }
  for (const key of ['accounts', 'subscriptions', 'pending', 'deliveries', 'recentInbound', 'recentConversations']) {
    if (!isArray(value[key])) throw new HoardingCalicoError('STATE_INVALID', `hoarding-calico state ${key} must be an array`)
  }
  if (value['mode'] !== 'standalone' && value['mode'] !== 'managed') {
    throw new HoardingCalicoError('STATE_INVALID', 'hoarding-calico state mode must be standalone or managed')
  }
  if (!isRecord(value['cursors']) || !isRecord(value['dedupe']) || !isRecord(value['lastErrors'])) {
    throw new HoardingCalicoError('STATE_INVALID', 'hoarding-calico state maps must be objects')
  }
  return value as unknown as MutableState
}

function trim(state: MutableState, limits: StoreLimits): void {
  if (state.pending.length > limits.maxPending) state.pending = state.pending.slice(-limits.maxPending)
  if (state.deliveries.length > limits.maxDeliveries) state.deliveries = state.deliveries.slice(-limits.maxDeliveries)
  if (state.recentInbound.length > limits.maxRecentInbound) state.recentInbound = state.recentInbound.slice(-limits.maxRecentInbound)
  if (state.recentConversations.length > limits.maxRecentConversations) {
    state.recentConversations = state.recentConversations.slice(-limits.maxRecentConversations)
  }
  const dedupeEntries = Object.entries(state.dedupe)
  if (dedupeEntries.length > limits.maxDedupe) {
    dedupeEntries.sort((left, right) => left[1] - right[1])
    state.dedupe = Object.fromEntries(dedupeEntries.slice(-limits.maxDedupe)) as Record<string, number>
  }
}

/**
 * One serialized JSON document.
 */
export class HoardingCalicoStore {
  /** Resolves after the first disk read and directory creation. */
  readonly ready: Promise<void>
  private document: HoardingCalicoState = emptyState()
  private queue: Promise<void> = Promise.resolve()

  /**
   * @param stateDir - absolute plugin state directory.
   * @param limits - collection bounds; omitted uses documented defaults.
   */
  constructor(
    private readonly stateDir: string,
    private readonly limits: StoreLimits = DEFAULT_LIMITS,
  ) {
    this.ready = this.open()
  }

  /** Absolute state file path. */
  get file(): string {
    return join(this.stateDir, 'hoarding-calico-state.json')
  }

  private async open(): Promise<void> {
    await mkdir(this.stateDir, { recursive: true, mode: 0o700 })
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      this.document = validateState(parsed)
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        if (error instanceof HoardingCalicoError) throw error
        throw new HoardingCalicoError('STATE_INVALID', `cannot read hoarding-calico state: ${error instanceof Error ? error.message : String(error)}`)
      }
      this.document = emptyState()
      await this.write(this.document)
    }
    this.prune(Date.now())
  }

  private async write(next: HoardingCalicoState): Promise<void> {
    const temporary = `${this.file}.${String(process.pid)}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, this.file)
  }

  /** Apply one serialized mutation and return the committed snapshot. */
  async mutate(mutator: (draft: MutableState) => void): Promise<HoardingCalicoState> {
    let committed: HoardingCalicoState | undefined
    const task = this.queue.then(async () => {
      const draft = cloneState(this.document)
      mutator(draft)
      trim(draft, this.limits)
      await this.write(draft)
      this.document = draft
      committed = structuredClone(draft)
    })
    this.queue = task.then(() => undefined, () => undefined)
    await task
    if (committed === undefined) throw new HoardingCalicoError('STATE_INVALID', 'hoarding-calico state mutation did not commit')
    return committed
  }

  /** Read a stable copy of the committed document. */
  async read(): Promise<HoardingCalicoState> {
    await this.ready
    return structuredClone(this.document)
  }

  /** Read one account by id. */
  async account(id: string): Promise<ChannelAccount | undefined> {
    const state = await this.read()
    return state.accounts.find(account => account.id === id)
  }

  /** Persist one account upsert. */
  async upsertAccount(account: ChannelAccount): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      const index = draft.accounts.findIndex(existing => existing.id === account.id)
      if (index === -1) draft.accounts.push(account)
      else draft.accounts[index] = account
    })
  }

  /** Delete one account and its related subscriptions/recent state. */
  async deleteAccount(id: string): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      draft.accounts = draft.accounts.filter(account => account.id !== id)
      draft.subscriptions = draft.subscriptions.filter(subscription => subscription.accountId !== id)
      draft.recentInbound = draft.recentInbound.filter(entry => entry.accountId !== id)
      draft.recentConversations = draft.recentConversations.filter(entry => entry.accountId !== id)
      delete draft.lastErrors[id]
    })
  }

  /** Persist one subscription upsert. */
  async upsertSubscription(subscription: StandaloneSubscription): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      const index = draft.subscriptions.findIndex(existing => existing.id === subscription.id)
      if (index === -1) draft.subscriptions.push(subscription)
      else draft.subscriptions[index] = subscription
    })
  }

  /** Delete one subscription. */
  async deleteSubscription(id: string): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      draft.subscriptions = draft.subscriptions.filter(subscription => subscription.id !== id)
    })
  }

  /** Set the persisted mode. */
  async setMode(mode: 'standalone' | 'managed'): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => { draft.mode = mode })
  }

  /** Persist one cursor snapshot for a platform account. */
  async setCursor(accountId: string, cursor: unknown): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => { draft.cursors[accountId] = cursor })
  }

  /** Append one inbound record. */
  async addPending(record: InboundRecord): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      if (!draft.pending.some(existing => existing.id === record.id)) draft.pending.push(record)
    })
  }

  /** Remove one or more pending records. */
  async removePending(ids: readonly string[]): Promise<HoardingCalicoState> {
    const wanted = new Set(ids)
    return await this.mutate((draft) => {
      draft.pending = draft.pending.filter(record => !wanted.has(record.id))
    })
  }

  /** Append one pending delivery. */
  async addDelivery(delivery: PendingDelivery): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      if (!draft.deliveries.some(existing => existing.id === delivery.id)) draft.deliveries.push(delivery)
    })
  }

  /** Replace one pending delivery. */
  async updateDelivery(delivery: PendingDelivery): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      const index = draft.deliveries.findIndex(existing => existing.id === delivery.id)
      if (index === -1) draft.deliveries.push(delivery)
      else draft.deliveries[index] = delivery
    })
  }

  /** Remove one delivery. */
  async removeDelivery(id: string): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      draft.deliveries = draft.deliveries.filter(delivery => delivery.id !== id)
    })
  }

  /** Mark a dedupe key at one epoch millisecond. */
  async rememberDedupe(key: string, at: number): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => { draft.dedupe[key] = at })
  }

  /** Whether a dedupe key is still inside its TTL. */
  async seen(key: string, ttlMs: number, now = Date.now()): Promise<boolean> {
    const state = await this.read()
    const at = state.dedupe[key]
    return at !== undefined && now - at <= ttlMs
  }

  /** Remember one replyable inbound target. */
  async rememberRecentInbound(entry: RecentInbound): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      const existing = draft.recentInbound.find(candidate =>
        candidate.channel === entry.channel
        && candidate.accountId === entry.accountId
        && candidate.conversation === entry.conversation
        && candidate.messageId === entry.messageId)
      if (existing === undefined) draft.recentInbound.push(entry)
      else {
        const sessions = new Set([...existing.sessionIds, ...entry.sessionIds])
        draft.recentInbound = draft.recentInbound.map(candidate => candidate === existing
          ? { ...candidate, sessionIds: [...sessions], at: entry.at }
          : candidate)
      }
    })
  }

  /** Remember one recent conversation shown in the settings page. */
  async rememberConversation(entry: RecentConversation): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      const index = draft.recentConversations.findIndex(candidate =>
        candidate.channel === entry.channel
        && candidate.accountId === entry.accountId
        && candidate.conversation === entry.conversation)
      if (index === -1) draft.recentConversations.push(entry)
      else draft.recentConversations[index] = entry
    })
  }

  /** Record one account error without exposing secrets. */
  async setError(accountId: string, error: string | undefined): Promise<HoardingCalicoState> {
    return await this.mutate((draft) => {
      if (error === undefined) delete draft.lastErrors[accountId]
      else draft.lastErrors[accountId] = error
    })
  }

  /** Remove expired pending records, recent targets, and dedupe entries. */
  prune(now = Date.now()): void {
    const draft = cloneState(this.document)
    draft.pending = draft.pending.filter(record => record.expiresAt > now)
    draft.recentInbound = draft.recentInbound.filter(entry => now - entry.at <= 24 * 60 * 60_000)
    const dedupe: Record<string, number> = {}
    for (const [key, at] of Object.entries(draft.dedupe)) {
      if (now - at <= 24 * 60 * 60_000) dedupe[key] = at
    }
    draft.dedupe = dedupe as DedupeMap
    this.document = draft
  }
}
