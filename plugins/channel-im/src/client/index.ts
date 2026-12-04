/**
 * Browser half of @elysia/channel-im: the bundle configuration page.
 *
 * @module @elysia/channel-im/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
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
 * Register the bundle config page.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const { rpc } = ctx.get('connection') as ConnectionHandle
  const api = createChannelImApi(rpc)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'channel-im: dictionaries')
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: '@elysia/channel-im',
    locale: NS,
    inject: (): ChannelImPageInjected => ({ api }),
  }, ChannelImPage))
}
