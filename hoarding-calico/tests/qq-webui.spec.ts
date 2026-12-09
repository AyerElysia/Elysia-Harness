import { describe, expect, it } from 'vitest'
import { NapCatWebUi } from '../src/platforms/qq-webui.ts'

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
}

describe('NapCatWebUi', () => {
  it('authenticates and returns the login QR URL', async () => {
    const calls: string[] = []
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/api/auth/login')) return json({ code: 0, data: { Credential: 'cred' } })
      if (url.endsWith('/api/QQLogin/RefreshQRcode')) return json({ code: 0, data: null })
      if (url.endsWith('/api/QQLogin/GetQQLoginQrcode')) return json({ code: 0, data: { qrcode: 'https://qr.example/abc' } })
      throw new Error(`unexpected ${url}`)
    }
    const client = new NapCatWebUi('http://127.0.0.1:6099', 'token', fetchImpl)
    await expect(client.qrcode()).resolves.toEqual({ qrSvg: 'https://qr.example/abc' })
    expect(calls[0]).toContain('/api/auth/login')
    expect(calls[1]).toContain('/api/QQLogin/RefreshQRcode')
    expect(calls[2]).toContain('/api/QQLogin/GetQQLoginQrcode')
  })

  it('adds one dedicated reverse client and preserves existing entries', async () => {
    let config: Record<string, unknown> = {
      network: { websocketClients: [{ name: 'elysium', enable: true, url: 'ws://127.0.0.1:8087' }] },
    }
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/api/auth/login')) return json({ code: 0, data: { Credential: 'cred' } })
      if (url.endsWith('/api/OB11Config/GetConfig')) return json({ code: 0, data: config })
      if (url.endsWith('/api/OB11Config/SetConfig')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { config?: string }
        config = JSON.parse(body.config ?? '{}') as Record<string, unknown>
        return json({ code: 0, data: null })
      }
      throw new Error(`unexpected ${url}`)
    }
    const client = new NapCatWebUi('http://127.0.0.1:6099', 'token', fetchImpl)
    const result = await client.oneClick('ws://127.0.0.1:8098', '')
    expect(result.ok).toBe(true)
    const network = config['network'] as { websocketClients: Array<{ name: string; url: string }> }
    expect(network.websocketClients).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'elysium' }),
      expect.objectContaining({ name: 'elyh-hoarding-calico', url: 'ws://127.0.0.1:8098' }),
    ]))
  })
})
