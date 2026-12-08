import { describe, expect, it } from 'vitest'
import { formatInboundText, replyTargetOf } from '../src/inbound.ts'
import type { InboundRecord } from '../src/types.ts'

const record: InboundRecord = {
  id: 'feishu-work:feishu:chat:oc_1:om_1',
  accountId: 'feishu-work',
  channel: 'feishu',
  conversation: { id: 'feishu:chat:oc_1', type: 'group' },
  message: { id: 'om_1', senderId: 'ou_1', senderName: '张三', createdAt: 1 },
  text: '你好',
  attachments: [],
  receivedAt: 1,
  expiresAt: 2,
}

describe('inbound source formatting', () => {
  it('writes the source line first and a valid reply-object line second', () => {
    const text = formatInboundText(record)
    const lines = text.split('\n')
    expect(lines[0]).toContain('[来源]')
    expect(lines[0]).toContain('飞书')
    expect(lines[0]).toContain('feishu-work')
    expect(lines[1]).toContain('[回复对象]')
    const json = lines[1]?.slice('[回复对象] '.length) ?? ''
    expect(JSON.parse(json)).toEqual({
      channel: 'feishu',
      account: 'feishu-work',
      conversation: 'feishu:chat:oc_1',
      messageId: 'om_1',
    })
    expect(lines[2]).toBe('你好')
  })

  it('produces a reply target from the same source fields', () => {
    expect(replyTargetOf(record)).toEqual({
      channel: 'feishu',
      account: 'feishu-work',
      conversation: 'feishu:chat:oc_1',
      messageId: 'om_1',
    })
  })
})
