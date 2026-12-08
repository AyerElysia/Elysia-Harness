/**
 * Browser half of @elysium/channel-im: the bundle configuration page.
 *
 * @module @elysium/channel-im/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { createChannelImApi } from './api.ts'
import { ChannelImPage, type ChannelImPageInjected } from './ChannelImPage.tsx'
import { NS, en, zh, type ChannelImLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Channel-IM settings copy. */
    channelIm: ChannelImLocaleKey
  }
}

/** Services the Web shell provides. */
export const inject = ['slots', 'locale', 'connection']

/**
 * Register the Channel-IM Settings section.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const { rpc } = ctx.get('connection') as ConnectionHandle
  const api = createChannelImApi(rpc)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'channel-im: dictionaries')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'channel-im',
    order: 30,
    label: () => ctx.locale.bind(NS)('nav'),
    locale: NS,
    inject: (): ChannelImPageInjected => ({ api }),
  }, ChannelImPage))
}
