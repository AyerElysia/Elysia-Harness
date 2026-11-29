/**
 * Session tools merged from Session-Communication: group-scoped listing,
 * history reading, direct messaging, and Session creation with the same
 * basics as the human new-conversation flow.
 *
 * @module @elysia/context-gate/session-tools
 */

import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ContextGateStore } from './state.ts'
import type { GroupService } from './groups.ts'
import type { SessionCreateResult, SessionInfo, SessionMessage, SessionSendResult } from './types.ts'
import { ContextGateError } from './errors.ts'

/** Minimal structural Session summary used by the list. */
interface SummaryLike {
  readonly sessionId: string
  readonly updatedAt: number
  readonly running: boolean
  readonly blank: boolean
  readonly cwd?: string
  readonly projections?: unknown
}

/** Minimal structural Session Controller face. */
interface SessionControllerLike {
  list(request: { readonly cursor?: string }, signal: AbortSignal): Promise<{ readonly items: readonly SummaryLike[] }>
  events(request: {
    readonly address: { readonly kind: 'session'; readonly sessionId: string }
    readonly maxMessages?: number
  }, signal: AbortSignal): Promise<{
    readonly records: readonly { readonly type: 'event'; readonly event: { readonly type: string; readonly seq: number; readonly time: number; readonly data: unknown } }[]
    readonly hasMore: boolean
  }>
  projections(request: { readonly sessionId: string }, signal: AbortSignal): Promise<
    | { readonly kind: 'sequenced'; readonly values: { readonly title?: unknown } }
    | { readonly kind: 'migration-required'; readonly values: { readonly title?: unknown } }
    | null
  >
  create(request: {
    readonly workspaceId?: string
    readonly cwd?: string
    readonly agentPreset?: string
  }): Promise<{ readonly sessionId: string; readonly agentPreset?: string }>
  selectModel(request: {
    readonly sessionId: string
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }): Promise<{ readonly selected: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string } }>
  prompt(request: {
    readonly requestId: string
    readonly sessionId: string
    readonly mode: 'queue' | 'steer'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }, signal: AbortSignal): Promise<{ readonly accepted: true }>
  rename(request: { readonly sessionId: string; readonly title: string }): Promise<{ readonly title: string; readonly seq: number }>
}

/** Minimal structural workspace registry. */
interface WorkspaceRegistryLike {
  get(id: string): { readonly path: string } | undefined
}

/** Minimal structural model resolver. */
interface LlmLike {
  resolveCallConfig(selection: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string }): Promise<unknown>
}

/** One Session create request accepted by the tool. */
export interface SessionCreateSpec {
  readonly group?: string
  readonly preset?: string
  readonly workspace?: string
  readonly cwd?: string
  readonly title?: string
  readonly provider?: string
  readonly model?: string
  readonly reasoningEffort?: string
}

/** Session tools for one Host. */
export class SessionTools {
  /**
   * @param ctx - Host context carrying Session, title, workspace, LLM, and Agent services.
   * @param store - gate document for group membership.
   * @param groups - group access checks.
   */
  constructor(
    private readonly ctx: Context,
    private readonly store: ContextGateStore,
    private readonly groups: GroupService,
  ) {}

  private controller(): SessionControllerLike {
    const service = this.service<SessionControllerLike>('sessionController')
    if (service === undefined) throw new ContextGateError('SESSION_NOT_FOUND', 'session-controller is unavailable')
    return service
  }

  /** Read an optional Host service without failing when this deployment omits it. */
  private service<T>(name: string): T | undefined {
    try {
      return this.ctx.get(name) as T | undefined
    } catch {
      return undefined
    }
  }

  /** List the caller's group members; an ungrouped caller sees only itself. */
  async list(callerSessionId: string, signal: AbortSignal): Promise<readonly SessionInfo[]> {
    const groupId = this.store.groupOf(callerSessionId)
    const listed = await this.controller().list({}, signal)
    const rows = groupId === undefined
      ? listed.items.filter(item => item.sessionId === callerSessionId)
      : listed.items.filter(item => this.store.groupOf(item.sessionId) === groupId)
    const infos: SessionInfo[] = []
    for (const row of rows) {
      infos.push(await this.info(row, groupId, signal))
    }
    if (infos.length === 0 && groupId === undefined) {
      infos.push({ sessionId: callerSessionId, running: false, blank: false, updatedAt: 0 })
    }
    return infos
  }

  /** Read one visible history page inside the group boundary. */
  async read(callerSessionId: string, targetSessionId: string, maxMessages: number, signal: AbortSignal): Promise<{
    readonly sessionId: string
    readonly title?: string
    readonly messages: readonly SessionMessage[]
    readonly hasMore: boolean
  }> {
    this.authorize(callerSessionId, targetSessionId)
    const limit = Math.max(1, Math.min(200, Math.trunc(maxMessages)))
    const page = await this.controller().events({
      address: { kind: 'session', sessionId: targetSessionId },
      maxMessages: limit,
    }, signal)
    const messages: SessionMessage[] = []
    for (const record of page.records) {
      if (record.type !== 'event') continue
      const event = record.event
      const role = event.type === 'user/message' ? 'user' : event.type === 'assistant/message' ? 'assistant' : undefined
      if (role === undefined) continue
      const text = messageText(event.data)
      if (text === '') continue
      messages.push({ seq: event.seq, time: event.time, role, text })
    }
    const title = await this.titleOf(targetSessionId, signal)
    return {
      sessionId: targetSessionId,
      ...(title === undefined ? {} : { title }),
      messages: messages.slice(-limit),
      hasMore: page.hasMore,
    }
  }

  /** Send one direct user message to one or more group members. */
  async send(callerSessionId: string, targets: readonly string[], text: string, signal: AbortSignal): Promise<readonly SessionSendResult[]> {
    const content = text.trim()
    if (content === '') throw new ContextGateError('SESSION_OUT_OF_GROUP', 'message text must not be blank')
    const unique = [...new Set(targets)]
    if (unique.length === 0) throw new ContextGateError('SESSION_OUT_OF_GROUP', 'at least one target session is required')
    for (const target of unique) this.authorize(callerSessionId, target)
    const results: SessionSendResult[] = []
    for (const target of unique) {
      const title = await this.titleOf(target, signal)
      try {
        await this.controller().prompt({
          requestId: randomUUID(),
          sessionId: target,
          mode: 'queue',
          content: [{ type: 'text', text: content }],
        }, signal)
        results.push({ sessionId: target, ...(title === undefined ? {} : { title }), accepted: true })
      } catch (error: unknown) {
        results.push({
          sessionId: target,
          ...(title === undefined ? {} : { title }),
          accepted: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return results
  }

  /** Create one Session with the caller's group and the requested basics. */
  async create(callerSessionId: string, spec: SessionCreateSpec, signal: AbortSignal): Promise<SessionCreateResult> {
    signal.throwIfAborted()
    const callerGroup = this.store.groupOf(callerSessionId)
    let groupId = spec.group ?? callerGroup
    if (spec.group !== undefined && spec.group !== callerGroup) {
      throw new ContextGateError('SESSION_OUT_OF_GROUP', 'a new Session cannot join a group the caller does not belong to', {
        callerSessionId, groupId: spec.group,
      })
    }
    if (groupId !== undefined && this.store.group(groupId) === undefined) {
      throw new ContextGateError('GROUP_UNKNOWN', `session group ${JSON.stringify(groupId)} does not exist`, { groupId })
    }
    if (spec.workspace !== undefined && spec.cwd !== undefined) {
      throw new ContextGateError('GROUP_INVALID', 'session_create accepts workspace or cwd, not both')
    }
    const workspaceRegistry = this.service<WorkspaceRegistryLike>('workspaceRegistry')
    const workspace = spec.workspace === undefined ? undefined : workspaceRegistry?.get(spec.workspace)
    let cwd: string | undefined = spec.cwd
    if (spec.workspace !== undefined && workspace === undefined) {
      if (!isAbsolute(spec.workspace)) {
        throw new ContextGateError('GROUP_INVALID', `workspace ${JSON.stringify(spec.workspace)} is neither registered nor an absolute cwd`)
      }
      cwd = spec.workspace
    }
    if (cwd !== undefined && !isAbsolute(cwd)) {
      throw new ContextGateError('GROUP_INVALID', 'cwd must be an absolute path')
    }
    if (spec.provider !== undefined || spec.model !== undefined) {
      if (spec.provider === undefined || spec.model === undefined) {
        throw new ContextGateError('GROUP_INVALID', 'provider and model must be supplied together')
      }
      const llm = this.service<LlmLike>('llm')
      if (llm === undefined) throw new ContextGateError('GROUP_INVALID', 'the Host cannot resolve model selections')
      try {
        await llm.resolveCallConfig({
          provider: spec.provider,
          model: spec.model,
          ...(spec.reasoningEffort === undefined ? {} : { reasoningEffort: spec.reasoningEffort }),
        })
      } catch (error: unknown) {
        throw new ContextGateError('GROUP_INVALID', `model selection is unavailable: ${error instanceof Error ? error.message : String(error)}`, {
          provider: spec.provider, model: spec.model,
        })
      }
    }
    let created: { readonly sessionId: string; readonly agentPreset?: string }
    try {
      created = await this.controller().create({
        ...(workspace === undefined ? {} : { workspaceId: spec.workspace }),
        ...(cwd === undefined ? {} : { cwd }),
        ...(spec.preset === undefined ? {} : { agentPreset: spec.preset }),
      })
    } catch (error: unknown) {
      throw new ContextGateError('GROUP_INVALID', `session creation failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    const warnings: string[] = []
    let appliedTitle: string | undefined
    if (spec.model !== undefined && spec.provider !== undefined) {
      try {
        await this.controller().selectModel({
          sessionId: created.sessionId,
          provider: spec.provider,
          model: spec.model,
          ...(spec.reasoningEffort === undefined ? {} : { reasoningEffort: spec.reasoningEffort }),
        })
      } catch (error: unknown) {
        warnings.push(`model selection was not applied: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (spec.title !== undefined && spec.title.trim() !== '') {
      try {
        const renamed = await this.controller().rename({ sessionId: created.sessionId, title: spec.title })
        appliedTitle = renamed.title
      } catch (error: unknown) {
        warnings.push(`title was not applied: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (appliedTitle === undefined) appliedTitle = await this.titleOf(created.sessionId, signal)
    let assignedGroupId = groupId
    if (groupId !== undefined) {
      try {
        await this.store.addGroupMember(groupId, created.sessionId, Date.now())
      } catch (error: unknown) {
        // The Session exists once the Host returned it; a group deleted in the
        // same tick must not turn the created Session into a failed operation.
        assignedGroupId = undefined
        warnings.push(`group was not applied: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const selected = spec.model === undefined
      ? undefined
      : { provider: spec.provider as string, model: spec.model, ...(spec.reasoningEffort === undefined ? {} : { reasoningEffort: spec.reasoningEffort }) }
    return {
      sessionId: created.sessionId,
      ...(assignedGroupId === undefined ? {} : { groupId: assignedGroupId }),
      ...(created.agentPreset === undefined ? {} : { agentPreset: created.agentPreset }),
      ...(workspace === undefined ? (cwd === undefined ? {} : { workspace: cwd }) : { workspace: workspace.path }),
      ...(selected === undefined ? {} : {
        provider: selected.provider,
        model: selected.model,
        ...(selected.reasoningEffort === undefined ? {} : { reasoningEffort: selected.reasoningEffort }),
      }),
      ...(appliedTitle === undefined ? {} : { title: appliedTitle }),
      ...(warnings.length === 0 ? {} : { warnings }),
    }
  }

  /** Enforce the group boundary for one session target. */
  private authorize(callerSessionId: string, targetSessionId: string): void {
    if (!this.groups.sameGroup(callerSessionId, targetSessionId)) {
      throw new ContextGateError('SESSION_OUT_OF_GROUP', `session ${JSON.stringify(targetSessionId)} is outside the caller's session group`, {
        callerSessionId, targetSessionId,
      })
    }
  }

  /** Resolve one summary with its title and group metadata. */
  private async info(row: SummaryLike, groupId: string | undefined, signal: AbortSignal): Promise<SessionInfo> {
    const title = await this.titleOf(row.sessionId, signal)
    const groupName = groupId === undefined ? undefined : this.store.group(groupId)?.name
    return {
      sessionId: row.sessionId,
      ...(title === undefined ? {} : { title }),
      ...(row.cwd === undefined ? {} : { cwd: row.cwd }),
      running: row.running,
      blank: row.blank,
      updatedAt: row.updatedAt,
      ...(groupId === undefined ? {} : { groupId }),
      ...(groupName === undefined ? {} : { groupName }),
    }
  }

  /** Read one session's projected title without failing the caller. */
  private async titleOf(sessionId: string, signal: AbortSignal): Promise<string | undefined> {
    try {
      const projections = await this.controller().projections({ sessionId }, signal)
      const value = projections === null ? undefined : projections.values.title
      return typeof value === 'string' && value !== '' ? value : undefined
    } catch {
      return undefined
    }
  }
}

/** Extract visible text from one message event body. */
function messageText(data: unknown): string {
  if (typeof data !== 'object' || data === null) return ''
  const content = (data as { readonly content?: unknown }).content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block): block is { readonly type: 'text'; readonly text: string } =>
      typeof block === 'object' && block !== null
      && (block as { readonly type?: unknown }).type === 'text'
      && typeof (block as { readonly text?: unknown }).text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}