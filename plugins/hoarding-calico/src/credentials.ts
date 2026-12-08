/**
 * Credential-record access for Hoarding-Calico accounts.
 *
 * Records use the plugin scope and the account id as the addressing unit; the
 * payload is owner-defined JSON. No secret is ever written to the state file or
 * returned to the Client.
 *
 * @module @elysium/hoarding-calico/credentials
 */

import type { Context } from '@deepseek-ai/cordis'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials/types'
import { CREDENTIAL_SCOPE } from './constants.ts'
import { HoardingCalicoError } from './errors.ts'

/** Owner-defined payload of one account credential record. */
export interface HoardingCalicoSecrets {
  readonly appSecret?: string
  readonly botToken?: string
  readonly accessToken?: string
  readonly webuiToken?: string
}

/** The subset of the credentials service this plugin consumes. */
interface CredentialsPort {
  readRecord(key: CredentialKey): Promise<CredentialRecord | undefined>
  describeRecord(key: CredentialKey): Promise<{ readonly configured: boolean }>
  modifyRecord(
    key: CredentialKey,
    mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined>
  deleteRecord(key: CredentialKey): Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function parseSecrets(payload: unknown): HoardingCalicoSecrets {
  if (!isRecord(payload)) return {}
  const appSecret = text(payload['appSecret'])
  const botToken = text(payload['botToken'])
  const accessToken = text(payload['accessToken'])
  const webuiToken = text(payload['webuiToken'])
  return {
    ...(appSecret === undefined ? {} : { appSecret }),
    ...(botToken === undefined ? {} : { botToken }),
    ...(accessToken === undefined ? {} : { accessToken }),
    ...(webuiToken === undefined ? {} : { webuiToken }),
  }
}

/** One account's secret reader/writer. */
export class HoardingCalicoCredentials {
  /**
   * @param ctx - Host context carrying `credentials`.
   */
  constructor(private readonly ctx: Context) {}

  private port(): CredentialsPort {
    const credentials = this.ctx.get('credentials')
    if (credentials === undefined) {
      throw new HoardingCalicoError('CREDENTIAL_MISSING', 'credentials service is not available')
    }
    return credentials as CredentialsPort
  }

  /** Credential key for one account. */
  key(accountId: string): CredentialKey {
    return credentialKey(CREDENTIAL_SCOPE, accountId)
  }

  /** Read one account's secrets; absent or malformed payloads read as empty. */
  async read(accountId: string): Promise<HoardingCalicoSecrets> {
    const record = await this.port().readRecord(this.key(accountId))
    if (record === undefined || record.kind !== 'grant') return {}
    return parseSecrets(record.payload)
  }

  /** Whether a record exists and is configured. */
  async has(accountId: string): Promise<boolean> {
    try {
      const info = await this.port().describeRecord(this.key(accountId))
      return info.configured
    } catch {
      return false
    }
  }

  /** Replace one account's payload. Empty values are omitted. */
  async save(accountId: string, secrets: HoardingCalicoSecrets): Promise<void> {
    const clean = (value: string | undefined): string | undefined => value === undefined || value.trim() === '' ? undefined : value
    const appSecret = clean(secrets.appSecret)
    const botToken = clean(secrets.botToken)
    const accessToken = clean(secrets.accessToken)
    const webuiToken = clean(secrets.webuiToken)
    const payload: HoardingCalicoSecrets = {
      ...(appSecret === undefined ? {} : { appSecret }),
      ...(botToken === undefined ? {} : { botToken }),
      ...(accessToken === undefined ? {} : { accessToken }),
      ...(webuiToken === undefined ? {} : { webuiToken }),
    }
    if (Object.keys(payload).length === 0) {
      await this.clear(accountId)
      return
    }
    await this.port().modifyRecord(this.key(accountId), async () => ({ kind: 'grant', payload }))
  }

  /** Remove one account's record. */
  async clear(accountId: string): Promise<void> {
    await this.port().deleteRecord(this.key(accountId))
  }
}
