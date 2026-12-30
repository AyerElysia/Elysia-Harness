# AGENTS.md

Constraints for work in this repository. `dsh/dsh-0.4.0-rc.1/` carries its own
upstream rules at `dsh/dsh-0.4.0-rc.1/AGENTS.md`; read those before changing
anything inside it.

## What "ElyH" means

**ElyH** is the shorthand for this project (this repository directory:
`Elysium-AyerElysia/Elysium/Elysium-Harness`). Whenever an instruction, doc, or
conversation mentions ElyH, it means **this project directory's DSH** — the
application assembled from this checkout's `dsh/dsh-0.4.0-rc.1/` vendored source,
the plugin packages at the repository root, and `dsh/home/`. It does not mean
upstream DSH, a global npm package, another machine's install, or the desktop
profile under the user's `.dsh` directory.

## Where things live

| Path | Owns |
|---|---|
| `dsh/` | Container for the DSH part: one installation directory and one harness home. |
| `dsh/dsh-0.4.0-rc.1/` | Vendored DSH source (the whole installation). Treat as a dependency: prefer adapting around it over patching it, and record any patch that is unavoidable. |
| `dsh/home/` | The harness home (`DSH_HOME`) of the web surface. The profile definition under `profiles/web/` is tracked, including which bundles are enabled; sessions, logs, credentials, plugin state, and installed plugin deps are not. The machine-local model configuration lives in `cordis.patch.yml` here (ignored, written by the Models settings page). |
| `<plugin>/` | Our packages at the repository root (`bodhi-eye/`, `daybreak-sentinel/`, `flawless-ego/`, `hoarding-calico/`, `relentless-sword/`, `trickster-contraption/`, `vicissitude-plume/`), each a git submodule pinned in `.gitmodules` to its own repository. Clone with `--recurse-submodules`; each is a standalone Cordis package with its own `package.json`, version, `dsh.bundle.patch` and npm release, so it mounts and unmounts independently. |
| `docs/` | Architecture notes. `docs/architecture.md` is the current ElyH extension architecture: Tool Provider, Event Adapter, Service, Policy, and UI over the DSH base. It is not a session-level "conscious mind" design. Read it before adding a tool, channel ingress, context provider, or orchestration behavior. |

## Rules

- **A plugin never edits `dsh/dsh-0.4.0-rc.1/`.** If the harness needs different behavior, add a
  bundle row or a patch layer above it.
- **Model providers stay in the home layer.** They go in `dsh/home/cordis.patch.yml`
  (untracked), the layer DSH applies after the profile and the same document the
  Models settings page writes. Plugin composition and enablement stay in the
  tracked `dsh/home/profiles/web/` definition.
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
`tsconfig.json` / `tsconfig.base.json` that does not reach into `dsh/dsh-0.4.0-rc.1/`, rows in
the profile that mount it, a submodule entry in the parent repository, and its release wiring — `.github/workflows/publish.yml` copied from `docs/architecture/elyh-plugin-publish.workflow.yml` plus one repository Actions secret `NPM_TOKEN` before first publish (all existing and future plugins are covered by the release section below).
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


## Releasing any ElyH plugin to npm

**This is the mandatory release workflow for every ElyH plugin — all six present-day repositories and every new plugin added from now on; it is not limited to the table below and not limited to `vicissitude-plume`.** Every routine plugin release goes through that plugin repository's active GitHub Actions workflow `.github/workflows/publish.yml` (`workflow_dispatch` or a published release); the workflow is authoritative for its repository's packages. The plugin template `docs/architecture/elyh-plugin-spec.zh.md` includes `.github/workflows/publish.yml` in the mandatory layout and delivery checklist, so a new plugin repository is not release-ready without it. Do not use local interactive npm login, the npmjs token-creation page, `Confirm Password to Continue`, ad-hoc `--userconfig` tokens, or local `npm publish` for a routine release — those interactive/bypass-2FA temporary-token flows are forbidden here, repeat password prompts, and caused npm account risk control.

| ElyH plugin directory | GitHub repository | Publish workflow |
|---|---|---|
| `daybreak-sentinel/` | `TriSeTide/dsh-daybreak-sentinel` | `.github/workflows/publish.yml` |
| `flawless-ego/` | `TriSeTide/dsh-flawless-ego` | `.github/workflows/publish.yml` |
| `hoarding-calico/` | `TriSeTide/dsh-hoarding-calico` | `.github/workflows/publish.yml` |
| `relentless-sword/` | `TriSeTide/dsh-relentless-sword` | `.github/workflows/publish.yml` |
| `trickster-contraption/` | `TriSeTide/dsh-trickster-contraption` | `.github/workflows/publish.yml` (builds binaries + platform packages + main) |
| `vicissitude-plume/` | `TriSeTide/dsh-vicissitude-plume` | `.github/workflows/publish.yml` |

The six rows above are the current inventory, not the rule's boundary: any new `<name>/` plugin directory at the repository root is covered by this rule from its first commit and must copy the canonical `docs/architecture/elyh-plugin-publish.workflow.yml` to `<name>/.github/workflows/publish.yml`, then add the repository Actions secret `NPM_TOKEN` once before its first npm release. (TriSeTide has no organization-level NPM_TOKEN secret yet; until one exists, a new repository needs its own repository-level `NPM_TOKEN` secret — set out of band, never committed or printed.) The normal workflow runs on the GitHub runner (pnpm 11.28.5 / Node 24.22.3) and executes `pnpm install --frozen-lockfile`, `pnpm run typecheck`, `pnpm test`, `pnpm run build`, `pnpm run bundle` (when the package has a client), then `pnpm publish --access public --no-git-checks`. `trickster-contraption` additionally builds platform binaries, runs Python tests, publishes its five platform packages one by one with waits, then the main package — all inside one workflow run.

1. **Release only on the user's explicit request and only after the npm account is healthy.** For each repository bump its own version files/tooling to a version not already on npm (check `npm view @trisetide/<name> dist-tags --json --prefer-online`; for `trickster-contraption` keep main + platform packages in sync via its version tooling). Make sure tests and committed `lib/` output are current, then commit and push that plugin repository's `main`. Do not bump or trigger the same version again while it is already in flight.
2. **Trigger that one repository's workflow once from its repository root:**
   `gh workflow run publish.yml -R TriSeTide/<repo>`
   (for example `-R TriSeTide/dsh-daybreak-sentinel`, `-R TriSeTide/dsh-relentless-sword`, `-R TriSeTide/dsh-vicissitude-plume`) or use GitHub → Actions → `publish` → Run workflow. Never trigger directly from another plugin's directory; never publish individual subpackages by hand; for `trickster-contraption` one run is the whole multi-package release.
3. **Wait for that one run; never retry blindly.** Inspect with `gh run list -R TriSeTide/<repo> --workflow publish.yml` and `gh run view <run-id> -R TriSeTide/<repo>` (job steps/logs as needed). A successful dispatch is not a successful publish; the run's publish step(s) must be green. Do not launch a second run, do not bump another version, and do not trigger another plugin repository while any release is still processing.
4. **Verify on npm before continuing — one repository at a time.** After a green run check `npm view @trisetide/<name> dist-tags --json --prefer-online` shows the new `latest` (registry propagation can take about a minute). For `trickster-contraption` verify its main package and every platform package the workflow publishes. Only then treat that release as complete; wait until it is visible before bumping or triggering the next repository. This serial rule applies across all six plugins and any future plugin: no mass-trigger or parallel multi-repository release burst (it is what triggered npm risk control on 2026-12-28).
5. **Auth is already configured for all six ElyH plugin repositories.** Each has an active publish workflow and repository Actions secret `NPM_TOKEN` (verified 2026-12-28). The workflow writes it as `NODE_AUTH_TOKEN` for pnpm; this is the actual working credential. OIDC/Trusted Publishing (`id-token: write`, environment `npm-publish`) is declared too, but its token exchange failed with 404 and was skipped in the successful 0.4.1 run, so do not rely on OIDC until it is set up properly. Never print, log, commit, or ask for the secret value. If a run fails on auth while the npm account is healthy, update that repository secret `NPM_TOKEN` out of band (e.g., `gh secret set`) and rerun once; never switch to interactive login. If the secret is revoked/invalid, use a replacement package-scoped granular token supplied out of band; keep it only in the repository Actions secret.
6. **Risk-control stop rule (hard).** If npm/GitHub Actions reports a temporarily suspended or risk-controlled account (for example “Your account has been temporarily suspended due to a recent security-sensitive action”, risk control, or E403 on publish), **stop all npm/token/workflow operations immediately across every plugin**: do not retry the workflow, do not create or fetch a local token, do not open or refresh npm token pages, do not trigger another repository, and do not switch accounts. Record the task as blocked, report the exact error to the user, and wait for the user to explicitly confirm the account is unblocked. After unblocking, make one read-only `npm view ... dist-tags` check, then trigger only the single pending release once.
7. **Workflow parity checks before releasing a plugin.** All six workflows must run the same quality gates (`typecheck`, `test`, `build`, and `bundle` where the package has a client) and match the package `engines.node` floor (currently `24.22.3`) plus pnpm `11.28.5`. Verified 2026-12-28: all six workflows run these gates; the missing `pnpm run bundle` in `vicissitude-plume` and the older `node-version: 24.9.0` declarations in `hoarding-calico` and `relentless-sword` were aligned. Recheck `node-version` against `package.json` engines before changing a workflow. Do not add hardcoded secrets or change another plugin's package version as part of a workflow fix.
8. **Desktop install after a verified publish (when requested or expected).** In the desktop profile (`$DSH_HOME/profils/desktop`, here `C:\Users\ricer\.dsh\profiles\desktop`) run `pnpm add @trisetide/<name>@<version> --save-exact`, then verify `package.json`, `pnpm-lock.yaml` and `node_modules/@trisetide/<name>/package.json` all show the version. A running Harness must be restarted by the user to load it. Only upgrade packages whose npm `latest` is verified.
