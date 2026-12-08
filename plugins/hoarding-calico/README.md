# @elysium/hoarding-calico

**Display identity:** Elysium/Hoarding-Calico · 掠集之兽

Hoarding-Calico brings Feishu, KOOK, and QQ(NapCat) inbound messages into ElyH.
It owns one `channel_reply` tool, publishes managed Daybreak Sentinel events,
keeps standalone subscriptions, and serves the Settings → 消息入站 page.

## What it owns

| Surface | Responsibility |
|---|---|
| Platform adapters | Feishu long connection, KOOK Gateway, NapCat OneBot WebSocket |
| Inbound pipeline | normalize text/images, source header, reply-target JSON, dedupe, durable pending |
| Managed mode | register three Daybreak Sentinel kinds and publish; no local delivery |
| Standalone mode | subscriptions, batching, `sessionController.prompt`, retries |
| `channel_reply` | one unified reply tool with `target` object, validation against recent inbound, DSH approval |
| Settings page | Settings → 消息入站: accounts, credentials, connection status, standalone subscriptions, setup guides |
| NapCat UX | local discovery, WebUI QR login, one-click OB11 client configuration |

## Composition

```yaml
plugins:
  - id: elysia-hoarding-calico
    name: '@elysium/hoarding-calico'
    config:
      stateDir: !!js dshHomePath('hoarding-calico')
```

One bundle row mounts both Host and Web halves. `stateDir` holds
`hoarding-calico-state.json`; secrets use `ctx.credentials` records with keys
`hoarding-calico/<accountId>`.

## Managed vs standalone

- Managed appears only while `daybreakSentinel` is mounted. It registers
  `hoarding-calico.feishu.message`, `hoarding-calico.kook.message`, and
  `hoarding-calico.qq.message`; Daybreak Sentinel owns subscriptions and delivery.
- Standalone is the default. The plugin owns subscriptions, pending deliveries,
  dedupe, and batch delivery to a target DSH session.
- When Daybreak Sentinel disappears, managed mode returns to standalone mode so
  standalone subscriptions remain usable. Mode switches with pending deliveries
  are refused.

## Inbound source

Every message starts with a source line and a copyable reply target:

```text
[来源] 飞书 · 账号 feishu-work · 会话 feishu:chat:oc_xxx · 消息 om_xxx · 发送者 张三
[回复对象] {"channel":"feishu","account":"feishu-work","conversation":"feishu:chat:oc_xxx","messageId":"om_xxx"}
...
```

## Setup notes

- Feishu: custom app, bot capability, `im.message.receive_v1` long connection,
  message/resource permissions, published version.
- KOOK: Bot Token and channel permissions; Gateway needs no public callback.
- QQ/NapCat: the settings page discovers local NapCat config, can show the
  login QR, and can add the dedicated `elyh-hoarding-calico` OneBot client through
  NapCat's WebUI API. If NapCat already exposes a WebSocket server, direct mode
  needs no WebUI change.
- Managed subscriptions require the target session to belong to an ElyH session
  group; the Daybreak Sentinel Events tab is group-scoped.

## Model Experience

- Inbound text begins with `[来源]` and `[回复对象]`; the reply object is plain JSON the model can copy into the tool call.
- `channel_reply` exposes a nested `target` object and a single `content` string. The tool description and field descriptions are Chinese so the model sees the same vocabulary as the settings page.
- A tool call asks for approval before any external side effect; the approval reason names the external channel.
- Managed events are one-line summaries plus structured `params`; the source line and reply target remain in `content`, so the model does not need a separate origin lookup.
- No model-visible token or secret is emitted; credentials stay in `ctx.credentials` records.

## Known Limitations and Deferred Work

- v1 inbound supports text and images; outbound replies are text-only.
- Files, voice, video, recall/edit events, and proactive sends are not included.
- Managed kinds deliberately declare no account/conversation filter parameters:
  Daybreak Sentinel does not pass subscriber parameters back to the publisher.
- NapCat WebUI API varies by version; one-click/discovery falls back to manual
  OneBot settings.

Per-plugin contract: [`docs/plugins/hoarding-calico.zh.md`](../../docs/plugins/hoarding-calico.zh.md).
