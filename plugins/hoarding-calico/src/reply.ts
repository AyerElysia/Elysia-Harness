/**
 * The single unified channel_reply tool.
 *
 * @module @elysium/hoarding-calico/reply
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { HoardingCalico } from './service.ts'
import type { ChannelReplyArguments, ChannelReplyResult } from './types.ts'

/** Build one channel_reply tool bound to the Host service. */
export function defineChannelReplyTool(service: HoardingCalico) {
  return defineTool({
    name: 'channel_reply',
    description: '回复外部 IM 消息。使用入站上下文中的 [回复对象] 填入 target，content 为要发送的正文。一次调用发送一条消息。',
    parameters: {
      target: {
        type: 'object',
        required: true,
        additionalProperties: false,
        description: '从入站消息的 [回复对象] 原样复制。',
        properties: {
          channel: {
            type: 'string',
            required: true,
            description: '渠道：feishu、kook 或 qq。',
          },
          account: {
            type: 'string',
            required: true,
            description: '入站消息标注的账号 id。',
          },
          conversation: {
            type: 'string',
            required: true,
            description: '入站消息标注的会话 id。',
          },
          messageId: {
            type: 'string',
            description: '要引用的入站消息 id；省略时使用该账号/会话最近一条入站消息。',
          },
        },
      },
      content: {
        type: 'string',
        required: true,
        description: '要发送给对方的文本。换行保留，不自动拆分。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          messageId: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(_args, value): ContentBlock[] {
        const text = value.ok
          ? `已发送${value.messageId === undefined ? '' : `（消息 id: ${value.messageId}）`}`
          : `发送失败：${value.error ?? '未知错误'}`
        return [{ type: 'text', text }]
      },
    },
    isConcurrencySafe: () => false,
    async execute(args, exec): Promise<ChannelReplyResult> {
      return await service.reply(args as ChannelReplyArguments, exec.signal)
    },
  })
}

/** Register the reply tool with the tools service. */
export function registerChannelReplyTool(
  ctx: Context,
  service: HoardingCalico,
  requireApproval = true,
): void {
  ctx.inject(['tools'], (scope) => {
    scope.effect(() => scope.tools.register(defineChannelReplyTool(service)), 'hoarding-calico: channel_reply')
  })
  if (!requireApproval) return
  ctx.effect(() => ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name !== 'channel_reply') return next()
    const decision = await next()
    if (decision.kind !== 'allow') return decision
    return {
      kind: 'ask' as const,
      reason: '向外部 IM 渠道发送回复',
      displayReason: {
        en: 'Send this reply to the external channel?',
        zh: '确认向外部渠道发送这条回复？',
      },
    }
  }), 'hoarding-calico: reply approval')
}
