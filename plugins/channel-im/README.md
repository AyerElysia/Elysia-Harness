# @elysium/channel-im

**Display identity:** Elysium/Channel-IM · 消息入站

One ElyH plugin for Feishu, KOOK, and QQ(NapCat) inbound messages, with a single
`channel_reply` tool, managed DaybreakSentinel events, standalone subscriptions, and
a Settings → 消息入站 page.

## What it owns

| Surface | Responsibility |
|---|---|
| Platform adapters | Feishu long connection, KOOK Gateway, NapCat OneBot WebSocket |
| Inbound pipeline | normalize text/images, source header, reply-target JSON, dedupe, durable pending |
| Managed mode | register three DaybreakSentinel kinds and publish; no local delivery |
| Standalone mode | subscriptions, batching, `sessionController.prompt`, retries |
| `channel_reply` | one unified reply tool with `target` object, validation against recent inbound, DSH approval |
| Settings page | Settings → 消息入站: accounts, credentials, connection status, standalone subscriptions, setup guides |
| NapCat UX | local discovery, WebUI QR login, one-click OB11 client configuration |

## Composition

```yaml
plugins:
  - id: elysia-channel-im
    name: '@elysium/channel-im'
    config:
      stateDir: !!js dshHomePath('channel-im')
```

One bundle row mounts both Host and Web halves. `stateDir` holds
`channel-im-state.json`; secrets use `ctx.credentials` records with keys
`channel-im/<accountId>`.

## Managed vs standalone

- Managed appears only while `daybreakSentinel` is mounted. It registers
  `channel-im.feishu.message`, `channel-im.kook.message`, and
  `channel-im.qq.message`; DaybreakSentinel owns subscriptions and delivery.
- Standalone is the default. The plugin owns subscriptions, pending deliveries,
  dedupe, and batch delivery to a target DSH session.
- When DaybreakSentinel disappears, managed mode returns to standalone mode so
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
  login QR, and can add the dedicated `elyh-channel-im` OneBot client through
  NapCat's WebUI API. If NapCat already exposes a WebSocket server, direct mode
  needs no WebUI change.
- Managed subscriptions require the target session to belong to an ElyH session
  group; the DaybreakSentinel Events tab is group-scoped.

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
  DaybreakSentinel does not pass subscriber parameters back to the publisher.
- NapCat WebUI API varies by version; one-click/discovery falls back to manual
  OneBot settings.

Per-plugin contract: [`docs/plugins/channel-im.zh.md`](../../docs/plugins/channel-im.zh.md).
