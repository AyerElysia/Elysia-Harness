# @elysium/relentless-sword

**Display identity:** Elysium/Relentless-Sword · 无烬之剑

Relentless-Sword is ElyH's session tool face. It locks official preset tools,
gates custom-preset static tools, mounts managed extension suites, and renders
the tool panel, the tool-editing-mode capsule, and the two model-facing session
tool controls.

Its contract lives in [`docs/plugins/relentless-sword.zh.md`](../../docs/plugins/relentless-sword.zh.md).
Context events are owned by `@elysium/daybreak-sentinel`, not by this plugin:
subscriptions, durable queues, batched injection, and the injection log belong
there.

## What it owns

| Surface | Responsibility |
|---|---|
| Host service `relentlessSword` | Reads real tool definitions, installs per-session `tools.restrict()` deny masks, mounts managed tool suites, gates custom-preset static tools, persists tool-face state, and serves the two model-facing session tool controls |
| Tool face | Official preset static tools are locked; custom preset static tools are gated without duplicate registration; managed extension tools keep stable declarations. The model-facing runtime context lists the complete enabled/disabled surface and reports tools added or removed since the previous face. |
| State document | Per-session tool-editing flag, enabled tools, disabled tools, tool-group preset library; legacy context fields are ignored |
| View `relentless-sword-tools` | Tool categories, static card, bulk selection, draft/save, tool-group presets |
| View `relentless-sword-preset` | Current preset static tools, system prompt, prompt-file preview (read-only) |
| Header capsule | Tool editing mode |

## Tool semantics

```text
official preset static   locked / TOOL_STATIC_LOCKED
custom preset static     pre-execute gate / disabled => schema + UNKNOWN_TOOL
Relentless-Sword extension          stable declaration / disabled => schema + UNKNOWN_TOOL
custom + managed id      switchable special row, never a locked static row
```

`tools.restrict()` only handles global tools. It cannot revoke a preset/Agent-scoped registration; the custom static case uses `tools/pre-execute`.

## Model-facing session tools

`session_tools_list` reads one live session's tool page: the same static
locked rows and dynamic switchable rows the `工具` view renders. The result
also reports `updatableToolIds`, the dynamic rows whose switch a human can
operate.

`session_tools_update` applies a batch of `{ toolId, enabled }` changes to
that same page. It also accepts `editingMode` to turn the target session's
工具编辑模式 on or off; when only the mode is supplied, `changes` may be omitted,
and disabling the mode cannot be combined with tool changes. Preset static rows, official-preset shadowed rows, failed
registrations, and the two session tools themselves are never editable. All
ids are validated before one state commit, so an invalid id rejects the whole
batch.

Both are ordinary global registrations with a step-time `when` condition:
a session sees or calls them only while its own 工具编辑模式 is on and the
human enabled the tool on that session's tool page. Mode off, disabled, or
another session does not expose a schema, and direct dispatch fails as
`UNKNOWN_TOOL`.

## Context views

The `事件` and `日志` conversation views belong to `@elysium/daybreak-sentinel`. They are registered independently and stay visible when tool editing mode is off. The `工具` and `预设` tabs are hidden in that mode.

## Event API

Providers register and publish through the Daybreak Sentinel service:

```ts
ctx.inject(['daybreakSentinel'], scope => {
  const gate = scope.get('daybreakSentinel')
  if (gate === undefined) return
  scope.effect(() => gate.registerContextKind({
    kind: 'demo.ping',
    nameZh: '示例事件',
    description: 'One line describing the payload.',
    activeByDefault: false,
  }), 'demo.context-kind')
})
```

Do not register context kinds or queues in Relentless-Sword.

## Status

- stateDir: `dshHomePath('relentless-sword')`
- document: `relentless-sword-state.json`
- tool-group presets are shared; application target is session-scoped
- no health/status surface
- no Server push; UI refreshes on its own writes, cross-panel browser events, and visibility

## Verification

```powershell
cd plugins/relentless-sword
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

The tests mount the real DSH tool registry and Agent scope through the AgentLoop testkit. Context tests live in `plugins/daybreak-sentinel/tests`.