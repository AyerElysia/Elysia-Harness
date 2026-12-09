/**
 * Hoarding-Calico settings page.
 *
 * Registered as the Settings → 消息入站 section; the page talks to the Host only
 * through the Hoarding-Calico Remote namespace.
 *
 * @module @elysium/hoarding-calico/client/HoardingCalicoPage
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { HoardingCalicoApi } from './api.ts'
import type {
  AccountDraft, AccountStatus, HoardingCalicoSnapshot, NapCatDiscovery, SessionOption,
  StandaloneSubscription, SubscriptionDraft,
} from '../types.ts'
import css from './HoardingCalicoPage.module.css'

/** The settings page's injected API. */
export interface HoardingCalicoPageInjected {
  readonly api: HoardingCalicoApi
}

/** Page props assembled by the plugin detail page. */
export type HoardingCalicoPageProps = PropsRuntime<'settings.section'>
  & PropsLocale<'hoardingCalico'>
  & InjectFace<HoardingCalicoPageInjected>

type Tab = 'overview' | 'feishu' | 'kook' | 'qq' | 'subscriptions' | 'tutorials'

const TABS: readonly Tab[] = ['subscriptions', 'overview', 'feishu', 'kook', 'qq', 'tutorials']

const TUTORIALS = [
  { heading: 'tutorialFeishu', body: 'tutorialFeishuBody', link: 'tutorialFeishuLink' },
  { heading: 'tutorialKook', body: 'tutorialKookBody', link: 'tutorialKookLink' },
  { heading: 'tutorialQq', body: 'tutorialQqBody', link: 'tutorialQqLink' },
  { heading: 'tutorialStandalone', body: 'tutorialStandaloneBody' },
  { heading: 'tutorialManaged', body: 'tutorialManagedBody' },
] as const

function statusLabel(t: HoardingCalicoPageProps['t'], phase: AccountStatus['phase']): string {
  switch (phase) {
    case 'connected': return t('statusConnected')
    case 'connecting': return t('statusConnecting')
    case 'disabled': return t('statusDisabled')
    case 'error': return t('statusError')
    case 'needs-credentials': return t('statusNeedsCredentials')
    case 'needs-login': return t('statusNeedsLogin')
    case 'paused': return t('statusPaused')
  }
}

function statusClass(phase: AccountStatus['phase']): string {
  if (phase === 'connected') return css.statusOk ?? ''
  if (phase === 'connecting') return css.statusBusy ?? ''
  if (phase === 'error' || phase === 'needs-credentials' || phase === 'needs-login') return css.statusError ?? ''
  return css.statusMuted ?? ''
}

function channelLabel(t: HoardingCalicoPageProps['t'], channel: 'feishu' | 'kook' | 'qq'): string {
  return channel === 'feishu' ? t('tabFeishu') : channel === 'kook' ? t('tabKook') : t('tabQq')
}

function emptyDraft(channel: 'feishu' | 'kook' | 'qq'): AccountDraft {
  if (channel === 'feishu') {
    return { channel, name: '', enabled: true, config: { appId: '', apiBaseUrl: 'https://open.feishu.cn' } }
  }
  if (channel === 'kook') {
    return { channel, name: '', enabled: true, config: { apiBaseUrl: 'https://www.kookapp.cn/api/v3', useKMarkdown: true, replyWithQuote: true } }
  }
  return { channel, name: '', enabled: true, config: { mode: 'reverse', host: '127.0.0.1', port: 8098 } }
}

function accountDraft(account: HoardingCalicoSnapshot['accounts'][number]): AccountDraft {
  return {
    id: account.id,
    channel: account.channel,
    name: account.name,
    enabled: account.enabled,
    config: { ...account.config },
  }
}

function patchConfig(draft: AccountDraft, patch: Record<string, unknown>): AccountDraft {
  return { ...draft, config: { ...draft.config, ...patch } as AccountDraft['config'] }
}

interface AccountEditorProps {
  readonly editing: AccountDraft
  readonly t: HoardingCalicoPageProps['t']
  readonly busy: boolean
  readonly onChange: (next: AccountDraft | undefined) => void
  readonly onSave: () => void
}

/** Account credentials editor rendered as a modal above the Settings page. */
function AccountEditor({ editing, t, busy, onChange, onSave }: AccountEditorProps): ReactNode {
  return (
    <div
      className={css.modalOverlay}
      role="presentation"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onChange(undefined)
      }}
    >
      <div className={css.modal} role="dialog" aria-modal="true" aria-labelledby="hoarding-calico-account-title">
        <div className={css.modalHeader}>
          <h3 id="hoarding-calico-account-title" className={css.sectionTitle}>
            {editing.id === undefined ? t('configureAccount') : t('editAccount')}
          </h3>
          <button type="button" className={css.modalClose} aria-label={t('cancel')} onClick={() => onChange(undefined)}>×</button>
        </div>
        <div className={css.modalBody}>
          <label className={css.field}><span>{t('accountName')}</span><input value={editing.name} onChange={event => onChange({ ...editing, name: event.target.value })} /></label>
          {editing.channel === 'feishu' && (
            <>
              <label className={css.field}><span>{t('appId')}</span><input value={(editing.config as { appId: string }).appId} onChange={event => onChange(patchConfig(editing, { appId: event.target.value }))} /></label>
              <label className={css.field}><span>{t('appSecret')}</span><input type="password" placeholder={t('secretConfigured')} value={editing.secret ?? ''} onChange={event => onChange({ ...editing, secret: event.target.value })} /></label>
              <label className={css.field}><span>{t('apiBaseUrl')}</span><input value={(editing.config as { apiBaseUrl: string }).apiBaseUrl} onChange={event => onChange(patchConfig(editing, { apiBaseUrl: event.target.value }))} /></label>
            </>
          )}
          {editing.channel === 'kook' && (
            <>
              <label className={css.field}><span>{t('botToken')}</span><input type="password" placeholder={t('secretConfigured')} value={editing.secret ?? ''} onChange={event => onChange({ ...editing, secret: event.target.value })} /></label>
              <label className={css.field}><span>{t('apiBaseUrl')}</span><input value={(editing.config as { apiBaseUrl: string }).apiBaseUrl} onChange={event => onChange(patchConfig(editing, { apiBaseUrl: event.target.value }))} /></label>
              <label className={css.check}><input type="checkbox" checked={(editing.config as { useKMarkdown: boolean }).useKMarkdown} onChange={event => onChange(patchConfig(editing, { useKMarkdown: event.target.checked }))} />{t('useKMarkdown')}</label>
            </>
          )}
          {editing.channel === 'qq' && (
            <>
              <label className={css.field}><span>{t('qqMode')}</span><select value={(editing.config as { mode: string }).mode} onChange={event => onChange(patchConfig(editing, { mode: event.target.value }))}><option value="reverse">{t('qqReverse')}</option><option value="direct">{t('qqDirect')}</option></select></label>
              <label className={css.field}><span>{t('host')}</span><input value={(editing.config as { host: string }).host} onChange={event => onChange(patchConfig(editing, { host: event.target.value }))} /></label>
              <label className={css.field}><span>{t('port')}</span><input type="number" value={(editing.config as { port: number }).port} onChange={event => onChange(patchConfig(editing, { port: Number(event.target.value) }))} /></label>
              <label className={css.field}><span>{t('webuiUrl')}</span><input value={(editing.config as { webuiUrl?: string }).webuiUrl ?? ''} onChange={event => onChange(patchConfig(editing, { webuiUrl: event.target.value }))} /></label>
              <label className={css.field}><span>{t('accessToken')}</span><input type="password" placeholder={t('secretConfigured')} value={editing.secret ?? ''} onChange={event => onChange({ ...editing, secret: event.target.value })} /></label>
              <label className={css.field}><span>{t('webuiToken')}</span><input type="password" placeholder={t('secretConfigured')} value={editing.webuiSecret ?? ''} onChange={event => onChange({ ...editing, webuiSecret: event.target.value })} /></label>
            </>
          )}
          <label className={css.check}><input type="checkbox" checked={editing.enabled} onChange={event => onChange({ ...editing, enabled: event.target.checked })} />{t('enabled')}</label>
        </div>
        <div className={css.modalActions}>
          <button type="button" className={css.buttonPrimary} onClick={onSave} disabled={busy}>{t('save')}</button>
          <button type="button" className={css.button} onClick={() => onChange(undefined)} disabled={busy}>{t('cancel')}</button>
        </div>
      </div>
    </div>
  )
}

/** Render the Hoarding-Calico settings page. */
export function HoardingCalicoPage({ api, t }: HoardingCalicoPageProps): ReactNode {
  const [tab, setTab] = useState<Tab>('subscriptions')
  const [snapshot, setSnapshot] = useState<HoardingCalicoSnapshot | undefined>(undefined)
  const [sessions, setSessions] = useState<readonly SessionOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<AccountDraft | undefined>(undefined)
  const [deleting, setDeleting] = useState<string | undefined>(undefined)
  const [discovery, setDiscovery] = useState<NapCatDiscovery | undefined>(undefined)
  const [qr, setQr] = useState<{ accountId: string; svg: string; status: string } | undefined>(undefined)
  const [oneClick, setOneClick] = useState<string | undefined>(undefined)
  const [subscription, setSubscription] = useState<SubscriptionDraft | undefined>(undefined)

  const refresh = async (): Promise<void> => {
    setLoading(true)
    setError(undefined)
    try {
      const [next, nextSessions] = await Promise.all([
        api.state(new AbortController().signal),
        api.listSessions(new AbortController().signal).catch(() => []),
      ])
      setSnapshot(next)
      setSessions(nextSessions)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [api])

  const run = async (action: () => Promise<HoardingCalicoSnapshot>): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      setSnapshot(await action())
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const waitForAccountSettled = async (accountId: string): Promise<void> => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise<void>(resolve => setTimeout(resolve, 500))
      try {
        const next = await api.state(new AbortController().signal)
        setSnapshot(next)
        const status = next.accounts.find(account => account.id === accountId)?.status
        if (status !== undefined && status.phase !== 'connecting') return
      } catch {
        return
      }
    }
  }

  const saveAccount = async (): Promise<void> => {
    if (editing === undefined) return
    const draft = editing
    setBusy(true)
    setError(undefined)
    try {
      const before = new Set((snapshot?.accounts ?? []).map(account => account.id))
      const next = await api.upsertAccount(draft, new AbortController().signal)
      setSnapshot(next)
      setEditing(undefined)
      const account = draft.id !== undefined
        ? next.accounts.find(value => value.id === draft.id)
        : next.accounts.find(value => value.channel === draft.channel && !before.has(value.id))
      if (account !== undefined) void waitForAccountSettled(account.id)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const testAccount = async (id: string): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await api.testAccount(id, new AbortController().signal)
      setSnapshot(await api.state(new AbortController().signal))
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const removeAccount = async (id: string): Promise<void> => {
    await run(() => api.deleteAccount(id, new AbortController().signal))
    setDeleting(undefined)
  }

  const changeMode = async (): Promise<void> => {
    if (snapshot === undefined) return
    await run(() => api.setMode(snapshot.mode === 'managed' ? 'standalone' : 'managed', new AbortController().signal))
  }

  const discover = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      setDiscovery(await api.discoverNapCat(new AbortController().signal))
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const adopt = async (instanceId: string): Promise<void> => {
    await run(() => api.adoptNapCat(instanceId, new AbortController().signal))
    setDiscovery(undefined)
  }

  const startLogin = async (accountId: string): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const start = await api.qqLoginStart(accountId, new AbortController().signal)
      setQr({ accountId, svg: start.qrSvg, status: t('qrWaiting') })
      let waited = await api.qqLoginWait(accountId, new AbortController().signal)
      if (waited.status === 'confirmed') {
        setQr({ accountId, svg: start.qrSvg, status: t('qrConfirmed') })
        setSnapshot(await api.state(new AbortController().signal))
      } else if (waited.status === 'expired') {
        setQr({ accountId, svg: start.qrSvg, status: t('qrExpired') })
      } else {
        setQr({ accountId, svg: start.qrSvg, status: waited.status === 'scanned' ? t('qrScanned') : t('qrWaiting') })
      }
      if (waited.status === 'waiting' || waited.status === 'scanned') {
        // One more long poll is enough for the page; a manual refresh is provided.
        waited = await api.qqLoginWait(accountId, new AbortController().signal)
        if (waited.status === 'confirmed') {
          setQr({ accountId, svg: start.qrSvg, status: t('qrConfirmed') })
          setSnapshot(await api.state(new AbortController().signal))
        }
      }
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const doOneClick = async (accountId: string): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const result = await api.qqOneClick(accountId, new AbortController().signal)
      setOneClick(result.ok ? result.detail : result.detail)
      setSnapshot(await api.state(new AbortController().signal))
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const saveSubscription = async (): Promise<void> => {
    if (subscription === undefined) return
    await run(() => api.upsertSubscription(subscription, new AbortController().signal))
    setSubscription(undefined)
  }

  const accounts = snapshot?.accounts ?? []
  const channelAccounts = (channel: 'feishu' | 'kook' | 'qq') => accounts.filter(account => account.channel === channel)
  const visibleTabs = snapshot?.managerAvailable === true && snapshot.mode === 'managed'
    ? TABS.filter(id => id !== 'subscriptions')
    : TABS
  const defaultTab: Tab = snapshot?.managerAvailable === true && snapshot.mode === 'managed' ? 'overview' : 'subscriptions'
  const activeTab = visibleTabs.includes(tab)
    ? tab
    : visibleTabs.includes(defaultTab) ? defaultTab : visibleTabs[0] ?? 'overview'
  const activeChannel = activeTab === 'feishu' || activeTab === 'kook' || activeTab === 'qq' ? activeTab : undefined
  const editorOpen = editing !== undefined

  useEffect(() => {
    if (!editorOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setEditing(undefined)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editorOpen])

  return (
    <div className={css.shell}>
      <header className={css.header}>
        <div>
          <h1 className={css.title}>{t('title')}</h1>
          <p className={css.subtitle}>{t('subtitle')}</p>
        </div>
        <button type="button" className={css.button} onClick={() => { void refresh() }} disabled={loading || busy}>{t('refresh')}</button>
      </header>

      {error !== undefined && <div className={css.error}>{error}</div>}
      {loading && <div className={css.muted}>{t('loading')}</div>}

      {snapshot !== undefined && (
        <>
          {snapshot.managerAvailable && (
            <section className={css.modeCard}>
              <div className={css.modeText}>
                <strong>{t('modeTitle')}</strong>
                <span className={css.muted}>{snapshot.mode === 'managed' ? t('modeManaged') : t('modeStandalone')}</span>
                <span className={css.muted}>{t('modeManagerReady')}</span>
                <span className={css.muted}>
                  {snapshot.mode === 'managed'
                    ? `${t('modeManagedRegistered')} (${String(snapshot.managedKindCount)}/3)`
                    : t('modeManagedHint')}
                </span>
                {snapshot.gateDelivery !== undefined && (
                  <span className={css.muted}>{t('modeGateDelivery')}: {snapshot.gateDelivery === 'queue' ? t('modeGateQueue') : t('modeGateDirect')}</span>
                )}
                <span className={css.muted}>{t('backlog')}: {String(snapshot.backlog.pending)} {t('pending')} / {String(snapshot.backlog.deliveries)} {t('deliveries')}</span>
              </div>
              <div className={css.modeActions}>
                <span className={css.muted}>{snapshot.mode === 'managed' ? t('modeManaged') : t('modeSwitchToManaged')}</span>
                <button type="button" role="switch" aria-label={snapshot.mode === 'managed' ? t('modeSwitchToStandalone') : t('modeSwitchToManaged')} aria-checked={snapshot.mode === 'managed'} className={snapshot.mode === 'managed' ? css.switchOn : css.switchOff} onClick={() => { void changeMode() }} disabled={busy}>
                  <span className={css.switchKnob} />
                </button>
              </div>
            </section>
          )}

          <nav className={css.tabs} role="tablist">
            {visibleTabs.map(id => (
              <button key={id} type="button" role="tab" aria-selected={activeTab === id} className={activeTab === id ? `${css.tab} ${css.tabActive}` : css.tab} onClick={() => setTab(id)}>
                {id === 'overview' ? t('tabOverview') : id === 'feishu' ? t('tabFeishu') : id === 'kook' ? t('tabKook') : id === 'qq' ? t('tabQq') : id === 'subscriptions' ? t('tabSubscriptions') : t('tabTutorials')}
              </button>
            ))}
          </nav>

          {activeTab === 'overview' && (
            <section className={css.panel}>
              <h2 className={css.sectionTitle}>{t('recentConversations')}</h2>
              {snapshot.recentConversations.length === 0 ? <p className={css.muted}>{t('noRecent')}</p> : (
                <ul className={css.list}>
                  {snapshot.recentConversations.map(entry => (
                    <li key={`${entry.accountId}:${entry.conversation}`} className={css.row}>
                      <span>{channelLabel(t, entry.channel)} · {entry.accountId}</span>
                      <code className={css.code}>{entry.conversation}</code>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {activeChannel !== undefined && (
            <section className={css.panel}>
              <div className={css.sectionHeader}>
                <h2 className={css.sectionTitle}>{channelLabel(t, activeChannel)}</h2>
                <button type="button" className={css.buttonPrimary} onClick={() => setEditing(emptyDraft(activeChannel))} disabled={busy}>{t('addAccount')}</button>
              </div>

              {activeChannel === 'qq' && (
                <div className={css.discovery}>
                  <div className={css.sectionHeader}>
                    <strong>{t('discoverNapCat')}</strong>
                    <button type="button" className={css.button} onClick={() => { void discover() }} disabled={busy}>{discovery === undefined ? t('discoverNapCat') : t('discoverNapCat')}</button>
                  </div>
                  <p className={css.muted}>{t('webuiOptional')}</p>
                  {discovery !== undefined && discovery.instances.length === 0 && <p className={css.muted}>{t('noNapCat')}</p>}
                  {discovery?.instances.map(instance => (
                    <div key={instance.id} className={css.rowCard}>
                      <div>
                        <strong>{t('napCatFound')} {instance.qq ?? instance.id}</strong>
                        <div className={css.muted}>{instance.webuiUrl} · {instance.configDir}</div>
                        <div className={css.muted}>{instance.oneBotClients.map(client => client.name).join(', ') || '—'}</div>
                      </div>
                      <button type="button" className={css.button} onClick={() => { void adopt(instance.id) }} disabled={busy}>{t('useThisNapCat')}</button>
                    </div>
                  ))}
                </div>
              )}

              {channelAccounts(activeChannel).length === 0 && <p className={css.muted}>{t('noAccounts')}</p>}
              <div className={css.cards}>
                {channelAccounts(activeChannel).map(account => (
                  <article key={account.id} className={css.card}>
                    <div className={css.cardHeader}>
                      <div>
                        <strong>{account.name}</strong>
                        <div className={css.muted}>{account.id}</div>
                      </div>
                      <span className={`${css.badge} ${statusClass(account.status.phase)}`}>{statusLabel(t, account.status.phase)}</span>
                    </div>
                    <div className={css.muted}>
                      {account.channel === 'feishu' && account.config && 'appId' in account.config ? account.config.appId : null}
                      {account.channel === 'kook' && account.config && 'apiBaseUrl' in account.config ? account.config.apiBaseUrl : null}
                      {account.channel === 'qq' && account.config && 'mode' in account.config ? `${account.config.mode} · ${account.config.host}:${String(account.config.port)}` : null}
                    </div>
                    {account.status.detail !== undefined && <div className={css.errorText}>{account.status.detail}</div>}
                    <div className={css.actions}>
                      <button type="button" className={css.button} onClick={() => { void testAccount(account.id) }} disabled={busy}>{t('test')}</button>
                      <button type="button" className={css.button} onClick={() => setEditing(accountDraft(account))} disabled={busy}>{t('editAccount')}</button>
                      {deleting === account.id ? (
                        <>
                          <button type="button" className={css.danger} onClick={() => { void removeAccount(account.id) }} disabled={busy}>{t('confirmDelete')}</button>
                          <button type="button" className={css.button} onClick={() => setDeleting(undefined)}>{t('cancel')}</button>
                        </>
                      ) : (
                        <button type="button" className={css.danger} onClick={() => setDeleting(account.id)} disabled={busy}>{t('delete')}</button>
                      )}
                    </div>
                    {account.channel === 'qq' && (
                      <div className={css.qqActions}>
                        <button type="button" className={css.button} onClick={() => { void startLogin(account.id) }} disabled={busy}>{t('qqLogin')}</button>
                        <button type="button" className={css.button} onClick={() => { void doOneClick(account.id) }} disabled={busy}>{t('oneClick')}</button>
                      </div>
                    )}
                  </article>
                ))}
              </div>


              {qr !== undefined && channelAccounts('qq').some(account => account.id === qr.accountId) && (
                <div className={css.qrCard}>
                  <strong>{t('qqLogin')}</strong>
                  <div className={css.qrImage} dangerouslySetInnerHTML={{ __html: qr.svg }} />
                  <p className={css.muted}>{qr.status}</p>
                  <button type="button" className={css.button} onClick={() => { void startLogin(qr.accountId) }} disabled={busy}>{t('refreshQr')}</button>
                </div>
              )}
              {oneClick !== undefined && <p className={css.muted}>{oneClick}</p>}
            </section>
          )}

          {activeTab === 'subscriptions' && (
            <section className={css.panel}>
              <div className={css.sectionHeader}>
                <div>
                  <h2 className={css.sectionTitle}>{t('subscriptionsTitle')}</h2>
                  <p className={css.muted}>{t('subscriptionsHint')}</p>
                </div>
                <button type="button" className={css.buttonPrimary} onClick={() => setSubscription({ channel: 'qq', accountId: '*', scope: 'all', conversationIds: [], sessionId: sessions[0]?.id ?? '', enabled: true })} disabled={busy}>{t('addSubscription')}</button>
              </div>
              {snapshot.subscriptions.length === 0 && <p className={css.muted}>{t('noSubscriptions')}</p>}
              <div className={css.cards}>
                {snapshot.subscriptions.map((entry: StandaloneSubscription) => (
                  <article key={entry.id} className={css.card}>
                    <div className={css.cardHeader}>
                      <div><strong>{entry.name ?? entry.id}</strong><div className={css.muted}>{channelLabel(t, entry.channel)} · {entry.accountId} · {entry.scope}</div></div>
                      <span className={css.badge}>{entry.enabled ? t('enabled') : t('disabled')}</span>
                    </div>
                    <div className={css.muted}>{t('targetSession')}: {entry.sessionId}</div>
                    <div className={css.actions}>
                      <button type="button" className={css.danger} onClick={() => { void run(() => api.deleteSubscription(entry.id, new AbortController().signal)) }} disabled={busy}>{t('delete')}</button>
                    </div>
                  </article>
                ))}
              </div>
              {subscription !== undefined && (
                <div className={css.formCard}>
                  <h3 className={css.sectionTitle}>{t('addSubscription')}</h3>
                  <label className={css.field}><span>{t('subscriptionName')}</span><input value={subscription.name ?? ''} onChange={event => setSubscription({ ...subscription, name: event.target.value })} /></label>
                  <label className={css.field}><span>{t('channel')}</span><select value={subscription.channel} onChange={event => setSubscription({ ...subscription, channel: event.target.value as SubscriptionDraft['channel'] })}><option value="feishu">{t('tabFeishu')}</option><option value="kook">{t('tabKook')}</option><option value="qq">{t('tabQq')}</option></select></label>
                  <label className={css.field}><span>{t('account')}</span><select value={subscription.accountId} onChange={event => setSubscription({ ...subscription, accountId: event.target.value })}><option value="*">{t('allAccounts')}</option>{accounts.filter(account => account.channel === subscription.channel).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
                  <label className={css.field}><span>{t('scope')}</span><select value={subscription.scope} onChange={event => setSubscription({ ...subscription, scope: event.target.value as SubscriptionDraft['scope'] })}><option value="all">{t('scopeAll')}</option><option value="private">{t('scopePrivate')}</option><option value="group">{t('scopeGroup')}</option><option value="specific">{t('scopeSpecific')}</option></select></label>
                  {subscription.scope === 'specific' && <label className={css.field}><span>{t('conversationIds')}</span><input value={subscription.conversationIds.join(', ')} onChange={event => setSubscription({ ...subscription, conversationIds: event.target.value.split(',').map(value => value.trim()).filter(value => value !== '') })} /></label>}
                  <label className={css.field}><span>{t('targetSession')}</span><select value={subscription.sessionId} onChange={event => setSubscription({ ...subscription, sessionId: event.target.value })}>{sessions.map(session => <option key={session.id} value={session.id}>{session.title ?? session.id}</option>)}</select></label>
                  {sessions.length === 0 && <p className={css.muted}>{t('noSessions')}</p>}
                  <div className={css.actions}>
                    <button type="button" className={css.buttonPrimary} onClick={() => { void saveSubscription() }} disabled={busy || subscription.sessionId === ''}>{t('save')}</button>
                    <button type="button" className={css.button} onClick={() => setSubscription(undefined)} disabled={busy}>{t('cancel')}</button>
                  </div>
                </div>
              )}
            </section>
          )}

          {activeTab === 'tutorials' && (
            <section className={css.panel}>
              <h2 className={css.sectionTitle}>{t('tutorialsTitle')}</h2>
              {TUTORIALS.map(item => (
                <div key={item.heading} className={css.tutorial}>
                  <h3>{t(item.heading)}</h3>
                  <p className={css.muted}>{t(item.body)}</p>
                  {'link' in item && (
                    <a className={css.link} href={t(item.link)} target="_blank" rel="noreferrer">{t('tutorialOpenLink')}</a>
                  )}
                </div>
              ))}
            </section>
          )}
        </>
      )}

      {editing !== undefined && (
        <AccountEditor
          editing={editing}
          t={t}
          busy={busy}
          onChange={next => setEditing(next)}
          onSave={() => { void saveAccount() }}
        />
      )}
    </div>
  )
}
