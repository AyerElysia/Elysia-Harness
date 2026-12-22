# Elysium-Harness

Elysia's harness work: a vendored [DeepSeek-Harness](https://github.com/deepseek-ai/deepseek-harness)
(DSH) checkout, the plugins she runs on it, and one harness home per surface.

## Layout

```text
dsh/                 DSH 0.3.0-rc.4, unmodified. A plain folder, not a submodule.
daybreak-sentinel/   Context events, subscriptions, time engine, session groups.
flawless-ego/        Agent preset management.
hoarding-calico/     Feishu / KOOK / QQ(NapCat) inbound messages and replies.
relentless-sword/     Session tool face and orchestration-mode panel.
trickster-contraption/ Ayla Cli: DSH plugin, MCP server, and interactive CLI.
vicissitude-plume/    Multi-repository LLM Wiki memory plugin (Host + Web client).
homes/                Two harness homes. web/ and tui/ mount different bundles and
                     keep separate session histories; both read model providers
                     from shared/.
archive/             Frozen material: v1 plugins, Breeze services, benchmarks.

The plugin directories are git submodules pinned in `.gitmodules`. Clone
with `git clone --recurse-submodules`, or after a normal clone run
`git submodule update --init --recursive`.
```

`dsh/` is a dependency, not the subject. Keeping the source in one folder means an
upstream update is a directory replacement instead of a rebase against thousands
of files, and means this repository's own tree stays readable.

## How the plugins work together

The plugin packages are independently installable and useful on their own. ElyH is
the suite distribution: this repository pins them together and is the setup we
test and run as one system.

- **Daybreak-Sentinel** owns the event and time backbone: it accepts published
  context kinds, keeps subscriptions and queues per session, merges events into
  one snapshot per step, and runs timers, absence watchers, rules, session
  groups, and the group board.
- **Hoarding-Calico** turns Feishu, KOOK, and QQ(NapCat) traffic into normalized
  inbound messages and one `channel_reply` path; in the suite it can publish
  those messages as subscribable context events.
- **Flawless-Ego** defines Agent presets: prompt-file composition, identity,
  the tool group, and the compaction group. It makes a preset a reusable unit
  rather than a hand-edited profile.
- **Relentless-Sword** shapes the session tool face: official preset tools stay
  locked, custom-preset static tools are gated, managed tool suites are mounted,
  and the model sees a stable declaration with per-session visibility.
- **Trickster-Contraption** wraps Ayla Cli as a DSH MCP bridge while also
  shipping the same runtime as an MCP server and an interactive command-line
  tool; it is the suite's Ayla-facing surface.
- **Vicissitude-Plume** is a standalone multi-repository LLM Wiki memory
  plugin: Git + Markdown storage, per-session repository selection, five global
  model tools, a read-only browser, and a settings page. It is implemented and
  listed in the Web profile bundles (reload/restart to activate).

A typical suite loop: an inbound IM message is normalized by Hoarding-Calico,
published and queued by Daybreak-Sentinel, injected into a session assembled
from a Flawless-Ego preset, and exposed to the model through the Relentless-Sword
tool face. Each plugin keeps its own standalone README; this parent repository
documents the combination and is the recommended way to use them together.

## Surfaces

The web and terminal surfaces are separate processes with separate homes. A
surface picks its bundle list from the profile under its home:

```sh
homes/web/profiles/web/package.json   # dsh-base + dsh-web-app + the plugins
homes/tui/profiles/tui/package.json   # dsh-base + dsh-tui    + the plugins
```

Model providers live in `homes/shared/models.patch.yml` and apply to both.

## Getting started

```sh
cd dsh && pnpm install && pnpm run build:artifacts && cd ..

# Web surface
DSH_HOME="$PWD/homes/web" dsh/... --profile web

# Terminal surface
DSH_HOME="$PWD/homes/tui" dsh/... --profile tui
```

## License and attribution

`dsh/` is MIT-licensed, copyright DeepSeek. The license text is at
`dsh/LICENSE`, third-party attributions at `dsh/THIRD_PARTY_NOTICES.md`.

This project is built on DeepSeek-Harness. It is not produced, endorsed, or
supported by DeepSeek. DeepSeek-Harness is a trademark of DeepSeek; the name
`Elysium-Harness` is this project's own and carries no such claim.

Practices that apply inside `dsh/` come from upstream and are documented in
`dsh/AGENTS.md`.