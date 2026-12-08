/**
 * Inbound normalization helpers.
 *
 * The model-visible text always starts with the source line and a copyable
 * reply-target JSON object. The rest of the pipeline adds admitted image
 * blocks after this text.
 *
 * @module @elysium/hoarding-calico/inbound
 */

import type { AdmittedPromptContentPart } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { Channel, InboundRecord, ReplyTarget } from './types.ts'

const CHANNEL_LABELS: Readonly<Record<Channel, string>> = {
  feishu: '飞书',
  kook: 'KOOK',
  qq: 'QQ',
}

/** Display name of one channel. */
export function channelLabel(channel: Channel): string {
  return CHANNEL_LABELS[channel]
}

/** Reply target copied from one inbound record. */
export function replyTargetOf(record: InboundRecord): ReplyTarget {
  return {
    channel: record.channel,
    account: record.accountId,
    conversation: record.conversation.id,
    messageId: record.message.id,
  }
}

/** One-line summary; never contains message body. */
export function messageSummary(record: InboundRecord): string {
  return `${channelLabel(record.channel)}${record.conversation.type === 'private' ? '私聊' : '群聊'}消息 · ${record.message.senderName || record.message.senderId}`
}

/** Model-visible source header and reply-object line. */
export function formatInboundText(record: InboundRecord): string {
  const sender = record.message.senderName || record.message.senderId
  const source = `[来源] ${channelLabel(record.channel)} · 账号 ${record.accountId} · 会话 ${record.conversation.id} · 消息 ${record.message.id} · 发送者 ${sender}`
  const target = `[回复对象] ${JSON.stringify(replyTargetOf(record))}`
  return `${source}\n${target}\n${record.text}`
}

/** Build the final content blocks from admitted text and images. */
export function buildInboundContent(
  record: InboundRecord,
  admitted: readonly AdmittedPromptContentPart[],
): ContentBlock[] {
  const blocks: ContentBlock[] = [{ type: 'text', text: formatInboundText(record) }]
  for (const part of admitted) {
    if (part.type === 'image') blocks.push({ type: 'image', attachment: part.attachment })
    else if (part.type === 'file') blocks.push({ type: 'file', attachment: part.attachment })
  }
  return blocks
}

/** Text-only content for managed publication when an image could not be admitted. */
export function textOnlyContent(record: InboundRecord, note?: string): ContentBlock[] {
  return [{ type: 'text', text: note === undefined ? formatInboundText(record) : `${formatInboundText(record)}\n[图片未投递] ${note}` }]
}

/** Clamp one platform text to the configured character ceiling. */
export function clampText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value
  return `${value.slice(0, maxChars)}\n[消息过长，已截断 ${String(value.length - maxChars)} 个字符]`
}
