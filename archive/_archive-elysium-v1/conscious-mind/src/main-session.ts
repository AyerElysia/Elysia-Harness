/**
 * The conscious mind's long session. One agent, one session id, driven by the
 * Harness agent loop — not by a side fetch to a chat-completions endpoint.
 *
 * A pending batch becomes one user message in that session, then the agent
 * runs until idle. Local dialogue uses assistant text. Channel replies use
 * the outbound tools, and pass is available for deliberate silence.
 * @module @elysia/conscious-mind/main-session
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolve } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-commands'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import * as CommandCompact from '@deepseek-ai/dsh-command-compact'
import { createUserMessage, type ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionId, UserMessage } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import type { InboundEvent } from './inbound.ts'
import type { PendingTurn } from './pending.ts'
import { definePassTool } from './pass.ts'
import { StandingPromptError } from './load.ts'
import * as StandingPrompt from './standing-prompts.ts'
import type { Config as StandingPromptConfig } from './standing-prompts.ts'
import * as FileCapabilities from './file-capabilities.ts'
import * as WebCapabilities from './web-capabilities.ts'
import * as SkillCapabilities from './skill-capabilities.ts'
import * as CurrentTime from './current-time.ts'
import { hasLocalDialogueInput, platformMessageSource } from './reply-origin.ts'
import { installLocalSendConfirmation } from './local-send-confirmation.ts'
import { installExternalReplyGuard } from './external-reply-guard.ts'
import { restoreDirectSessionModel } from './restore-direct-session-model.ts'
import * as PlanTools from '@elysia/proactive-system/plan-tools'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Ready concrete agent factory; injected without importing its source tree. */
    agentLoop: unknown
  }
}

/** The one persistent session of the conscious mind. Resume first, create once. */
export const MAIN_SESSION_ID = brandString<SessionId>('elysia-conscious-mind')

/** Stable identity anchor. Never change this for an existing main session. */
export const MAIN_SESSION_CWD = '/home/ayerelysia/Elysia/Elysium/Elysium-Harness/homes/web/conscious-mind'

/** Render event metadata immediately before its original text and image parts. */
export function formatInboundEvent(message: InboundEvent, index: number): string {
  const sender = message.senderName.length > 0
    ? `${message.senderName}(${message.senderId})`
    : message.senderId
  const id = message.messageId.length > 0 ? ` ｜ 消息id ${message.messageId}` : ''
  return `[${index + 1}] 渠道 ${message.channel} ｜ 会话 ${message.conversation}${id}\n${sender}：`
}

/** Render one batch as native text and durable image blocks in arrival order. */
export function formatInboundBatch(batch: readonly InboundEvent[]): ContentBlock[] {
  const content: ContentBlock[] = []
  const appendText = (text: string): void => {
    const last = content.at(-1)
    if (last?.type === 'text') last.text += text
    else content.push({ type: 'text', text })
  }
  batch.forEach((message, index) => {
    appendText(`${index === 0 ? '' : '\n\n'}${formatInboundEvent(message, index)}`)
    for (const part of message.content) {
      if (part.type === 'text') appendText(part.text)
      else content.push({ type: 'image', attachment: part.attachment })
    }
  })
  return content
}

const DSH_CONTEXT_SOURCES = new Set(['agent-instructions', 'runtime-context'])

function isDshContextMessage(message: UserMessage): boolean {
  return DSH_CONTEXT_SOURCES.has(message.source.kind)
}

/**
 * Retire DSH-owned context from the visible surface without deleting history.
 * Empty replacements are idempotent and keep ordinary user messages untouched.
 */
export function clearMainSessionDshContext(agent: Agent): number {
  let cleared = 0
  for (const seq of [...agent.session.surface.nodes]) {
    // Existing Session history read; surface replacement preserves the event log.
    const event = agent.session.eventAt(seq)
    if (event?.type !== 'user/message' || !isDshContextMessage(event.data) || event.data.content.length === 0) continue
    agent.session.append('user/message', createUserMessage({
      content: [],
      source: event.data.source,
    }), {
      surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
      sourceEventSeqs: [seq],
    })
    cleared += 1
  }
  return cleared
}

/** Keep generic Harness runtime and workspace instructions out of Elysia only. */
export function isolateMainAgentContext(agentCtx: Context, agent?: Agent): () => void {
  const restoreRuntimeContext = agentCtx.systemPrompt.suppressRuntimeContext()
  // Be the outermost waterfall listener: after next() returns, every producer
  // has finished. Own the root listener's disposer in this agent's scope.
  const removeFilter = agentCtx.effect(() => agentCtx.root.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || payload.agent.id !== MAIN_SESSION_ID) return decision
    return { ...decision, messages: decision.messages.filter(message => !isDshContextMessage(message)) }
  }, { prepend: true }), 'elysia-conscious-mind.context-filter()')
  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    try { removeFilter() } finally { restoreRuntimeContext() }
  }
  try {
    if (agent !== undefined) clearMainSessionDshContext(agent)
  } catch (error) {
    dispose()
    throw error
  }
  return dispose
}

interface MainAgentComposition {
  fingerprint: string
  ready: Promise<void>
  complete: boolean
}

const mainCompositions = new WeakMap<Context, MainAgentComposition>()

export interface MainSessionConfig extends StandingPromptConfig {
  /** IANA fallback clock zone for IM and scheduled inputs. Defaults to Asia/Shanghai. */
  timeZone?: string
  /** Expose native reminders in this main-agent scope. Defaults to false. */
  scheduledPlans?: boolean
  workspaceDir?: string
  backupDir?: string
  maxPromptBytes?: number
  backupRetention?: number
}

function fixedPromptConfig(config: MainSessionConfig): MainSessionConfig {
  if (config.baseDir.length === 0) throw new StandingPromptError('standing prompt baseDir must not be empty')
  return {
    baseDir: resolve(config.baseDir),
    files: [...config.files],
    required: [...config.required ?? ['SOUL.md']],
    complete: config.complete ?? true,
    timeZone: config.timeZone ?? 'Asia/Shanghai',
    ...config.scheduledPlans === undefined ? {} : { scheduledPlans: config.scheduledPlans },
    ...config.workspaceDir === undefined ? {} : { workspaceDir: resolve(config.workspaceDir) },
    ...config.backupDir === undefined ? {} : { backupDir: resolve(config.backupDir) },
    ...config.maxPromptBytes === undefined ? {} : { maxPromptBytes: config.maxPromptBytes },
    ...config.backupRetention === undefined ? {} : { backupRetention: config.backupRetention },
  }
}

/**
 * Compose the main agent's scoped prompt and tools. The same fixed standing
 * composition is used on create and resume; other sessions select their own.
 */
export function composeMainAgent(agentCtx: Context, promptConfig: MainSessionConfig, agent?: Agent): Promise<void> {
  let config: MainSessionConfig
  try {
    config = fixedPromptConfig(promptConfig)
  } catch (error) {
    return Promise.reject(error)
  }
  const fingerprint = JSON.stringify(config)
  const existing = mainCompositions.get(agentCtx)
  if (existing !== undefined) {
    if (existing.fingerprint !== fingerprint) {
      return Promise.reject(new Error('主意识作用域已使用不同的固定提示词组合，拒绝替换'))
    }
    return existing.ready
  }
  const composition: MainAgentComposition = { fingerprint, ready: Promise.resolve(), complete: false }
  mainCompositions.set(agentCtx, composition)
  composition.ready = (async () => {
    const prompt = await agentCtx.plugin(StandingPrompt, config)
    let currentTime: { dispose(): Promise<unknown> } | undefined
    let capabilities: { dispose(): Promise<unknown> } | undefined
    let web: { dispose(): Promise<unknown> } | undefined
    let skills: { dispose(): Promise<unknown> } | undefined
    let plans: { dispose(): Promise<unknown> } | undefined
    let compaction: { dispose(): Promise<unknown> } | undefined
    let compactCommand: { dispose(): Promise<unknown> } | undefined
    let removeIsolation: (() => void) | undefined
    let removePass: (() => void) | undefined
    let removeRestriction: (() => void) | undefined
    let removeLocalSendConfirmation: (() => void) | undefined
    let removeExternalReplyGuard: (() => void) | undefined
    try {
      removeIsolation = isolateMainAgentContext(agentCtx, agent)
      currentTime = await agentCtx.plugin(CurrentTime, { timeZone: config.timeZone ?? 'Asia/Shanghai' })
      // Use the same injected child-plugin path as Web presets. Calling the
      // mount function directly would hide workingDirectory in a real Agent scope.
      capabilities = await agentCtx.plugin(FileCapabilities, {
        baseDir: config.baseDir,
        files: config.files,
        required: config.required ?? ['SOUL.md'],
        workspaceDir: config.workspaceDir ?? resolve(config.baseDir, '../workspace'),
        backupDir: config.backupDir ?? resolve(config.baseDir, '../standing-prompt-backups'),
        ...config.maxPromptBytes === undefined ? {} : { maxPromptBytes: config.maxPromptBytes },
        ...config.backupRetention === undefined ? {} : { backupRetention: config.backupRetention },
      })
      web = await agentCtx.plugin(WebCapabilities)
      skills = await agentCtx.plugin(SkillCapabilities, {
        rootDir: resolve(config.workspaceDir ?? resolve(config.baseDir, '../workspace'), 'skills'),
      })
      if (config.scheduledPlans === true) plans = await agentCtx.plugin(PlanTools)
      // Reuse DSH's durable compaction transaction and human command. Manual
      // only: adding this entry point must not change automatic turn behavior.
      compaction = await agentCtx.plugin(BasicCompactionEngine, { auto: false })
      compactCommand = await agentCtx.plugin(CommandCompact)
      removePass = agentCtx.tools.register(definePassTool())
      removeRestriction = agentCtx.tools.restrict({ allow: ['send_text', 'send_voice', 'read_image'] })
      removeLocalSendConfirmation = installLocalSendConfirmation(agentCtx, hasLocalDialogueInput)
      removeExternalReplyGuard = installExternalReplyGuard(agentCtx)
      agentCtx.effect(() => () => {
        removeExternalReplyGuard?.()
        removeLocalSendConfirmation?.()
        if (mainCompositions.get(agentCtx) === composition) mainCompositions.delete(agentCtx)
      }, 'elysia-conscious-mind.composition()')
      composition.complete = true
    } catch (error) {
      const cleanup = await Promise.allSettled([
        Promise.resolve().then(() => removeExternalReplyGuard?.()),
        Promise.resolve().then(() => removeLocalSendConfirmation?.()),
        Promise.resolve().then(() => removeRestriction?.()),
        Promise.resolve().then(() => removePass?.()),
        Promise.resolve().then(() => removeIsolation?.()),
        Promise.resolve().then(() => compactCommand?.dispose()),
        Promise.resolve().then(() => compaction?.dispose()),
        Promise.resolve().then(() => plans?.dispose()),
        Promise.resolve().then(() => skills?.dispose()),
        Promise.resolve().then(() => web?.dispose()),
        Promise.resolve().then(() => capabilities?.dispose()),
        Promise.resolve().then(() => currentTime?.dispose()),
        Promise.resolve().then(() => prompt?.dispose()),
      ])
      const failures = cleanup.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (failures.length > 0) {
        throw new AggregateError([error, ...failures.map(result => result.reason)], '主意识装配失败且子插件清理失败')
      }
      throw error
    }
  })().catch((error: unknown) => {
    if (mainCompositions.get(agentCtx) === composition) mainCompositions.delete(agentCtx)
    throw error
  })
  return composition.ready
}

async function resumeOrCreateMainAgent(ctx: Context, promptConfig: MainSessionConfig): Promise<AgentHandle> {
  const borrowed = (): AgentHandle | undefined => {
    const agent = ctx.agents.get(MAIN_SESSION_ID)
    if (agent === undefined) return undefined
    const composition = mainCompositions.get(agent.ctx)
    if (composition?.complete !== true || composition.fingerprint !== JSON.stringify(fixedPromptConfig(promptConfig))) {
      throw new Error('已存在的主意识实例尚未完成本插件的提示词与工具隔离装配，拒绝借用；请关闭该实例后由主意识重新恢复')
    }
    return { agent, dispose: async () => {} }
  }
  const existing = borrowed()
  if (existing !== undefined) return existing
  const setup = (agentCtx: Context, agent: Agent): Promise<void> => composeMainAgent(agentCtx, promptConfig, agent)
  const agentOptions = ctx.agentDefaultModel.currentSelection()
  const meta = { cwd: MAIN_SESSION_CWD }
  try {
    return await ctx.agents.resume({
      resumeSessionId: MAIN_SESSION_ID,
      agentOptions: { ...agentOptions },
      setup: (agentCtx, agent) => {
        restoreDirectSessionModel(agent, MAIN_SESSION_ID)
        return setup(agentCtx, agent)
      },
    })
  } catch (error) {
    // The web UI may have resumed the visible session while resume was loading.
    // Reuse that live Agent instead of trying to create the same id again.
    const concurrent = borrowed()
    if (concurrent !== undefined) return concurrent
    process.stderr.write(`主意识 resume 失败：${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}\n`)
    return await ctx.agents.create({ sessionId: MAIN_SESSION_ID, agentOptions, setup, meta })
  }
}

/** Pending entry point plus readiness of the correctly composed, published main Agent. */
export interface MainSessionTurn extends PendingTurn {
  readonly ready: Promise<Agent>
}

/**
 * Build the pending turn that drives the long session through the Harness
 * agent registry. The handle is memoized; a failed resume/create is retried
 * on the next batch instead of wedging the queue.
 * @param ctx - context providing `agents` and the scoped tool world.
 * @param promptConfig - fixed standing composition for this existing main session.
 * @returns the pending-turn handler.
 */
export function createMainSessionTurn(ctx: Context, selectedPromptConfig: MainSessionConfig): MainSessionTurn {
  const promptConfig = fixedPromptConfig(selectedPromptConfig)
  let mainAgent: Promise<AgentHandle> | undefined
  const readiness = Promise.withResolvers<Agent>()
  // Callers without plans may never await ready; explicit consumers still see rejection.
  void readiness.promise.catch((_error: unknown) => undefined)
  const ensure = (): Promise<AgentHandle> => {
    mainAgent ??= resumeOrCreateMainAgent(ctx, promptConfig).then((handle) => {
      readiness.resolve(handle.agent)
      return handle
    }).catch((error: unknown) => {
      mainAgent = undefined
      throw error
    })
    return mainAgent
  }
  // Resume with our scoped setup before the Web UI can adopt the visible
  // session under its default preset. Waiting for the first inbound batch is
  // too late: that path used to borrow an unscoped, 32-tool agent. Global
  // read_image may mount slightly later than agentLoop, so retry until the
  // complete scoped world is ready instead of falling back to that preset.
  let preheatRetry: ReturnType<typeof setTimeout> | undefined
  const preheat = (): void => {
    void ensure().catch((error: unknown) => {
      process.stderr.write(`主意识预热失败：${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}\n`)
      preheatRetry = setTimeout(preheat, 1000)
      preheatRetry.unref()
    })
  }
  preheat()
  ctx.effect(() => () => {
    readiness.reject(new Error('Main session owner stopped before readiness'))
    if (preheatRetry !== undefined) clearTimeout(preheatRetry)
    void mainAgent?.then(handle => handle.dispose()).catch(() => {})
  }, 'elysia-conscious-mind.main-session()')
  const turn: PendingTurn = async batch => {
    const handle = await ensure()
    handle.agent.followup(createUserMessage({
      content: formatInboundBatch(batch),
      source: platformMessageSource,
    }))
    await handle.agent.whenIdle()
  }
  return Object.assign(turn, { ready: readiness.promise })
}
