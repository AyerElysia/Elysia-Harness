/**
 * Right-side detail drawer for one board entry. The drawer owns only
 * presentation: it receives the already-fetched detail so the board container
 * stays responsible for reads and focus restoration. `Modal` supplies the
 * overlay, Escape handling, and the previous-focus restore; a repeated-class
 * rule repositions its card to the right edge.
 *
 * @module @elysium/daybreak-sentinel/client/GroupBoardDetail
 */

import type { ReactNode } from 'react'
import { Button, IconCloseOutlineRegular, Modal, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives'
import type { GroupBoardEntry, GroupBoardEntryDetail, GroupBoardPeer } from '../group-board-types.ts'
import { BOARD_ENTRY_KIND_KEYS, BOARD_STATUS_KEYS } from './locales.ts'
import type { DaybreakSentinelTranslate } from './DaybreakSentinelView.tsx'
import css from './GroupBoard.module.css'

function formatClock(at: number): string {
  return new Date(at).toISOString().slice(11, 19)
}

/** Props of the entry drawer. */
export interface GroupBoardDetailProps {
  /** Whether the drawer is mounted. */
  readonly open: boolean
  /** The entry that opened the drawer, shown while detail loads. */
  readonly entry?: GroupBoardEntry | undefined
  /** The fetched detail, once available. */
  readonly detail?: GroupBoardEntryDetail | undefined
  /** Whether the detail request is still pending. */
  readonly loading: boolean
  /** Localized read failure, when the request failed. */
  readonly error?: string | undefined
  /** Close command shared by the mask, Escape, and the close control. */
  readonly onClose: () => void
  /** Board copy. */
  readonly t: DaybreakSentinelTranslate
}

function peerText(peer: GroupBoardPeer): string {
  return peer.title !== undefined && peer.title !== '' ? peer.title : peer.sessionId
}

function statusTone(status: 'ok' | 'pending' | 'failed'): TagTone {
  return status === 'ok' ? 'success' : status === 'failed' ? 'danger' : 'warning'
}

/**
 * Render the entry detail drawer.
 * @param props - drawer state and copy.
 * @returns the portalled drawer, or null while closed.
 */
export function GroupBoardDetail({ open, entry, detail, loading, error, onClose, t }: GroupBoardDetailProps): ReactNode {
  const shown = detail?.entry ?? entry
  const kindKey = shown === undefined ? undefined : BOARD_ENTRY_KIND_KEYS[shown.kind]
  const statusKey = shown?.status === undefined ? undefined : BOARD_STATUS_KEYS[shown.status]
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('boardDetailTitle')}
      headless
      className={css.detailDialog ?? ''}
    >
      <div className={css.detailInner} data-daybreak-sentinel-entry-detail>
        <header className={css.detailHeader}>
          <div className={css.detailHeadingRow}>
            <h2 className={css.detailHeading}>{t('boardDetailTitle')}</h2>
            {shown === undefined ? null : (
              <Tag tone="info">{kindKey === undefined ? shown.kind : t(kindKey)}</Tag>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('boardClose')}
            title={t('boardClose')}
            icon={<IconCloseOutlineRegular size={14} />}
            onClick={onClose}
          />
        </header>
        <div className={css.detailBody}>
          {loading ? <p className={css.hint}>{t('boardDetailLoading')}</p> : null}
          {error === undefined ? null : <p className={css.failure} role="alert">{error}</p>}
          {loading || error !== undefined || shown === undefined ? null : (
            <>
              <dl className={css.detailFacts}>
                <div className={css.detailFact}>
                  <dt className={css.detailLabel}>{t('boardDetailType')}</dt>
                  <dd className={css.detailValue}>{kindKey === undefined ? shown.kind : t(kindKey)}</dd>
                </div>
                <div className={css.detailFact}>
                  <dt className={css.detailLabel}>{t('boardDetailTime')}</dt>
                  <dd className={css.detailValue}>{formatClock(shown.at)}</dd>
                </div>
                <div className={css.detailFact}>
                  <dt className={css.detailLabel}>{t('boardDetailSession')}</dt>
                  <dd className={css.detailValue}>{shown.sessionId}</dd>
                </div>
                {shown.status === undefined ? null : (
                  <div className={css.detailFact}>
                    <dt className={css.detailLabel}>{t('boardDetailStatus')}</dt>
                    <dd className={css.detailValue}>
                      <Tag tone={statusTone(shown.status)}>
                        {statusKey === undefined ? shown.status : t(statusKey)}
                      </Tag>
                    </dd>
                  </div>
                )}
                {shown.source === undefined ? null : (
                  <div className={css.detailFact}>
                    <dt className={css.detailLabel}>{t('boardDetailSource')}</dt>
                    <dd className={css.detailValue}>{peerText(shown.source)}</dd>
                  </div>
                )}
                {shown.targets === undefined || shown.targets.length === 0 ? null : (
                  <div className={css.detailFact}>
                    <dt className={css.detailLabel}>{t('boardDetailTargets')}</dt>
                    <dd className={css.detailValue}>{shown.targets.map(peerText).join('、')}</dd>
                  </div>
                )}
              </dl>
              {detail?.text !== undefined && detail.text !== '' ? (
                <section className={css.detailSection}>
                  <h3 className={css.detailSectionTitle}>{t('boardDetailText')}</h3>
                  <p className={css.detailText}>{detail.text}</p>
                </section>
              ) : null}
              {detail?.raw === undefined ? null : (
                <section className={css.detailSection}>
                  <h3 className={css.detailSectionTitle}>{t('boardDetailRaw')}</h3>
                  <pre className={css.detailRaw}>{JSON.stringify(detail.raw, null, 2)}</pre>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
