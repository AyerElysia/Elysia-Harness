/**
 * Localized copy for the Host's refusal codes. A code these views do not know
 * falls back to the Host message, so a newer Host still explains itself.
 *
 * @module @elysium/daybreak-sentinel/client/errors
 */

import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import { DaybreakSentinelRemoteError } from './api.ts'
import type { DaybreakSentinelLocaleKey } from './locales.ts'

/** Locale key for every refusal the views can explain themselves. */
export const ERROR_KEYS: Readonly<Record<string, DaybreakSentinelLocaleKey>> = {
  'daybreakSentinel/CONTEXT_UNKNOWN': 'errorContextUnknown',
  'daybreakSentinel/SESSION_NOT_FOUND': 'errorScopeNotFound',
  'daybreakSentinel/STATE_INVALID': 'errorState',
  'daybreakSentinel/STATE_WRITE_FAILED': 'errorState',
  'daybreakSentinel/TIMER_INVALID': 'errorTimer',
  'daybreakSentinel/TIMER_UNKNOWN': 'errorTimer',
  'daybreakSentinel/PRESET_UNKNOWN': 'errorTimer',
  'daybreakSentinel/ABSENCE_INVALID': 'errorTimer',
  'daybreakSentinel/ABSENCE_UNKNOWN': 'errorTimer',
  'daybreakSentinel/RULE_INVALID': 'errorRule',
  'daybreakSentinel/RULE_UNKNOWN': 'errorRule',
  'daybreakSentinel/RULE_FAILED': 'errorRule',
  'daybreakSentinel/WEBHOOK_INVALID': 'errorRule',
  'daybreakSentinel/PARAM_INVALID': 'errorParams',
  'daybreakSentinel/PARAM_UNKNOWN': 'errorParams',
  'daybreakSentinel/GROUP_INVALID': 'groupInvalid',
  'daybreakSentinel/GROUP_UNKNOWN': 'groupUnknown',
  'daybreakSentinel/GROUP_FORBIDDEN': 'groupForbidden',
  'daybreakSentinel/SESSION_OUT_OF_GROUP': 'groupOutOfScope',
  'daybreakSentinel/TARGET_OUT_OF_GROUP': 'groupOutOfScope',
}

/**
 * Render one refused call for the views.
 * @param error - the caught failure.
 * @param t - the views' localized copy.
 * @returns localized copy for a known refusal code, otherwise the Host message.
 */
export function describeFailure(
  error: unknown,
  t: Translate<DaybreakSentinelLocaleKey>,
): string {
  if (error instanceof DaybreakSentinelRemoteError) {
    const key = ERROR_KEYS[error.code]
    if (key !== undefined) return t(key)
  }
  return error instanceof Error ? error.message : t('error')
}