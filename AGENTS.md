# AGENTS.md

Constraints for work in this repository. `dsh/` carries its own upstream rules
at `dsh/AGENTS.md`; read those before changing anything inside it.

## What "ElyH" means

**ElyH** is the shorthand for this project (this repository directory:
`Elysium-AyerElysia/Elysium/Elysium-Harness`). Whenever an instruction, doc, or
conversation mentions ElyH, it means **this project directory's DSH** — the
application assembled from this checkout's `dsh/` vendored source, the plugin
packages at the repository root, and `homes/`. It does not mean upstream DSH, a global npm package, another
machine's install, or the desktop profile under the user's `.dsh` directory.

## Where things live

| Path | Owns |
|---|---|
| `dsh/` | Vendored DSH source. Treat as a dependency: prefer adapting around it over patching it, and record any patch that is unavoidable. |
| `<plugin>/` | Our packages at the repository root (`daybreak-sentinel/`, `flawless-ego/`, `hoarding-calico/`, `relentless-sword/`, `trickster-contraption/`, `vicissitude-plume/`), each a git submodule pinned in `.gitmodules` to its own repository. Clone with `--recurse-submodules`; each is a standalone Cordis package with its own `package.json`, version, `dsh.bundle.patch` and npm release, so it mounts and unmounts independently. |
| `homes/web`, `homes/tui` | One harness home per surface. Profile definitions are tracked; sessions, logs, credentials, and installed plugin deps are not. |
| `homes/shared` | Configuration both surfaces read, such as model providers. |
| `docs/` | Architecture notes. `docs/architecture.md` is the current ElyH extension architecture: Tool Provider, Event Adapter, Service, Policy, and UI over the DSH base. It is not a session-level "conscious mind" design. Read it before adding a tool, channel ingress, context provider, or orchestration behavior. |

## Rules

- **A plugin never edits `dsh/`.** If the harness needs different behavior, add a
  bundle row or a patch layer above it.
- **A setting belongs to one surface or to both, never implicitly.** Model
  providers go in `homes/shared`; anything one surface alone needs stays in its
  own home.
- **Tracked means reproducible.** If a file changes when a surface runs, it is not
  tracked. `.gitignore` states which paths those are and why.
- **Never commit credentials.** `.credentials.yaml` and `.env` stay ignored in
  every home.
- **Each plugin keeps its own test.** A plugin that mounts but cannot be removed
  cleanly is incomplete.
- **Each plugin is a standalone package.** The package name is
  `@trisetide/<name>`; the plugin repository owns its version, `pnpm-lock.yaml`,
  committed `lib/` build output and npm release. The parent repository only pins
  the submodule commit and the profile dependency.

## Working on a plugin

All plugin work follows the project template and acceptance baseline:
[`docs/architecture/elyh-plugin-spec.zh.md`](docs/architecture/elyh-plugin-spec.zh.md).
A new plugin needs: a `package.json` whose name is `@trisetide/<name>`, the
`dsh.bundle.patch` field pointing at its `cordis.patch.yml`, a local
`tsconfig.json` / `tsconfig.base.json` that does not reach into `dsh/`, rows in
the profile that mount it, and a submodule entry in the parent repository.
It also needs its own document under [`docs/plugins/`](docs/plugins/README.md),
covering identity, responsibilities, events, tools, state, failure behavior,
and standalone/managed mode when applicable.

Every plugin README uses one shared order: 这个插件是什么 / 用途 / 优势 / 功能 /
环境要求 / 安装 / 配置 / 使用 / 数据与权限 / 开发 / English / License. The English
README mirrors it as What this plugin is / Use cases / Advantages / Features /
Requirements / Installation / Configuration / Usage / Data and permissions /
Development / 中文 / License.

Non-negotiable invariants from that spec:

- **One plugin, one package.** A Host half and its strongly-coupled Web page
  ship in the same package (`dsh.client` + `dsh.bundle`); do not split them into
  two packages. There is no shared Host core package in the current target.
- **One bundle row.** `cordis.patch.yml` mounts the plugin once. Add the package
  to both the profile's `dependencies` and `dsh.profile.bundles`; remove both
  together.
- **Tool plugins are ordinary tool plugins.** They register with
  `ctx.tools.register()` at mount and dispose at unmount. They do **not** expose
  a `global` switch, do not maintain a private enabled state, and do not need
  the orchestrator to function.
- **The orchestrator is one plugin.** **Elysium/Relentless-Sword** (`@trisetide/relentless-sword`)
  owns the session tool face in one Host + Client package. It pulls actual tool
  definitions, applies per-session `tools.restrict()` masks to global tools,
  locks official preset static tools, gates custom preset static tools through
  `tools/pre-execute`, and renders the tool/preset views. It has no external
  core dependency. Context events are owned by `@trisetide/daybreak-sentinel`, not by
  Relentless-Sword.
- **Preset management is Elysium/Flawless-Ego.** `@trisetide/flawless-ego`
  keeps preset management, but no longer exposes a “模型全局注入” switch.
- **Ayla CLI is one package.** `@trisetide/trickster-contraption` owns the Ayla
  CLI bridge: it registers `ayla mcp` with the host `mcpManager` and keeps the
  Python CLI in the same repository, so plugin and CLI share one version.
- **No "conscious mind" or "subconscious" plugin types.** Those are product
  narratives. Split old implementations into Tool Provider, Event Adapter,
  Service, Policy, and UI contributions.
- **Every tool and context event carries a Chinese name.** Tool display names
  come from plugin metadata and fall back to the tool id when absent. Context
  kinds declare `nameZh` at registration. A new plugin without a Chinese name
  is incomplete.
- **Context events belong to Daybreak Sentinel, not the tool face.** Providers call
  `daybreakSentinel.registerContextKind()` and `daybreakSentinel.publish()`; registration
  is disposed with `ctx.effect`. Daybreak Sentinel also owns the merged custom-event
  script engine, the per-session time engine (relative/absolute/RRULE, timer
  presets, absence), Session tools, turn subscriptions, session creation, and
  ElyH session groups. Time events belong to their creating session and are not
  kind subscriptions. Native DSH Schedule is not an ElyH time source.
- **Session-Communication and Event-Scripts are not packages.** Their tools,
  internal events, turn subscriptions, session creation, groups, templates, and
  triggers live in `@trisetide/daybreak-sentinel`; do not add separate bundle rows.
- **Session groups are the cross-session boundary.** ElyH `会话群组` is not the
  official DSH Agent group. A session has at most one session group. Cross-session
  event creation/targeting, `session_send`, turn sources, and `session_create`
  are limited to the current session group. `session_create` also selects the
  same session basics as human creation: preset/agentPreset, workspace/cwd,
  title, and host-supported model settings. A session without a session group
  does not show `事件 | 定时 | 日志`; the group management page lives in the
  ElyH sidebar. Daybreak Sentinel is independent of the session tool editing mode.
  A provider without Daybreak Sentinel must degrade explicitly, not invent a private
  bus the UI cannot see.
- **No plugin-level global injection switches.** The session tool face in
  Relentless-Sword is the only place that changes user-controlled tool visibility. Do not reintroduce
  “为模型全局注入……” switches or a core/catalog state machine.
- **Vicissitude-Plume repository availability is not a user tool switch.** Its five
  Wiki tools are ordinary global tools; the plugin may apply a session-scoped
  availability filter when that session has no selected repository. Fine-grained
  enabling remains with Relentless-Sword, and the plugin must not manage other tools.

- **Standalone switches require a mounted manager.** A standalone-capable
  source plugin shows its manage switch only while its declared manager is
  available. Without that manager it is forced standalone and shows no switch.
  Managed mode never auto-falls back to standalone, and the manager appearing
  never auto-promotes an existing standalone plugin. Modes are explicit and
  mutually exclusive; do not deliver the same event twice.
- **No polling between capability UIs.** Session limits, tool changes, and open
  views are event-driven. A timer that re-reads a snapshot every few seconds is
  a regression.
- **Service mount is asynchronous.** Never use a one-shot `ctx.get()` followed
  by a permanent `return` during `apply`. Wait with `ctx.inject(...)`, await the
  service's readiness, and register from an effect.
- **Everything is disposable and tested.** Every tool, context kind, listener,
  timer, and slot registration lives inside `ctx.effect`; state stays under the
  harness home; the plugin has host and client tests plus `typecheck`, `test`,
  `build`, and `bundle` (when it has a client).

```powershell
git submodule update --init --recursive
cd <name>
pnpm install        # when dependencies changed
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle     # only when the package has dsh.client
```


## Releasing a plugin to npm

**Use the plugin repository's GitHub Actions publish workflow. Do not use local interactive npm login, the npmjs token-creation page, or hand-made temporary tokens for a routine release.** Each plugin repository keeps `.github/workflows/publish.yml` (`on: workflow_dispatch` and GitHub `release: published`). It runs on GitHub's runner (pnpm 11.28.5 / Node 24.22.3) and executes `pnpm install --frozen-lockfile`, `pnpm run typecheck`, `pnpm test`, `pnpm run build`, then `pnpm publish --access public --no-git-checks`.

1. **Prepare exactly one release.** Set `package.json` to a new version not already on npm (check `npm view @trisetide/<name> dist-tags --json --prefer-online`), make sure tests and committed `lib/` output are current, commit and push the plugin repository's `main`. Do not bump or trigger the same version again while it is already in flight.
2. **Trigger the workflow once from the plugin repository root:**
   `gh workflow run publish.yml -R TriSeTide/<repo>`
   or GitHub → Actions → `publish` → Run workflow. Never run `npm login`, never open the npmjs token-creation page or answer `Confirm Password to Continue`, never create an ad-hoc `--userconfig` token, and never run local `npm publish` for a routine release. Those interactive/bypass-2FA temporary-token flows are prohibited here — they repeat password prompts and have triggered npm account risk control.
3. **Wait for that one run; do not retry blindly.** Inspect with `gh run list -R TriSeTide/<repo> --workflow publish.yml` and `gh run view <run-id> -R TriSeTide/<repo>`. A successful dispatch is not a successful publish; the run's publish step must be green. Do not launch a second run, bump another version, or mass-trigger other plugin repositories while a version is still processing.
4. **Verify the registry before continuing.** After the green run, check `npm view @trisetide/<name> dist-tags --json --prefer-online` until `latest` shows the new version (propagation can take about a minute). Only then treat the release as complete, and wait for it to be visible before bumping/publishing the next package.
5. **Auth is already configured for repositories using this workflow.** The repository Actions secret `NPM_TOKEN` is the active pnpm credential fallback (the workflow writes it as `NODE_AUTH_TOKEN` for pnpm); OIDC/Trusted Publishing (`id-token: write`, environment `npm-publish`) is also declared, but when its exchange fails the workflow skips it and uses `NPM_TOKEN`. Never print, log, commit, or ask for the secret value. If a healthy-account run fails on auth, update the repository secret `NPM_TOKEN` out of band (for example `gh secret set`) and rerun once; never switch to interactive login.
6. **Risk-control stop rule (hard).** If npm/GitHub Actions reports a temporarily suspended or risk-controlled account (for example “Your account has been temporarily suspended due to a recent security-sensitive action”, risk control, or E403 on publish), **stop all npm/token operations immediately**: do not retry the workflow, do not create or fetch a local token, do not open or refresh npm token pages, and do not switch accounts. Record the task as blocked, report the exact error to the user, and wait for the user to explicitly confirm the account is unblocked. After unblocking, make one read-only `npm view ... dist-tags` check, then trigger the single pending release once.
7. **Desktop install after a verified publish (when requested or expected).** In the desktop profile (`$DSH_HOME/profils/desktop`, here `C:\Users\ricer\.dsh\profiles\desktop`) run `pnpm add @trisetide/<name>@<version> --save-exact`, then verify `package.json`, `pnpm-lock.yaml` and `node_modules/@trisetide/<name>/package.json` all show the version. A running Harness must be restarted by the user to load it.
