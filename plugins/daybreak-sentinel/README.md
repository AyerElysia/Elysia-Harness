# @elysium/daybreak-sentinel

**Display identity:** Elysium/Daybreak-Sentinel · 黎明之哨

Daybreak Sentinel is the ElyH context-event platform. It owns provider-registered event kinds, generic event envelopes, per-session subscriptions and queues, TTL, dedupe, unbounded per-session queues, batched idle-time injection, the injection log, the per-session time engine, the merged custom-event rule engine, the global ElyH session-group collection, and the host-level session-group board.

Per-plugin contract: [`docs/plugins/daybreak-sentinel.zh.md`](../../docs/plugins/daybreak-sentinel.zh.md).

## Event layers

```text
Layer 1  source plugins (Hoarding-Calico / Ayla-Channel)
         register kinds and publish trigger events; multi-session subscriptions
Layer 2  Daybreak Sentinel custom rules/scripts; generated agent.script.* events; multi-session subscriptions
Layer 3  Daybreak Sentinel per-session time events; timer / timer preset / absence; no subscriptions
```

`Event-Scripts` is not a separate package. Its declarative templates, isolated
scripts, internal triggers, and external HTTP/webhook triggers live here.

## What it owns

| Surface | Responsibility |
|---|---|
| Event registry | required `nameZh` / description, traffic limits, subscription parameter schema |
| Subscriptions | per-session kind state; source-defined params such as session/source multiselect, all current, future sessions |
| Queues | durable per-session events, TTL, dedupe, unbounded depth |
| Injection | one merged snapshot when the target is idle, never inside a running turn |
| Time engine | once / after / RRULE / seconds / timezone / absence; own scheduler, no native DSH Schedule |
| Timer presets | templates; adoption creates independent per-session instances, never fan-out |
| Custom events | declarative conditions over internal DSH events, time, absence, HTTP poll, webhook; isolated scripts |
| Manager | Hoarding-Calico / Ayla-Channel; manage switch only while mounted |
| Session groups | global collections of sessions; one group per session; no session-bound ownership or management role, and no session-bound board permission; group-scoped session tools and targets |
| UI | `事件 | 定时 | 日志` views, host-level session-group board in the ElyH sidebar, new-conversation group picker; independent of the tool editing mode |
| Error log | published / queued / delivered / consumed / failed / dropped |

## Session groups and board

Session groups are global collections: a group has many sessions and a session belongs to at most one group. There is no session-bound ownership field or management role, and no session-bound board permission.

The ElyH sidebar board is a host-level read-only projection. Its group selector lists every group and only switches the viewed group — it never changes membership; the default is the last opened group, falling back to the first. Editing a session's own Daybreak Sentinel events, timers, or rules stays in that session's views, not on the board. Creating a group needs only a name and produces an empty group; rename, add members (search plus multi-select, current members hidden, sessions in another group move over), remove member, and delete group are supported. Deleting a group only ungroups its members and preserves their timers, rules, absence watchers, and logs.

Board columns are one per member, newest activity first. Each column keeps the latest 100 entries with a load-older page and preserves scroll position when new entries prepend. Entries cover human/external/cross-session/turn input, `time-event` (时间唤醒 for timer/time-rule/absence), `trigger-event` (事件触发 for context subscriptions and generated rule events), `system-input` (系统提示 for prompt-files/time-context/agent instructions, hidden by default behind a toolbar switch), assistant text, `session_send` / `session_create` / `timer_create` / `absence_create` / `event_rule_create` calls, `turn/end`, and `event-created` rows for timer/absence/rule definitions another session created for this session; ordinary tool calls are not entries. Entry-to-entry cubic curves show cross-column data flow. A right-side drawer shows one entry's detail. The bottom of each column optionally shows the next time event (timer, time rule, absence) and the last inbound trigger; rows disappear when absent, and the expanded list contains only enabled subscriptions with trigger above and time below, linking to that session's Daybreak Sentinel views.

Board APIs: `daybreakSentinel/groupBoard`, `groupBoardCandidates`, `groupBoardEntry`, `groupBoardColumn`, `groupBoardWait`, `boardCreateGroup`, `boardRenameGroup`, `boardDeleteGroup`, `boardAddMembers`, `boardRemoveMember`. No endpoint takes a caller session id. The board does not persist its own data: activity comes from Session logs, and the bounded 50-row event log only supplements pending, failed, and last-trigger state. A monotonic revision plus a held wait drives live refresh; the UI does not poll.

## Time events

- A timer belongs to the session where it was created.
- A session may own many timers.
- A timer fires into its owner only; it is not a subscribable kind.
- A timer preset is a template; other sessions adopt it into their own instances.
  Editing a preset never changes an already adopted timer.
- Absence watches global `lastSeenByKind`; it does not require a subscription.
- Native DSH Schedule is not imported, mounted, or intercepted.
- RRULE and time-zone arithmetic use the vendored general
  `@deepseek-ai/dsh-util-time` wrapper (rrule + Temporal), not the Schedule
  engine. A missed repeating round fires once and then resumes from the current
  time.
- Each timer persists its own schedule `anchorAt`; firing never changes it, so
  a bare RRULE without DTSTART cannot drift. Replacing the schedule or resuming
  a paused timer moves the anchor.
- RRULE has a one-minute minimum; use `everySeconds` for second intervals.
- `maxFires` plus `autoDelete` mark a timer/absence for deferred retirement: the
  final event stays queued until its owner consumes it (or a TTL fallback
  handles it), then the definition disappears. The event log keeps delivered and
  consumed rows in that order.

## Custom event rules

Rules generate exactly one subscribable kind, `agent.script.<ruleId>`. Raw
internal event payloads stay Host-side: generated events carry the rule id,
trigger name, session id, and tool name only. A rule can observe
`session/event`, `tool/call`, `tool/result`, `turn/start`, `turn/end`,
`job/registered`, `job/settled`, `subagent/start`, and `subagent/end`, plus its
own time/absence condition, an HTTP poll, or an authenticated webhook.
Composite triggers (`all`, `any`, `not`, `sequence`) combine internal, time,
absence, HTTP-poll, and webhook children; `not` accepts one internal child.

Scripts are async function bodies evaluated in a worker thread with a heap
ceiling and a wall-clock budget; Node `vm` is used as a language sandbox, not as
the security boundary. A failing script is recorded on the rule and does not
fail Daybreak Sentinel or other rules. Rule updates are hot-reloaded by re-registering
the generated kind and trigger schedule.

HTTP poll rules are denied unless the hostname is in the persistent
`httpPollAllowedHosts` setting; the default is empty and the `事件` view owns
the editor. Redirects are refused, responses are size-bounded, and webhook
secrets are stored only as SHA-256 hashes. Webhook is an authenticated
`daybreakSentinel/webhook` Remote method, not a public HTTP route; external push
uses HTTP poll unless a public route is added later.

Rules default to `autoSubscribe: true` for their generated kind. Explicit
subscribe/unsubscribe tools and a view checkbox override that. `autoDelete`
with `maxFires` uses the same deferred retirement: the generated event is
delivered first, and the rule plus its generated kind are removed only after
that final event settles (consumed, dropped, or TTL fallback).

## Model tools

The final model-facing surface is nine tools:

```text
timer_create
absence_create
event_rule_create
event_rule_test
session_create
session_list
session_send
context_list
context_cancel
```

`context_list` accepts an optional `kind` (`timer`, `absence`, `rule`) and
returns id, kind, name, enabled/status, schedule/summary, next due, fired and
remaining counts, tag, owner, and creator. It covers definitions owned by the
caller plus definitions the caller created for same-group sessions.
`context_cancel` cancels exactly one definition by `kind` and `id`; the definition owner and the creator while still in the same group are authorized. There is no session-group ownership role.

Preset management, turn subscriptions, the event log, bulk cleanup, session
history, and session archive/delete remain available through the UI and Remote
APIs even though they are no longer model tools.

## Delivery path

Every delivery chooses one of two paths, and `direct` is the default:

| Path | Behaviour |
|---|---|
| `direct` | Resolve or load the target Agent and insert the event at that Agent's next step. An active event also wakes an idle Agent; a passive event waits for the next step without waking it. |
| `queue` | Keep the event in the target's durable per-session queue. A busy Agent is never interrupted: the queue stays outside the turn until the Agent becomes idle, then the quiet window merges everything and inserts one snapshot. Active events open one new turn; passive events are inserted without waking. |

A direct insert never lands in the next-turn list. A queued event never lands in
the running turn either: the buffer drains only on idle, so a step inside a
running turn never receives it. When several queued events merge into one
snapshot, an event whose body is already in its content block does not repeat
structured params in the visible section; the source sections keep the full
render.

The choice is per definition or per message, not global:

- `timer_create` / `timer_update` accept `delivery`, stored on the timer and on
  a timer preset (an adopted instance inherits the preset's path).
- `absence_create` / `absence_update` accept `delivery`.
- `event_rule_create` / `event_rule_update` accept `delivery` for the generated
  event.
- `session_send` and `session_create` accept `delivery`; the per-target receipt
  reports which path was used.
- A turn subscription stores its own path, chosen in the Events view when the
  subscription is created.
- External channels that call `daybreakSentinel.publish()` use the delivery path
  stored on each session's subscription; the path is edited on that event's
  entry in the Events view.

A queued event is still subject to the kind's TTL and dedupe key, and a queued
event that has not been drained yet is visible in the session backlog. Owner-only
events (timers and absence reminders) live at least `contextTtlMs`, because the
queue may wait for a long turn; one-shot timers otherwise carry only their short
firing TTL.

Every delivery resolves a target that may still be cold; there is no offline
target class. `session_send` reports success or a concrete failure per target.
`@group` expands to every same-group member except the sender and sends without
a confirmation parameter; an explicit self target is allowed.

A `SessionMessageEnvelope` carries `senderSessionId`, `senderTitle?`,
`targetSessionId`, `messageId`, `conversationId`, and `replyTo?`.
`conversationId` is the root message id: the first message is its own root, and
a reply inherits the root it answers. `session_create` accepts an optional
`initialMessage`; omitting it creates the Session without sending a first
message.

The Events view is two equal columns with independent state: the left column
lists and edits existing subscription instances, and the right column lists
event definitions and creates new subscriptions. There is no add-event tab in
the left column. An event definition may have several named subscriptions; each
instance keeps its own name, delivery path, wake policy, and (for Turn events)
its own source cursors. Turn sources are checkbox rows with a selectable set of
same-group sessions. On `turn/end` each matching subscription delivers its own
copy with a `TurnEnvelope`: one transcript containing the opening user message,
every in-turn user input (event context, cross-session messages, turn
messages, native input, and interjections), and the assistant output. System
prompt fragments and tool output are excluded. A restart resumes from persisted
cursors, pause keeps them, and a group change disables the stale subscription.
Rule-generated events
use the same named-subscription model, while the right-side edit button changes
only the rule definition itself.

Session archive and delete are not exposed: the Host `SessionController` has no
archive/delete operation, so Daybreak Sentinel does not fake one.
## Modes

Daybreak Sentinel is a manager, not a standalone source. It has no manage switch.
Hoarding-Calico and Ayla-Channel may run standalone when this manager is absent; the
manage switch only appears while the manager service is available. Modes are
explicit and mutually exclusive. Session-Communication is merged here and has
no package or standalone mode.

## Views

```text
工具 | 预设 | 事件 | 定时 | 日志
```

With the tool editing mode off:

```text
事件 | 定时 | 日志
```

The three views exist for grouped sessions at orders 22 / 23 / 24 and are absent for ungrouped sessions. `定时` is a separate view, not a section of `事件`; it hosts bulk cleanup, while the persistent HTTP-poll allowlist lives in `事件` → 事件设置. Every event kind, including external provider kinds, supports multiple named subscriptions per session through one subscription record shape. The native Conversation tab strip owns top-level navigation; the `事件` view and `定时` view each use two independent equal columns (edit on the left, create on the right) as local content navigation. In `定时`, the left column lists actual timer instances and absence reminders; timer presets live in the right column as templates and create a left-side timer only when adopted. Editing a preset leaves adopted timers unchanged. Non-composite rules can be edited inline; timer forms use a native-style grouped layout and separate date/time pickers with a system timezone row. The ElyH sidebar owns the host-level session-group board; its group selector only switches the viewed group, never membership. The new-conversation hero offers one compact group chip (default `无群组`) that opens a menu; creation is a transient one-line form after choosing `新建会话群组`, not a permanent input or hint block. That session-side picker is separate from the sidebar board.

## State

```text
stateDir = dshHomePath('daybreak-sentinel')
file     = daybreak-sentinel-state.json
```

The document holds per-session named context subscriptions (multiple per kind), turn/rule subscription records, parameter values, queues, the bounded event log, timer instances/presets/absence watchers and `lastSeenByKind`, rule definitions/runtime, global session groups (`groups` + `sessionGroup`), and persistent Host settings (`httpPollAllowedHosts`, exposed from the `事件` view). Version 1 documents (subscriptions, queues, log) are migrated on read. It is separate from `relentless-sword-state.json`. The board adds no persisted state of its own; it reads Session logs for activity and the bounded 50-row event log only for pending, failed, and last-trigger state.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `stateDir` | required | Document directory |
| `batchMs` / `maxWaitMs` | 1200 / 5000 | Active wake quiet window and postponement ceiling |
| `tickMs` | 250 | Time/absence/rule scheduler wake interval |
| `maxTimersPerSession` | 64 | Timer instances per session |
| `maxPresets` | 64 | Shared preset library ceiling |
| `maxAbsencesPerSession` | 32 | Absence watchers per session |
| `maxRulesPerSession` | 64 | Rules per session |
| `ruleHttpAllowedHosts` | `[]` | Initial HTTP-poll hostname allowlist; the persisted setting wins after first save |
| `ruleHttpTimeoutMs` / `ruleHttpMaxBytes` | 10000 / 65536 | Poll timeout and response ceiling |

## Development

```powershell
cd plugins/daybreak-sentinel
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

Host and client tests cover mount/unmount, envelope compatibility,
multi-session subscriptions and params, future subscriptions, queues/injection,
timers/RRULE/restart, presets, absence, custom rules/scripts/webhooks, session
groups and cross-group refusal, deferred auto-delete, cleanup previews and
execution, settings persistence, generated-kind subscriptions, read-only event
queries, tool-message usability, tab order, and tool registration.