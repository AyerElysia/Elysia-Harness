/**
 * Browser half of @elysium/hoarding-calico: the bundle configuration page.
 *
 * @module @elysium/hoarding-calico/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { createHoardingCalicoApi } from './api.ts'
import { HoardingCalicoPage, type HoardingCalicoPageInjected } from './HoardingCalicoPage.tsx'
import { NS, en, zh, type HoardingCalicoLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Hoarding-Calico settings copy. */
    hoardingCalico: HoardingCalicoLocaleKey
  }
}

/** Services the Web shell provides. */
export const inject = ['slots', 'locale', 'connection']

/**
 * Register the Hoarding-Calico Settings section.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const { rpc } = ctx.get('connection') as ConnectionHandle
  const api = createHoardingCalicoApi(rpc)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'hoarding-calico: dictionaries')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'hoarding-calico',
    order: 30,
    label: () => ctx.locale.bind(NS)('nav'),
    locale: NS,
    inject: (): HoardingCalicoPageInjected => ({ api }),
  }, HoardingCalicoPage))
}
