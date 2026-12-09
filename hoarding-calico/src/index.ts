/**
 * Host entry of @elysium/hoarding-calico.
 *
 * Mounts the Hoarding-Calico service, registers the single channel_reply tool, and
 * supplies its Chinese display name to the optional tool face.
 *
 * @module @elysium/hoarding-calico
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { HoardingCalico, resolveConfig } from './service.ts'
import { registerChannelReplyTool } from './reply.ts'
import { REPLY_TOOL_NAME_ZH } from './constants.ts'

/** Cordis plugin name. */
export const name = 'hoarding-calico'

/** Prerequisite services of the Host row. */
export const inject = ['attachments', 'credentials']

/** The manager this standalone-capable source declares. */
export const managedBy = 'daybreakSentinel'

/** Host configuration. */
export interface Config {
  /** Absolute directory holding hoarding-calico-state.json. */
  stateDir: string
  /** Standalone batch quiet window in milliseconds. */
  batchMs?: number
  /** Standalone batch total wait ceiling in milliseconds. */
  maxWaitMs?: number
  /** Pending inbound cap. */
  maxPending?: number
  /** Recent inbound reply-target cap. */
  maxRecentInbound?: number
  /** Pending delivery cap. */
  maxDeliveries?: number
  /** Ask before sending a channel reply. Defaults to true. */
  replyApproval?: boolean
}

/** Validation and defaults for {@link Config}. */
export const Config: z<Config> = z.object({
  stateDir: z.string().required(),
  batchMs: z.number().default(1_000),
  maxWaitMs: z.number().default(5_000),
  maxPending: z.number().default(200),
  maxRecentInbound: z.number().default(500),
  maxDeliveries: z.number().default(500),
  replyApproval: z.boolean().default(true),
})

/**
 * Mount the Host service and its reply tool.
 * @param ctx - Host context carrying attachments and credentials.
 * @param config - state directory and queue bounds.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const service = new HoardingCalico(ctx, resolveConfig(config))
  registerChannelReplyTool(ctx, service, config.replyApproval ?? true)
  registerToolNames(ctx)
  ctx.effect(() => () => service.dispose(), 'hoarding-calico: service lifetime')
  await service.ready
}

/** Supply the Chinese tool name to the optional tool face. */
function registerToolNames(ctx: Context): void {
  ctx.inject(['relentlessSword'], (scope) => {
    const relentlessSword = scope.get('relentlessSword') as
      | { registerToolName(toolId: string, nameZh: string): () => void }
      | undefined
    if (relentlessSword === undefined) return
    scope.effect(() => relentlessSword.registerToolName('channel_reply', REPLY_TOOL_NAME_ZH), 'hoarding-calico: reply tool name')
  })
}
