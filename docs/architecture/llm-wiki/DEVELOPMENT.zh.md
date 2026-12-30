# 渡尘之羽（Vicissitude-Plume）插件开发文档

> 状态：2026-12-23，v1.1 多分支扩展设计（逐工具调用 `branch`、显式 `createBranch`、按分支缓存/同步、浏览页查看分支）；2026-12-25 增补通用 Git 远端 fast-forward（每回合首步 `agent/pre-step`、DSH 启动自动拉取、`pullRepo`/两个手动「拉代码并重建索引」按钮）与 `wiki_commit` 提交前预检；**已实现**（Host + Client；自动化测试/构建通过；真实 GUI/远程认证/进程 kill 注入未验收）。
> 关联：[需求文档](REQUIREMENTS.zh.md) · [插件契约](../../plugins/vicissitude-plume.zh.md) · [插件架构图](diagrams/plugin-architecture.png) · [提交流程图](diagrams/plugin-commit-flow.png)。

## 1. 目标与约束

包名 `@trisetide/vicissitude-plume`，插件 id `vicissitude-plume`，仓库 `dsh-vicissitude-plume`，目录 `vicissitude-plume/`（ElyH 根目录下的独立 git 子模块）。

它是泛用 DSH 插件：一个 Host 服务 + 同包 Web Client，凭 DSH 标准工具注册、会话作用域、凭据、Connection RPC 和 Slot 工作；可单独安装，不依赖 Daybreak-Sentinel、Relentless-Sword、Flawless-Ego 或任何 ElyH 专有服务。实现遵守 [ElyH 插件开发规范](../elyh-plugin-spec.zh.md)：不修改 `dsh/dsh-0.4.0-rc.1/`、一个包、一条 bundle row、所有注册可释放、Client 不直接读文件、不轮询。

本插件的职责到此为止：**仓库配置、Git 凭据、初始化与同步、会话绑定与继承、5 个模型工具、Markdown+Git 存储、SQLite 派生搜索、只读浏览页**。Session 预设、工具逐项开关、谁可以写、`wiki_request_review` 和记忆 Session 都不在插件内。

## 2. 总览

![Vicissitude-Plume 插件架构](diagrams/plugin-architecture.png)

```text
设置页 + 会话选择器           DSH 模型（选库的 Session）
        │ RPC                           │ 5 个工具调用
        ▼                               ▼
VicissitudePlume Host 服务 ←──────────────┘
  ├─ RepoRegistry：多个 Wiki 仓库配置与状态
  ├─ CredentialRefs：凭据引用（不存明文）
  ├─ SessionBindings / WorkspaceDefaults：会话选库、工作区最近选择
  ├─ ToolGate：全局工具登记 + 按会话绑定限制可用
  ├─ WikiPromptInjector：每 Agent 作用域两个 systemPrompt section，按选库/会话双开关/文本注入或撤回记忆提示词与 Git 短索引总览
  ├─ WikiOverviewReader：直接读取所选仓库默认分支 HEAD 的 active wiki/overview.md 正文（无缓存/状态副本）
  ├─ GitManager：init / fetch / per-branch commit & push / 状态机
  ├─ RemoteSync：通用 git fetch origin + 祖先判定 + 仅安全 fast-forward / worktree reconcile / 缓存重建
  ├─ WikiService：页、来源、提交、历史、lint
  ├─ BranchResolver：可选 branch → 本地 refs/heads/<branch> + HEAD 快照
  └─ SearchIndex：每 (branch, head) 一份可重建 SQLite FTS 缓存
        │
        ├─ <仓库 A>/wiki/**.md（可选 wiki/overview.md）+ sources/ + raw/ + .git/
        ├─ <仓库 B>/wiki/**.md + ...
        └─ <插件状态目录>/repositories.json（默认分支、sync + branchSync、prompt 文本） · session-bindings（仓库 + 双开关） · workspace-defaults（仅仓库）
```

**多分支（v1.1）**：会话选库不变（一个会话仍只绑定一个仓库，不绑定分支）；五个模型工具都增加可选 `branch` 参数，省略时使用仓库默认分支（`repo.branch`）。读操作按目标本地分支的 HEAD 快照读取；写操作对 `refs/heads/<target>` 做 expected-old CAS，非 checked-out 分支不触碰当前 worktree/index。新分支不自动创建：`wiki_commit` 的 `createBranch: true` 必须同时给出不存在的 `branch`，从默认分支 HEAD 原子创建并提交。搜索缓存按 branch 分库，同步状态按 branch 保存在 `record.branchSync`（默认分支沿用 `record.sync`）。浏览页提供只读“查看分支”下拉。

**远端自动同步（2026-12-25）**：`src/repo/remote-sync.ts` 通过既有 `RepoManager.gitForRepo()`（已存凭据/askpass）运行通用 `git fetch --no-tags origin`，比较本地分支与 `refs/remotes/origin/<branch>`。仅本地 HEAD 是远端 HEAD 祖先时以 expected-old CAS fast-forward；本地领先保留 pending；历史分叉标 `diverged`/严格调用报 `WIKI_REMOTE_DIVERGED`；fetch 认证/网络失败记状态且不宣称已同步、不吞本地 ahead。checked-out 分支复用 `pendingReconcile` + `git read-tree -m -u` 安全更新 worktree/index 并重建该分支 FTS 缓存；非 checked-out 分支仅 CAS 本地 ref 并重建该分支缓存、不 checkout；fast-forward 后刷新 `WikiPromptInjector`。触发点：① 真实 DSH `agent/pre-step` 的每个新回合首步（`step === 1`，会话当前选中的仓库默认分支）；② DSH 启动/加载插件时 `init()` 启动的非阻塞 `startupSync`（顺序拉取所有已配置仓库默认分支一次）；③ 每次 `wiki_commit` 提交前预检（目标 branch；`createBranch` 为默认 HEAD 并拒绝远端已存在的同名目标分支）；④ `pullRepo` 手动 RPC 与两个「拉代码并重建索引」按钮（设置页卡片=默认分支、Wiki 浏览页=当前分支；只拉取/FF 并确保缓存，不 push）；另有 `retrySync` 先 FF 再 push。不使用定时器轮询，不写供应商 API/不按 URL host 分支，不自动 merge/rebase/force。

可用的边界：

- **DSH 工具管理插件**（若用户安装）：仍按自己的规则对全局工具做默认关闭和逐项开关；本插件不实现自己的工具开关。
- **DSH 凭据 / 系统凭据**：本插件只保存 credential 引用与显示名，访问令牌或密码不进入仓库或插件状态。
- **Git CLI**：执行真正的 clone/commit/push；不修改全局 Git 配置。

## 3. 包布局

```text
vicissitude-plume/
  package.json
  cordis.patch.yml
  README.md / README.en.md
  tsconfig*.json / tsdown.config.ts / vitest.config.ts
  build/                     # 随包的 DSH Client closure-factory 打包预设
  src/
    index.ts                 # name / inject / Config / apply
    errors.ts  types.ts  prompt.ts  state.ts  service.ts  tools.ts
    repo/                    # manager, branches, init, git, gitRepo, exec, credentials, reconcile, remote-sync
    session/                 # locator, bindings, tool-gate, prompt-injection
    wiki/                     # pages, snapshot, search, service, commit
    client/
      index.ts / api.ts / locales.ts / RepoPicker.tsx / WikiIcon.tsx
      SettingsPage.tsx / WikiBrowserPage.tsx
  tests/
    host · prompt · injection · repo · wiki · session · recovery · integration · protocol · client · client-ui · sync
```

所有工具、作用域过滤、监听器、Slot、RPC 都在 `ctx.effect` 内注册并释放。`apply()` 不阻塞在首次网络或 Git 操作上；耗时操作由服务状态和 UI 异步刷新。

## 4. 插件状态与配置

插件自己只保存**不含访问令牌或密码的元数据**，放在 `dshHomePath('vicissitude-plume')` 指向的 `stateDir`：

```text
stateDir/
  repositories.json        # 仓库配置与最近状态
  credentials.json         # credentialId、显示名、类型、username、host；不含密码/token
  session-bindings.json    # sessionId → { repoId | null, injectMemoryPrompt, injectOverview, updatedAt }
  workspace-defaults.json  # workspaceKey → { repoId | null, updatedAt }（不保存开关）
```

仓库配置至少包含 `repoId`、`name`、`location`、`branch`（语义为**默认分支**，不是唯一可访问分支）、`legacyFingerprintBranch`、`credentialRef?`、`autoPush`、格式版本，以及每仓库的记忆提示词文本 `prompt: { text: string }`（没有 per-repo `enabled` 或固定字符上限；新建预置逐字确认的默认文本；旧 state 缺 `prompt` 或 `text` 非字符串时加载默认文本；旧 round1 `{ enabled, text }` 迁移为只保留 `text`，空文本保留；`repositories.json` 持久化，不写入 Wiki 仓库）。`legacyFingerprintBranch` 在旧 state 迁移时固定为当时的 `branch`，之后修改默认分支也不变；它只用于接受旧版无 branch 指纹。`sync` 保持为默认分支的同步状态（旧状态兼容）；非默认分支的同步状态按分支名保存在 `branchSync: Record<branch, SyncState>`；旧版 `repositories.json` 缺 `branchSync` 时归一化为 `{}`；修改默认分支时旧默认分支状态迁入 `branchSync`，新默认分支从映射接回 `sync`。会话绑定另存两个默认 `true` 的独立开关 `injectMemoryPrompt`、`injectOverview`（持久化到 `session-bindings.json`，旧会话缺字段默认 `true`；`workspace-defaults.json` 只存 `repoId`/时间，不保存开关，新会话不继承非默认开关）。访问令牌或密码通过 DSH 凭据服务写入，或由系统 keychain／Git 凭据助手管理。

`cordis.patch.yml` 只负责挂一个 bundle row 并传入 `stateDir: !!js dshHomePath('vicissitude-plume')`；不把动态仓库列表写成加载期配置。启动时读取状态文件，按版本校验并容忍旧格式迁移。

插件不再保存固定 Git 提交身份：状态文件不读写 `git-identity.json`（遗留文件忽略、不改写），也没有身份字段或 RPC；`git-identity.json` 如由旧版本遗留不视为配置。

## 5. 仓库格式与初始化

每个 Wiki 是独立 Git 仓库：

```text
<repo>/
  llm-wiki.json            # 追踪: {"format":"llm-wiki","version":1}
  .gitignore               # 至少包含 .cache/
  wiki/
    index.md               # 带 pageId 的初始短索引页
    journal/ notes/ topics/… # 之后由作者决定，不设固定分类
  sources/<sourceId>.json
  raw/                     # 可选的不可变来源/快照
  .cache/llm-wiki/         # 不追踪：search.sqlite、catalog、派生日志
  .git/
```

初始化／接入流程：

1. **本地路径**：不存在或为空目录 → `git init -b <默认分支>`；已有仓库 → 检查 HEAD 的 `llm-wiki.json` 和 `wiki/`；未显式配置默认分支时沿用当前分支。
2. **远程地址（实际实现）**：在 `stateDir/repos/<repoId>` 执行 `git init -b <branch>` + `git remote add origin`，用 `git ls-remote`/`ls-remote --symref` 检查远程并推断默认分支（未指定 branch 时识别 master 等，而非硬编码 main），再 `git fetch origin refs/heads/<branch>:refs/remotes/origin/<branch>` 与 `git checkout -B <branch> refs/remotes/origin/<branch>`（不使用 `git clone`）。空远程仓库则创建初始结构后首次 push；已有合法 Wiki 则直接登记；有内容但没有合法格式标记的普通仓库 → `WIKI_REPO_NOT_COMPATIBLE`，不写任何文件。
   判断一个目录是否为独立仓库必须使用 `git rev-parse --show-toplevel` 并确认其等于该目录（按真实路径比较），不能只看 `rev-parse --git-dir` 成功：后一种写法在 `stateDir/repos/<repoId>` 位于另一个 Git 工作树（例如 ElyH 主仓）时会把父仓库当成目标仓库。本地目录初始化同样使用这个判断。
3. 初始化只写 `llm-wiki.json`、`.gitignore`、最小 `wiki/index.md`（合法 frontmatter 与 `kind: index`，正文不是伪造记忆）并生成第一笔 commit。
4. 登记仓库为“待连接／需要认证／已就绪／同步失败”等明确状态；失败的初始化不留下被当成成功的状态。

不自动在已有普通仓库里初始化；不自动覆盖用户改动。若仓库的工作区存在未提交改动，`wiki_read` 仍按目标分支 HEAD 对象读取（默认分支=当前检出分支时亦如此）；写入目标为当前 checked-out 分支时报 `WIKI_WORKTREE_DIRTY`，写入其它非 checked-out 分支不受脏工作区阻塞且不触碰文件。

## 6. Git 与凭据

### 6.1 Git 操作

- 所有 Git 命令走统一子进程适配器：记录仓库、操作、开始时间与退出码；设置超时、可取消；避免在终端 prompt 上无限等待。
- 分支解析统一走 `repo/branches.ts`：`validateBranchName` 用 `git check-ref-format refs/heads/<name>` 校验并拒绝 `-` 开头/`HEAD`/`@`/`refs/` 前缀等；`resolveBranch(manager, repoId, requested?)` 省略时取 `record.branch`，只查 `refs/heads/<branch>`（`git show-ref --verify --hash`），不存在时抛 `WIKI_BRANCH_NOT_FOUND` 并带 `availableBranches`；绝不把任意 rev 当 branch。
- 读取从**目标分支 HEAD 提交**的 Git 对象（`listTree`/`git log <head>`/`readObject`）；不读取当前 worktree 文件，也不隐式用 worktree HEAD 替代目标分支。
- 远端同步（`src/repo/remote-sync.ts`）：`syncRemoteBranch({manager, search}, repoId, branch?, {strict, signal})` 先处理 `pendingReconcile`/`recovery`（必要时 `reconcileBeforeWrite`），再 `git fetch --no-tags origin`；`remoteBranchCommit` 读 `refs/remotes/origin/<branch>`，`isAncestor` 判定：相等 up-to-date；本地是远端祖先 → fast-forward；远端是本地祖先 → 本地领先，保留并记 `pending`（`commitsAhead` 用 `commitsBetween` 计算）；互不为祖先 → 记录 `diverged`/`WIKI_REMOTE_DIVERGED`；fetch 失败 → `WIKI_AUTH_FAILED`/`WIKI_GIT_FAILED`，保留原有本地 ahead 的 `pending`/`commitsAhead`，不得写 `synced`。无 origin → no-op（本地仓库照常）。不写任何供应商 API，URL 仅交给 git。
- fast-forward：checked-out 分支先 `inspectWorktree`（index 必须等于 HEAD 树、无 unstaged、无 untracked；否则 `WIKI_WORKTREE_DIRTY`，不移动 ref、不覆盖文件），持久化 `pendingReconcile {oldHead: localHead, newHead: remoteHead}`，`git update-ref refs/heads/<target> <remoteHead> <localHead>` CAS，成功后用既有 `finishCommitReconcile`（`read-tree -m -u`、清 pending、`search.ensureFresh` 重建该分支缓存、写 recovery 警告）；阻塞时保留 pending/recovery 并记 `WIKI_RECOVERY_CONFLICT`。非 checked-out 分支仅做同样的 update-ref CAS（不写 pending、不 checkout/reset、不触碰 worktree/index），成功后 `search.ensureFresh(repoId, branch)` 重建该分支缓存。`fast-forward` 后由 service/commit 回调 `WikiPromptInjector.refreshAll()` 刷新提示词/总览缓存。`strict: true` 用于 `wiki_commit` 预检、`retrySync` 与 `pullRepo`（失败抛结构化错误；提交预检文案“nothing was committed or overwritten”），`strict: false` 用于每回合首步 pre-step 与 DSH 启动自动同步（返回结果、写状态、不抛给 pre-step/init）。
- 事件触发：`VicissitudePlumeService.init()` 注册 `ctx.on('agent/pre-step', ...)`，仅当 `payload.step === 1` 时取该 Session 当前绑定仓库，在 `withRepoLock(repoId)` 内调用非严格 `syncRemoteBranch(..., undefined)`（默认分支），`changed` 后 `prompt.refreshAll()`，失败只记录并 `emitChange('repo-auto-synced'|'repo-sync-failed')`；任何异常在 `syncSessionRepository` 内吞掉，不阻塞 `next()`。同一回合后续 step 不重复 fetch；无定时器/轮询。DSH 在 pre-step 之前已完成该步 `systemPrompt.assemble()`，所以首步自动同步后的新总览从下一步提示词生效，而该步所有工具读取走最新 HEAD、搜索 `ensureFresh` 看到重建后的缓存，不会 stale。
- DSH 启动自动拉取：`init()` 在工具/门控/prompt 启动完成后赋值 `this.startupSync = this.runStartupSync()` 但不 await，因此插件加载/DSH 启动不等待网络或 Git。`runStartupSync` 读取当前 state 的仓库 ID 列表，按顺序逐仓库在 `withRepoLock` 内以非严格 `syncRemoteBranch` 拉取默认分支一次；每次迭代独立 try/catch，单仓库失败不影响后续仓库；`lifetime.signal` 在 dispose 时中止，删除/无 origin 跳过。成功 `changed` 后 `prompt.refreshAll()`，发 `repo-startup-synced`/`repo-sync-failed`（带 `startup:true`），`startupSync` 总是 resolve，测试/调用方可等待真实启动路径完成；启动不依赖 Session 绑定。
- 手动拉取 `pullRepo(repoId, branch?)`：Host RPC 先 `resolveBranch` 验证本地目标（省略=默认分支），在写锁内严格 `syncRemoteBranch`（不 push/merge/rebase/force）。无论同步成功（含 up-to-date、本地领先、无 origin）还是失败，都随后调用 `search.ensureFresh(repoId, branch)` 确保该分支索引与当前 HEAD 一致；若同步已失败则优先抛出原同步错误（缓存重建仍 best-effort 执行）。成功 `prompt.refreshAll()`、`emitChange('repo-pulled', {repoId, branch})` 并返回 HostSnapshot；失败 catch 中也 `prompt.refreshAll().catch(...)` 后按既有 `fail()` 转换错误。Client `ENDPOINTS.pullRepo` / `api.pullRepo(repoId, signal, branch?)`。设置页 RepoRow 按钮调 `pullRepo(repoId)`（默认分支），复用 `run` 的 busy/notice/error/apply(HostSnapshot) 路径；Wiki 浏览页头部按钮调 `pullRepo(repoId, signal, activeBranch)`，busy 时 disabled/aria-busy 且禁用仓库/分支下拉，成功后重载仓库快照、列表/搜索（保留搜索词/归档开关）、当前页与已加载 lint，失败 `role=alert`。
- 写入：先做提交前远端预检（见下条），再按预检后的目标分支计算父提交（新分支为预检后的默认分支 HEAD），在 `.cache/llm-wiki` 下的临时 index 上 `read-tree <parent>` → `hash-object -w`/`update-index --cacheinfo` → `write-tree` → `commit-tree -p <parent> -F <msg>`。随后对 `refs/heads/<target>` 执行 expected-old `update-ref`：已有分支以读取到的 old head 为 expected，新分支用空 old 值（expected-absent）原子创建，不能覆盖。
- `wiki_commit` 预检：每次在写锁内、读取 HEAD 与计算请求指纹之前：已有目标分支用严格模式 `syncRemoteBranch` 同步该目标分支（省略 branch 即默认分支）；`createBranch:true` 同步默认分支 HEAD 并检查 `remoteBranchCommit(cwd, target)` 不存在（存在则 `WIKI_REMOTE_DIVERGED` 拒绝）；之后才用新 HEAD 做快照/`baseRevision`/幂等回放/`commit-tree`/push。本地领先继续提交；历史分叉、fetch 认证/网络失败、checked-out dirty/untracked 均拒绝且不产生 commit/不覆盖文件（状态已记录）。预检 fast-forward 后通过 `ctx.onRemoteAdvanced` 立即刷新提示词缓存，`service.toolCommit` 无论成功失败收尾都再次 `refreshAll`。
- 只有目标分支正是当前 checked-out 分支时，才在 update-ref 前持久化 `pendingReconcile`，提交后用 `read-tree -m -u <old> <new>` 安全推进工作区/索引并重建该分支缓存；失败只记 recovery，不丢用户修改。目标为其它分支时不 checkout/reset、不碰工作区/索引、不写 `pendingReconcile`/`recovery`，提交后只为该目标分支刷新派生缓存（失败可延迟重建）；当前 worktree 可以 dirty。
- 提交后同步：若配置了远程且 `autoPush`（有远程时默认 true），按目标 branch 执行 `git push origin refs/heads/<target>:refs/heads/<target>`，成功后更新 `refs/remotes/origin/<target>` 为该分支本地 head。push 失败/远程不可达/认证失败不回滚 commit；只把该 branch 的同步状态标为 pending（默认分支写 `sync`，其它写 `branchSync[branch]`）并显示可重试错误。
- push 时遇到远程非快进或目标分支分叉（例如预检后远端又移动）时停止，只把该分支标为 diverged（`WIKI_REMOTE_DIVERGED`）；不自动 merge/rebase，不 force push。保留本地提交与其它分支状态；由用户处理。`retrySync(repoId, branch?)` 先 `resolveBranch` 验证本地 branch，再严格 fetch/安全 fast-forward，最后非强制 push（省略 branch 为默认分支）并刷新提示词缓存；本地仓库无 origin 仍按旧行为报无 origin 错误。
- Git 提交的作者/提交者来自仓库自身的 Git 配置（`user.name` / `user.email`，不再由插件注入固定身份或环境覆盖）；真实调用 Session 写入 commit trailer `Actor-Session:`；幂等键也写 trailer，用于重试找回同一 commit。

### 6.2 凭据模型

`CredentialProfile` 是独立资源：`credentialId`、显示名、类型（HTTPS/SSH）、`username`（HTTPS 必填，SSH 可留空）、**可选 `host`（Git 服务器地址，域名或 https URL 归一化为 hostname[:port]；旧数据缺省 null，可编辑补填）**、宿主凭据引用。多个仓库可以引用同一 `credentialId`，也可以各自引用不同条目。

- HTTPS 优先使用系统 Git 凭据助手（Windows Git Credential Manager、macOS Keychain、Linux 上已配置的 GCM/libsecret 等）。设置页为 HTTPS 凭据提供可选 `host` 输入（域名或 URL，如 github.com），显示 host，并允许新增带 host 的凭据后自动请求系统登录、已有 https+host 条目“系统登录”按钮重试。
- HTTPS username：`CredentialService.create/update` 在 `type=https` 时要求非空 `username`（空或纯空白 → `WIKI_INVALID_INPUT`），SSH 可留空；Client 表单标 `required`/`aria-required`、显示“HTTPS 必填；SSH 可留空。”提示并在空用户名时禁用保存。旧 `CredentialMeta` 的 `username=null` 仍可读/显示，但编辑 HTTPS 重新保存时必须补用户名。
- `loginCredential(credentialId)`：校验 credential 为 HTTPS 且 host 非空（否则结构化失败）；在 `stateDir/git-login` 安全 cwd 执行系统配置的 `git credential fill`（用 `GIT_CEILING_DIRECTORIES` 阻断父仓库发现；不加 `-c credential.helper=`，不使用已存 secret 的 askpass；stdin 为 protocol=https、host、username；覆盖 `GIT_TERMINAL_PROMPT=1` 并设 `GCM_INTERACTIVE=always`；120s 超时）。成功后解析输出 username/password（密码只在内存，不记录/不返回/不回显），经 `CredentialService.setSecret` 存入 DSH 凭据服务并必要时补全 username，返回 `{ok, message, code?, snapshot}`；失败/取消/无 helper/超时保留已创建凭据并返回可读失败结果，Client 自动打开通用 Token 教程。
- 普通 Git 操作仍设 `GIT_TERMINAL_PROMPT=0` 防止等终端输入；允许凭证助手自己的 GUI。认证失败转为明确状态，由 UI 解释下一步。
- SSH 使用系统 ssh-agent/已知 key；不能交互时报告需要配置，不把密码写进配置。
- 设置界面只显示“已配置／未配置”、host 与 secret 状态，不回显访问令牌或密码；日志、错误、仓库配置、remote URL 与快照中都不能出现访问令牌或密码。
- 凭据区提供通用 Token 教程链接（不承诺必然弹窗）：系统登录失败/无 host 时自动打开，也可点击提示链接重开。教程使用通用 Git 托管平台流程：有系统登录或授权窗口时完成授权（可选）；无弹窗时进入账号设置的开发者/访问令牌区域创建有仓库读写权限的 Token，复制只显示一次的 Token，回到本页 HTTPS 凭据填 Git 服务器地址与用户名、点“设置访问令牌”、粘贴并测试连接。

## 7. 会话绑定、继承与工具可用性

### 7.1 状态和算法

`SessionBinding(sessionId) -> repoId | null`，`WorkspaceDefault(workspaceKey) -> repoId | null`。`null` 是合法的“不使用”。

- **新会话**：读取工作区当前默认；不存在则 `null`。把结果写为该 session 的绑定。
- **用户改选择**（创建页或会话内）：写 SessionBinding，并写 WorkspaceDefault，包括 `null`。不修改同工作区的其它 session。
- **工作区键**：优先用 DSH 的工作区标识；缺少时用规范化的 `cwd`。不按标题或项目显示名。
- **改库生效**：在下一模型步骤开始时解析绑定；已开始的步骤一直使用旧 `repoId`。选择更改只切换指针，不迁移旧历史。
- **仓库失效/删除**：绑定值保留，工具报 `WIKI_REPO_UNAVAILABLE`，下拉框显示不可用，不自动改绑别的仓库。

### 7.2 全局注册 + 会话资格过滤

1. 插件挂载时 `ctx.tools.register()` 注册 5 个**普通全局工具**；它们对工具管理插件是可识别、可统一列出的全局工具。
2. 对每个 live Agent（`agent/created` 及启动时已有列表），如果该 session 的绑定为 `null`，在 `agent.ctx.tools.restrict({ deny: [五个 wiki 工具] })` 安装本插件的会话过滤；绑定非 `null` 时释放这个过滤。
3. 不能使用 `agent.ctx.tools.register()` 把 5 个工具作为 agent 自带工具加入——这些属于该作用域自身，不受同作用域 `tools.restrict()`（以及现有工具管理插件的开关）控制。
4. 工具管理插件如果已按自己的规则限制/允许这些全局工具，那些限制照旧存在；本插件只决定“是否具备选库资格”，不提供逐项开关，也不改写工具管理插件的数据。
5. 没有工具管理插件时：会话未选库 → 被本插件过滤掉；选库 → 5 个工具恢复为普通可用全局工具。
6. `dispose` 时释放每个 Agent 的过滤、全局工具注册、监听器和 UI。卸载后再挂载能从 `stateDir` 恢复选择。

### 7.3 记忆提示词与短索引总览注入（DSH systemPrompt）

- `src/prompt.ts` 定义逐字确认的 `DEFAULT_WIKI_MEMORY_PROMPT`、默认值工厂 `defaultRepositoryPrompt()`、旧状态归一化 `normalizeStoredPrompt` 与 RPC 校验 `validateRepositoryPrompt`/`mergeRepositoryPrompt`。每仓库仅保存 `prompt: { text: string }`，**没有 per-repo `enabled`，也不设 `MAX_WIKI_MEMORY_PROMPT_LENGTH` 等固定字符上限**。旧记录缺失/不可用 `prompt` 或 `text` 非字符串 → 默认文本；旧 round1 `{ enabled, text }` 迁移为 `{ text }`（空文本保留，不因关闭状态覆盖用户内容）；`validateRepositoryPrompt` 校验 `{ text: string }`（允许空文本与任意长度），`mergeRepositoryPrompt` 校验 `updateRepo` 的部分 `{ text? }` patch 并在未带 `text` 时保留当前值。
- Host `WikiPromptInjector`（`src/session/prompt-injection.ts`）随服务 `init()` 启动：监听 `agent/created` / `agent/disposed` 并扫描已存在 live Agents；对每个 Agent 在 `agent.ctx.systemPrompt` 作用域内注册两个普通（非 complete）section：`vicissitude-plume:wiki-memory`（order 400）与 `vicissitude-plume:wiki-overview`（order 410，排在记忆提示词之后），均 `interpolate:false`、带独立 replacement/retirement 通知。`name`/`order` 稳定；空文本即撤回，DSH 不渲染空 section。
- 同步 `text` 回调只读取按 sessionId 缓存的 `{ memoryText, overviewText }`；缓存仅在生命周期/配置 RPC/提交、预检、启动或手动拉取 fast-forward 后重算（无轮询）：`attach` 用 `bindings.ensureBinding(sessionId, cwd)` → 仓库记录；`injectMemoryPrompt && record.prompt.text.trim() !== ''` 时 `memoryText = record.prompt.text`；`injectOverview` 时调用 `readWikiOverview(record)`（`src/wiki/overview.ts`）。`setSessionRepo`/`setSessionInjection` 后 `refreshSession`；`setRepoPrompt`/`updateRepo`/`addRepo`/`deleteRepo`、`toolCommit` 成功/失败收尾、`retrySync`、`pullRepo`、DSH 启动自动拉取与 `agent/pre-step` 自动同步 fast-forward 后 `refreshAll`。同一 sessionId 的串行 job 与 Agent 所有权校验避免 dispose/切换竞态。`dispose` 释放所有已注册的两个 section 并清空缓存；Agent 作用域释放也会清理自身注册。
- `readWikiOverview(record)` 直接读取所选仓库默认分支 HEAD：`branchCommit` 解析 `refs/heads/<record.branch>` → `statInTree('wiki/overview.md')` → `readObject` 读取 Git blob → `parsePage`；仅当页面解析成功且 `meta.status === 'active'` 且正文非空白时返回未截断正文，否则返回 `''`；不读取 SQLite、不缓存内容到 state、不自动创建、不限制长度。失败（仓库缺失/分支不存在/读取异常）也返回 `''`，不破坏提示词组装。
- 绑定与开关：`SessionBindings.ensureBinding` 对新会话仅从 `workspace-defaults.json` 继承 `repoId`，两个开关始终初始化为 `true`；`setSessionRepo` 只改 `repoId` 并保留已有开关、同时更新 workspace default 的 `repoId/updatedAt`（不写开关）；`setSessionInjections` 只更新该会话 `bindings[sessionId]` 的两个布尔字段并保留 `repoId`，不触碰 workspace defaults。`service.setSessionInjection` 校验提供的字段为布尔、`setSessionRepo` 返回 PickerSnapshot 含 `injectMemoryPrompt`/`injectOverview`；选库为 `null` 或记录缺失时 `effectiveTexts` 直接返回两段空文本。
- 时机：DSH AgentLoop 在每步 `agent/pre-step` **之前**调用 `systemPrompt.assemble(context)` 求值两个 section 回调并固定该步文本，随后 `agent/pre-step` 监听器 `pinStep` 捕获绑定；`setSessionRepo` 已先写入新绑定并同步刷新缓存，因此下一次步骤组装与同一步骤的 pre-step pin/工具门控使用同一新绑定。已开始步骤保留旧 pin。远端自动同步在每回合首步 `agent/pre-step` 才发生，晚于该步 `assemble()`：所以该步系统提示词可能仍带 fast-forward 前的总览，但同步后立即 `refreshAll`，后续步骤（含同回合下一步）的组装拿到新总览；该步工具读/搜/提交始终基于 fast-forward 后的 HEAD 与重建缓存，不返回 stale 数据。DSH 启动自动拉取和手动 `pullRepo` 在 RPC/启动完成时同步刷新缓存，不存在该一步滞后；启动时即使尚无 live Agent/绑定，也先更新仓库 HEAD/缓存，Agent 之后 attach 读到新总览。提示词更新经 DSH 的 `system-message` 增量/替换通知/退役机制进入模型历史（`replacement`/`retirement` 为英文模型可见通知），不是新的用户消息。DSH 在记录 `compaction/summary` 后，下一次已接纳模型尝试的 `systemUpdates()` 会以同一份活跃 section 捕获生成 `source.reset` 重建头（并清空被压缩遮蔽的系统增量）；本插件使用普通非 complete section 而非一次性注入，因此压缩后系统头仍包含两个 section 的当前文本，后续编辑/提交仍按普通替换更新。

## 8. 页面与数据

### 8.1 Markdown 页面

```markdown
---
pageId: pg_01J...
title: 关于……
kind: topic
aliases: []
status: active
sources: [src_...]
---

正文由作者写；仍是普通 Markdown。
```

- `pageId` 稳定由宿主分配；路径/标题/别名不是身份。`status` 为 `active` 或 `archived`；`kind` 是可选开放标签，不固定分类。`sources` 是可选来源 ID 列表。
- `wiki/index.md` 也是页面。`wiki_history` 用 Git 历史生成版本链；`revision`/`baseRevision` 是文件 blob OID，`changeSetId` 是 commit SHA。
- 正文链接 `[[pg_01J...|显示文字]]` 只按 pageId 解析；链接与反链解析结果写进 `.cache`，不是权威表。
- 来源记录 `sources/<sourceId>.json` 记录定位、内容哈希、采集时间；不可变；原文/快照放 `raw/`。读取来源时按当前调用者权限重新检查。

### 8.2 搜索缓存

每个仓库按分支隔离搜索缓存：默认分支沿用兼容路径 `.cache/llm-wiki/search.sqlite`；其它分支为 `.cache/llm-wiki/branches/<slug>-<sha256(branch) 前 12 位>/search.sqlite`（slug 仅作可读前缀）；均由 `.gitignore` 和 `.git/info/exclude` 排除。实际 schema 只有 `pages`（pageId、path、blob、title、kind、status、aliases、sources、body）、`page_fts`（FTS5 trigram）与 `index_meta(head, built_at, status, pages)`。**v1 未实现** `links` 表、`catalog.json` 与 `log.md`；链接/反链从目标分支 HEAD 按需解析，历史由 Git / `wiki_history` 提供，相关需求已如实修正。

- `SearchService.search/ensureFresh/inspectCache(repoId, branch?, ...)` 均为 branch-aware；先 `resolveBranch`，用该分支 HEAD 计算缓存路径与 freshness。`wiki_commit` 成功后为受影响分支刷新缓存；下一次 `wiki_search` 必须确认该 (branch, head) 缓存，必要时从该分支 HEAD 快照重建；不同 branch 的 `index_meta.head` 与索引互不混用。
- 中文用 FTS5 trigram 或等效分词；短词回退到标题/别名匹配。缓存缺失、损坏或 `index_meta.head != <目标 branch HEAD>` 时从该 branch HEAD 重建；每仓库 `.cache/llm-wiki` 仍只放派生缓存/可删索引。
- 索引重建失败时报告 `index degraded`，绝不把它当作“这个 Wiki 没有记忆”。无向量检索，无跨仓库搜索。

## 9. `wiki_commit` 协议

唯一写入口。模型输入：

```json
{
  "idempotencyKey": "caller-generated-stable-string",
  "operations": [
    { "op": "create", "tempKey": "new-topic", "title": "...", "kind": "topic", "path": "topics/...md", "body": "Markdown...", "sourceRefs": [] },
    { "op": "revise", "pageId": "pg_...", "baseRevision": "<git blob oid>", "body": "...", "sourceRefs": ["src_..."] },
    { "op": "archive", "pageId": "pg_...", "baseRevision": "<git blob oid>" },
    { "op": "restore", "pageId": "pg_...", "baseRevision": "<git blob oid>" },
    { "op": "createSource", "sourceId": "src_...", "record": { "locator": "...", "sha256": "...", "rawPath": "raw/..." }, "rawContent": "原文快照" }
  ],
  "note": "可选"
  ,"branch": "可选目标本地分支；省略=仓库默认分支"
  ,"createBranch": true
}
```

`branch` 可省略（默认分支），也可给任意已存在本地分支。`createBranch: true` 时必须显式给 `branch` 且该 branch 不存在，父提交为默认分支 HEAD；`createBranch` 为 false/省略时绝不自动创建分支。

`operations` 非空且一次最多 200 条（页面操作和 `createSource` 合计）；每页每批最多一个页面操作；修改/归档/恢复要带 `baseRevision`。`create` 的 `tempKey` 只在本次请求内有效，正文可用 `[[~tempKey|label]]` 引用同批新页，宿主生成 pageId 后解析。`kind` 是可选开放标签；`path` 是展示位置、不可逃出仓库。

`createSource` 要求唯一的 `sourceId`（字母/数字开头，可含 `._-`，1-128 字符）和 JSON 对象 `record`，写入 `sources/<sourceId>.json`；如果 `record.rawPath` 是尚不存在的 `raw/` 路径，可在同批传 `rawContent` 写入 UTF-8 原文快照。已有 sourceId 或 raw 路径一律拒绝覆盖；同批页面 `sourceRefs` 可引用同批来源。提交结果增加 `sources: { sourceId, path, revision, rawPath }[]`，幂等重放返回同一列表。

### 9.1 提交算法

1. 解析并校验 schema、调用者 Session、当前绑定仓库、`branch` 类型/名字（`validateBranchName`）与 `createBranch` 布尔；未选仓库直接 `WIKI_NO_REPO_SELECTED`。
2. 取该仓库写锁；列出本地可用分支，确定目标 branch；`createBranch` 缺 branch 报 `WIKI_BRANCH_REQUIRED`。
3. 目标 branch 为当前 checked-out 分支时，先做 `reconcileBeforeWrite`（旧 pending/recovery 照旧处理，冲突拒绝且不改文件；非 checked-out 分支跳过）。
4. **远端预检**（每次必做，无 origin 则 no-op）：已有目标 branch 用严格模式 `syncRemoteBranch(..., targetBranch, {strict:true})`；`createBranch:true` 先严格同步默认分支 HEAD，再确认 `refs/remotes/origin/<target>` 不存在（存在则 `WIKI_REMOTE_DIVERGED` 拒绝，不创建分叉分支）。预检只允许安全 fast-forward；分叉 `WIKI_REMOTE_DIVERGED`、fetch 认证/网络失败 `WIKI_AUTH_FAILED`/`WIKI_GIT_FAILED`、checked-out dirty/untracked `WIKI_WORKTREE_DIRTY`、reconcile 阻塞 `WIKI_RECOVERY_CONFLICT`，任何失败都不产生 commit/不覆盖文件；fast-forward 后立即回调刷新提示词缓存。
5. 计算请求指纹：新提交的请求身份**固定包含目标 branch**（`{operations, note: 归一化 note ?? null, branch}`），并在 commit 写 `Target-Branch: <branch>` trailer。旧版无 branch 指纹（`{operations, note: 归一化 note ?? null}`）的兼容是显式判断：仅当候选 commit 无 `Target-Branch` trailer、存储指纹等于 legacy 公式、且目标 branch 等于 `record.legacyFingerprintBranch` 时接受；不能依赖可变的当前默认分支。未显式给 branch 的旧版请求在默认分支切换后仍从 `record.legacyFingerprintBranch` 的历史找回并按该冻结分支回放 legacy commit，保持升级前后重试行为一致。note 在两种公式里都必须使用与旧代码相同的归一化结果（换行/制表符→空格、trim、slice 500）。查目标分支历史中的 `Idempotency-Key`（含 `createBranch` 成功后的同键重试）：已成功则按 trailer 指纹回放，同键异指纹报错（跨 branch 同键不会重放）。幂等回放也发生在预检之后。
6. 目标 branch 已存在 → 父提交为该分支（预检后）head；不存在且 `createBranch: true` → 默认分支必须存在且目标不能就是默认分支，父提交=预检后默认分支 HEAD；不存在且未创建 → `WIKI_BRANCH_NOT_FOUND`；已存在却 `createBranch: true` → `WIKI_BRANCH_EXISTS`。
7. 按目标父提交快照核对所有 `baseRevision`（blob OID）、路径、别名、来源、链接与归档状态；失败不创建 commit。
8. 为 create 预分配 `pageId`、解析临时链接；临时 Git index 基于父提交写 tree/commit 对象，trailer 含 `Actor-Session:`、`Idempotency-Key:`、`Request-Fingerprint:`、`Target-Branch:`。
9. 用 `update-ref` 对 `refs/heads/<target>` 做 CAS（已有=old head，新建=空 old）。竞争失败时：目标已有分支被并发移动或新分支被并发创建报 `WIKI_REF_CONFLICT`，不覆盖引用。
10. 成功后的收尾：仅 checked-out 目标写/清 `pendingReconcile`、`read-tree -m -u` 安全更新工作区并重建缓存；非 checked-out 目标只刷新该分支缓存，不触碰 worktree/index。触发目标 branch 的 auto push；commit 一旦成功，工作区/缓存/同步失败不能报成提交失败。
11. 响应丢失时同幂等键重试，按目标分支 trailer 找回原 commit；不产生第二次提交。

### 9.2 错误边界

| 条件 | 结果 |
|---|---|
| 任一 `baseRevision` 不一致 | `WIKI_VERSION_CONFLICT`，不创建 commit |
| 同幂等键不同请求指纹 | `WIKI_IDEMPOTENCY_MISMATCH` |
| 未选仓库 / 仓库不可用 | `WIKI_NO_REPO_SELECTED` / `WIKI_REPO_UNAVAILABLE` |
| 工作区有未提交相关修改 | `WIKI_WORKTREE_DIRTY`，不覆盖 |
| 远端有更新且 checked-out 分支 dirty/untracked | fast-forward 拒绝 `WIKI_WORKTREE_DIRTY`，本地 ref/文件不变 |
| 本地与远端历史分叉 | `WIKI_REMOTE_DIVERGED`，不提交、不 merge/rebase/force、不覆盖 |
| fetch 认证/网络失败 | `WIKI_AUTH_FAILED`/`WIKI_GIT_FAILED`，记录状态并拒绝提交；不宣称同步成功 |
| `createBranch` 目标在远端已存在而本地不存在 | `WIKI_REMOTE_DIVERGED`，不创建分叉分支 |
| 每回合首步 `agent/pre-step` 或 DSH 启动自动同步失败/分叉/脏工作区 | 只记录 branch 同步状态与 `recovery`，不抛错阻塞 pre-step/init，启动继续其它仓库；下次 `wiki_commit` 仍按严格预检拒绝 |
| `pullRepo` 分叉/认证/网络失败/dirty | 严格 sync 抛结构化错误且不 push/不覆盖；仍 best-effort `ensureFresh` 当前 HEAD 索引并刷新提示词缓存；UI 显示真实错误 |
| 外部提交使 HEAD 改变 | `WIKI_REF_CONFLICT`，重读后重试 |
| 目标 branch 不存在 | `WIKI_BRANCH_NOT_FOUND`，消息与 details 带 `availableBranches` |
| `createBranch: true` 未显式给 branch | `WIKI_BRANCH_REQUIRED` |
| `createBranch: true` 但目标 branch 已存在 | `WIKI_BRANCH_EXISTS` |
| 非法 branch 名/传入 rev | `WIKI_INVALID_INPUT` |
| 链接/别名/来源错误 | `WIKI_INVALID_LINK` / `WIKI_ALIAS_CONFLICT` / `WIKI_SOURCE_UNAVAILABLE`，整批不提交 |
| Git 仓库不可读 | `WIKI_STORE_UNAVAILABLE` / `WIKI_STORE_CORRUPT` |
| HEAD 已提交但工作区/缓存未同步 | 成功 + recovery 标记，不宣称提交失败 |

## 10. 工具实现要点

- **`wiki_search`**：必需 `query`；可选 `branch`（省略默认分支）、kind、时间、includeArchived、limit。解析目标 branch 后在该 branch HEAD 快照缓存中查询 FTS，返回 `branch`、`head`、稳定 ID、标题、blob revision、摘要与命中原因。不返回整页、不直接作答。
- **`wiki_read`**：`ref`（pageId 或 sourceId）、可选 `branch`（省略默认分支）、`revision`（旧提交/blob）、offset/limit。从目标 branch HEAD 快照或 Git 对象读；返回 `branch`、正文、版本/currentRevision、链接/反链、来源引用；大小有界、可续读。只读。
- **`wiki_commit`**：见第 9 节；可选 `branch`、`createBranch`。不得在工具内直接写文件或 SQLite。
- **`wiki_history`**：按 pageId 与可选 `branch` 在目标分支历史列提交、blob、时间、作者 Session 和 diff 摘要，分页；返回 `branch`；正文读取仍走 `wiki_read`。
- **`wiki_lint`**：可选 `branch`；对目标 branch 结构化检查（`dangling_link`、`missing_source`、`duplicate_alias`、`index_missing`、`fts_missing` 等）加只给阅读的候选；返回 `branch`、`head`、`availableBranches`；不得自动改写。
- 所有工具在步骤开始解析 Session→repo；同一调用只读一个仓库；没有匹配仓库就报错。

## 11. UI 与 RPC

**设置页**（`settings.section`，id `vicissitude-plume`，order 70，label `navMemory`）：仓库列表与状态（默认分支使用 `defaultBranch` 文案/提示；显示 `availableBranches` 列表；另展示每个非默认分支的 `branchSync` 状态/待推送数/最近错误，`pending`/`diverged` 分支提供按其 branch 调用的 `retrySync` 按钮（aria-label `重试同步: branch`），默认分支原有状态与重试 UI 保持不变）；每个仓库卡片动作行有「拉代码并重建索引」按钮（调 `pullRepo(repo.repoId, signal)` 默认分支；`busy==='pull:'+repoId` 时 disabled、aria-busy、显示 pullingRepo + Spinner；`run` 成功应用返回的 HostSnapshot、显示 pullDone notice 并 notifyChanged，失败显示 actionFailed 真实错误并恢复按钮，不 push）；添加仓库向导（本地路径或远程 URL、默认分支、凭据引用、autoPush、测试连接），保存按钮在初始化/提交期间显示保存中/正在初始化并保存、spinner 与状态提示；Git 凭据列表（共享条目，显示 host 与 secret 状态，“系统登录”按钮）与带 host 输入/提示的凭据表单；新增带 host 的 HTTPS 凭据后自动 `loginCredential`（显示正在请求系统登录…，成功刷新快照与成功状态，失败显示可读错误并自动打开通用托管平台 Token 教程）；失败状态、待同步与重试。Settings 不再有“Wiki 浏览”section，也不再有 Git 提交身份区块。 仓库卡片“删除”之后增加“记忆提示词”按钮（英文 `Memory prompt`），通过同一 `ModalDialog` 打开每仓库提示词文本弹窗（多行文本框、恢复默认、保存/取消；无每仓库启用开关、无必填/长度校验；`aria-labelledby` 标题 id `vicissitude-plume-prompt-title`；保存成功后关闭并显示 `memoryPromptSaved`，失败保留输入并在弹窗内显示错误；恢复默认只写回默认文本）。 添加/编辑仓库与添加/编辑凭据的字段统一在共用 `ModalDialog` 弹窗中（`role=dialog`/`aria-modal`/`aria-labelledby`、首字段聚焦、Tab 焦点陷阱、Escape 或遮罩关闭并还原触发按钮焦点、busy 时禁止关闭）；关闭后清空表单状态与测试结果，保存/测试连接 success/error 在弹窗内显示，保存成功关闭弹窗并显示 notice，失败保持弹窗与输入。

**顶部会话选择器（实际实现）**：空白新会话页注册 `conversation.hero.options`（id `vicissitude-plume-repo-picker-hero`，order 35），已有会话标题栏右侧注册 `conversation.session.header.utilities`（id `vicissitude-plume-repo-picker-header`，order 85，位于 Daybreak-Sentinel 群组选择器 order 90 左侧）。DSH 的 `ConversationHeader` 在 blank/`hideChrome` 时不渲染 header utilities，而 `ConversationContent` 只在 blank hero 且有 `sessionId` 时渲染 `conversation.hero.options`，因此两处互补且一个会话只显示一个选择器；不再注册 `conversation.input.left`。两处渲染同一 compact 的图标+文字+下拉 `Menu`（共享 `@deepseek-ai/dsh-client-ui-primitives`：anchor/items/selectedId/onSelect/onClose/portal/compact/minWidthFromAnchor），按钮带 title/aria-label/aria-haspopup/aria-expanded、busy 禁用；默认文案 `noRepo`（不使用 Wiki），菜单含 noRepo、仓库名称与状态/不可用项，失败显示重试。选择调用 `setSessionRepo(sessionId, repoId|null)`，Host 更新绑定和工作区默认并重新协调工具门。已选具体仓库时，通过 `Menu` 的 `children` 在列表最底部渲染两个独立会话级开关（`role=menuitemcheckbox`、`aria-checked`），中文标签精确为「自动注入记忆提示词」「自动注入短索引总览」，英文 `Auto-inject memory prompt` / `Auto-inject short index overview`；选择「不使用 Wiki」时隐藏。切换时分别调用 `api.setSessionInjection(sessionId, { injectMemoryPrompt }|{ injectOverview }, signal)`，菜单保持打开且另一开关不变；保存失败保留显示状态并设置原错误重试按钮；切换仓库保留快照中的开关值。

**只读记忆浏览页（左侧栏 main panel）**：`sidebar.panellist`（id `vicissitude-plume-browser`，order 32，label `navBrowser`，`WikiIcon` 接收 size）与 `main`（同 key）注册，不再作为 `settings.section`。全宽/全高 main 页面，桌面两栏（左侧可滚动/粘性页面与搜索结果列表，右侧阅读区），窄屏单列；首次进入/切换仓库自动加载页面并带 Abort/request id 竞态处理，选中页面显示加载态且旧响应不覆盖新选择；头部仓库选择器旁增加只读“查看分支”下拉（`browserBranch`，列出 RepoView.availableBranches，默认仓库默认分支，不加入会话顶部选库/RepoPicker）；未手动选过分支时跟随配置默认分支变化，显式选过后在其仍可用时保留；切换分支清理旧页面、搜索结果与阅读状态并让所有请求重新带 branch，旧分支响应被 abort/seq 丢弃；目标 branch HEAD 未返回前只显示加载占位、不回退显示 worktree 的旧 HEAD。头部另有「拉代码并重建索引」按钮：使用 `repoId` 与 `activeBranch` 调 `pullRepo(repoId, controller.signal, activeBranch)`；`pullBusyRef` + disabled + `aria-busy` + 禁用仓库/分支下拉防重复点击；成功设置最新 HostSnapshot、显示 pullDone 状态、`notifyChanged()`，再 `loadRepos()`、重载当前 browse/search（沿用 query/includeArchived）、`openPage(selectedPageId)` 重读当前页并 `runLint()`（若已加载过 lint），避免旧 HEAD/旧结果残留；失败 `setFailure({kind:'pull', message})` 显示 role=alert 并可由既有重试按钮重新拉取；拉取流程不 push。正文用共享 `MarkdownText` 安全渲染，技术元数据/差异折叠，lint 放次要折叠区；搜索 Enter/按钮、空 query 回页面列表、含归档 toggle 刷新当前列表/结果；保留旧 revision、续读与历史分页、link/backlink/source 跳转和 lint 结果；除拉取按钮外只读 RPC。

**界面 RPC / 快照契约（多分支）**：`RepoView` 增加 `availableBranches: string[]` 与 `branchSync: Record<branch, SyncState>`（`branch` 仍为默认分支，`sync` 为默认分支同步状态）；`browse` 输入 `{ repoId, includeArchived?, branch? }` 返回 `{ repoId, branch, head, availableBranches, pages }`；`browserSearch` 输入 `{ repoId, branch?, query, ... }` 返回带 `branch`；`browserRead`/`browserHistory` 输入带 `branch?`，返回带 `branch`；`browserLint` 输入 `{ repoId, branch? }` 返回带 `branch/availableBranches`；`retrySync(repoId, branch?)`（Client `retrySync(repoId, signal, branch?)`）按分支重试，缺省默认分支；**`pullRepo(repoId, branch?)`（Client `pullRepo(repoId, signal, branch?)`，`ENDPOINTS.pullRepo='vicissitudePlume/pullRepo'`）拉取/FF 并确保缓存，返回 HostSnapshot，成功 emit `repo-pulled`，失败按 RemoteError 结构化错误透传。`wiki_search`/`wiki_read`/`wiki_history`/`wiki_lint` 返回体都带 `branch`。Client 的 `VicissitudePlumeRemoteError` 保留 `details`（含 `availableBranches`）。**记忆提示词与会话开关 RPC**：`RepoView` 含 `prompt: { text }`（无 `enabled`）；Host `setRepoPrompt({ repoId, prompt })` 校验 `prompt` 为对象且 `text` 为字符串（允许空文本与任意长度，缺少/非法返回 `WIKI_INVALID_INPUT` 且不覆盖），成功 emit `repo-prompt-updated` 并刷新注入缓存；对应 Client `api.setRepoPrompt(repoId, prompt, signal)`/`ENDPOINTS.setRepoPrompt`；`updateRepo` patch 可选 `prompt: { text? }`（未带保留原文本）；`normalizeSnapshot`/`normalizePicker` 用 `normalizeStoredPrompt` 兼容旧 `{enabled,text}`/字符串并补齐缺失默认文本。`PickerSnapshot` 含 `injectMemoryPrompt`、`injectOverview`（旧响应缺省 `true`）；Host `setSessionInjection({ sessionId, injectMemoryPrompt?, injectOverview? })` 校验提供的字段为布尔、仅更新 `session-bindings.json` 对应会话并 `refreshSession`、emit `session-injection-changed`，返回 PickerSnapshot；对应 Client `api.setSessionInjection(sessionId, patch, signal)`/`ENDPOINTS.setSessionInjection`。`workspace-defaults.json` 仍只写 `repoId/updatedAt`。

Client 不直接读仓库或 SQLite，不轮询；数据由 RPC 快照/事件更新。UI 文案中英文齐全；所有 slot、监听器与 RPC 注册在 effect 中。

## 12. 失败、恢复与安全

- 仓库状态机：`uninitialized → needs-auth → ready`、`sync-pending`、`sync-failed`、`unavailable`；每种错误给可操作说明，禁止自动换库。
- 认证失败或凭据缺失：保留本地仓库并提示需要凭据；不把密码/Token 写日志；远程 URL 显示时遮掉账号段。
- Git 仓库损坏：拒绝写并报告；不自动 `reset --hard` 或清理用户文件。缓存损坏：删除 `.cache/llm-wiki` 并从 HEAD 重建。
- 卸载：移除 5 个全局工具、每个 Agent 的 restrict、每个 Agent 作用域的两个 `systemPrompt` section（记忆提示词与短索引总览）、UI slot、RPC 和监听；不删仓库和状态文件（含提示词文本与会话开关）。

## 13. 测试与验收

- 单元：仓库配置校验、凭据引用；空/已有/非法仓库初始化；页面 frontmatter、链接、别名、幂等/冲突、Git 临时 index/commit/update-ref；多分支解析（check-ref-format、默认分支回退、可用分支错误/details、createBranch 原子创建/重复/缺 branch/默认缺失）；绑定解析、工作区继承（含 `null`）、工具过滤算法；按 (branch, head) FTS 缓存隔离与重建；host 归一化与旧数据无 host 兼容。
- 凭据登录：`tests/credential-login.spec.ts` 用临时 `GIT_CONFIG_GLOBAL` + fake `credential.helper`（不触发真实 GCM）验证 `loginCredential` 成功保存 secret、username 补全、快照/状态不泄密、交互 env、失败保留凭据、缺 host/SSH/未知 id 的结构化错误。
- 集成：临时 DSH profile 装载/卸载；没有 ElyH 其它插件时工作；有工具管理插件时其默认关闭/逐项开关不被破坏；两个 Session 绑不同仓库互不干扰；一个 Session 切换仓库从下一 step 生效。
- Git 验收：快进自动 push、push 失败留下本地 commit 并显示 pending、pull 前先 fetch 仅安全 fast-forward、提交前预检、本地领先保留、真正分叉拒绝且不 merge/rebase/force、checked-out dirty/untracked 不覆盖、非 checked-out 分支 fast-forward 不换 worktree；每回合首步 `agent/pre-step`、DSH 启动自动拉取（非阻塞、顺序、坏仓库隔离）、`pullRepo` 与 `retrySync` 安全拉取/缓存重建与提示词/总览刷新；无 origin 与通用非 GitHub URL（insteadOf）可用。
- UI 验收：设置、凭据不回显、新会话与会话顶部选择器、侧栏只读浏览（两栏/自动加载/搜索/竞态/无障碍）、事件刷新无轮询；设置页仓库卡片与 Wiki 浏览页两个「拉代码并重建索引」按钮的 disabled/aria-busy、成功重载与失败真实错误。
- 记忆提示词与总览验收：`tests/prompt.spec.ts` 覆盖默认提示词逐字、旧 state 缺失与 round1 `{enabled,text}` 迁移、`normalizeStoredPrompt` 保留空/长文本、`setRepoPrompt` 持久化重启、`updateRepo` 保留/部分 patch、空文本与超长文本允许、非法类型拒绝且不覆盖、会话双开关默认 true/旧 state 缺省/持久化/仅存 binding 不写 workspace-defaults/切仓库保留；`tests/injection.spec.ts` 用真实 DSH `SystemPrompt`+AgentLoop 覆盖未选库两 section 均无文本且无工具、选库/继承工作区选库的新 Agent 首次组装注入、两个开关独立控制记忆提示词与 Git `wiki/overview.md` 总览、`interpolate:false` 保留 `{{provider}}`、`wiki_commit` 创建/修订/归档/空正文/恢复总览后刷新且 25k+ 字符不截断、总览只读默认分支 HEAD blob（脏工作区不覆盖）、默认分支配置变更后刷新、切换仓库保留开关、置 null 隐藏且不注入、非法开关类型拒绝、pre-step pin 与下一步一致、dispose 清理两个 section 且之后新建 Agent 无残留；另以真实 DSH `SystemPrompt`/`Session` admission 与 `compaction/summary`+`replace`/`reset` 流程验证压缩后两个 section 都在、无重复更新、压缩后修改文本/总览仍生效；Client/UI 覆盖 `setRepoPrompt`/`setSessionInjection` endpoint/参数与归一化、中文/英文 locale、仓库卡片按钮位置与纯文本可访问弹窗（无启用开关，空文本可保存）、焦点陷阱/Escape/焦点还原、恢复默认、busy 与失败保留输入、编辑仓库弹窗不改提示词、顶部菜单双开关显示/隐藏/独立保存/切换仓库保留/保存失败保留原状态并可重试。
- 多分支验收：`tests/branches.spec.ts` 覆盖默认 branch 回退；非 checked-out 分支上 search/read/history/lint/commit 不触碰 worktree 且不丢 dirty；两 branch 缓存/索引不混；branch 不存在列出 availableBranches；createBranch 成功/重放/重复/缺 branch/默认缺失/非法名字；non-checked-out 分支 CAS 与并发创建；per-branch push pending/diverged/重试；默认分支切换后的跨 branch 幂等拒绝与原 branch 显式重放、legacy 无 branch 指纹冻结分支、note 归一化/Target-Branch trailer、toolCommit change 事件。Client/UI 测试覆盖 5 工具 schema branch/createBranch、浏览页“查看分支”下拉与全请求 branch、切分支清理和旧响应保护、默认分支变化跟随/显式选择保留/HEAD 加载占位、Settings 逐分支 branchSync 状态和按 branch retrySync、中文/英文 locale。
- 远端同步验收：`tests/sync.spec.ts` 用两个独立 harness/state 共用裸远程覆盖：真实 DSH `agent/pre-step` 首步自动 fetch+FF 并重建 FTS 与总览缓存（同回合后续 step 不重复 fetch）、网络失败不抛错只记状态、`retrySync` 先 FF 再 push；真实挂载/重启路径的 DSH 启动自动拉取（`service.startupSync` 可等待、顺序仓库、坏远端记录 failed 且不影响好仓库、FTS+overview 刷新）；手动 `pullRepo` 的 up-to-date 重建缺失缓存、changed FF、本地领先保留 pending 且断言裸远程未变（不 push）、分叉拒绝后 HEAD/worktree/缓存仍一致、HTTP 401 fetch 认证失败报 `WIKI_AUTH_FAILED` 且重建缓存、no-origin 成功；未先走事件直接 `wiki_commit` 先预检 FF 再提交（parent=远端新 HEAD、push 成功）；`createBranch` 预检默认 HEAD；真正分叉拒绝且 HEAD/worktree/裸远程可检查；checked-out dirty 与 untracked 分别阻塞 FF 且不覆盖；非 checked-out 分支 ref-only FF、分支缓存重建与定向提交；非 GitHub HTTPS URL 经 `url.*.insteadOf` 映射证明通用 git fetch。
- 完整验收按[需求文档第 9 节](REQUIREMENTS.zh.md#9-验收)的 AC-01 至 AC-14（AC-08 含远端同步，AC-14 含启动/手动拉取与两个按钮）；真实记忆库首次接入另需用户授权。

## 14. 实施顺序（不代表另一个架构）

| 阶段 | 内容 | 出口 |
|---|---|---|
| M0 | 脚手架、状态文件与格式标识、仓库配置模型 | 能创建空仓库、加载状态；不实现功能 |
| M1 | Git 适配器、空/远程仓库初始化、凭据连接测试 | 多仓库接入、初始 commit、失败状态可读 |
| M2 | 会话绑定、工作区继承、全局注册 + 会话过滤、5 个工具读写 | 选库→调用闭环；无库不可用；工具管理可共存 |
| M3 | 搜索缓存重建、lint、只读浏览、自动 push 与同步状态 | AC-05 至 AC-11 通过 |
| M4 | 体验补齐：错误提示、中英 locale、跨平台凭据覆盖 | 可以发首个公开版本 |

## 15. 实现状态与已知边界（2026-12-24）

已按本设计与需求实现 @trisetide/vicissitude-plume（v0.3.0 + v1.1 多分支扩展 + 每仓库记忆提示词文本 + 会话级双开关记忆提示词/Git 短索引总览 + 通用 Git 远端 fast-forward（每回合首步 pre-step、DSH 启动自动拉取、手动 `pullRepo` 与两个「拉代码并重建索引」按钮）+ `wiki_commit` 提交前预检）：每仓库可编辑/恢复默认的 `prompt: {text}` 与每会话独立的 `injectMemoryPrompt`/`injectOverview` 经 DSH `systemPrompt` Agent 作用域两个 section 注入或撤回（旧状态迁移、空/长文本与默认分支 HEAD 总览、dispose 清理）；多仓库配置与共享/独立 Git 凭据、本地/远程初始化与 `llm-wiki.json` 格式校验、自动 push/待同步/分叉停止、会话选库与工作区继承、五个普通全局工具 + 按会话 `tools.restrict` 门控与 step pin、Markdown+Git 权威与按 (branch, head) 隔离的 `.cache/llm-wiki/` FTS5 缓存重建、逐调用可选的 branch、显式 createBranch、按分支 sync 状态与 retrySync、浏览页“查看分支”下拉、只读浏览页、设置页、中英 locale、完整测试与 Client bundle。v0.3.0 新增 `agent/pre-step` 首步事件自动 fetch/仅安全 fast-forward、DSH 启动时非阻塞顺序自动拉取全部已配置仓库默认分支一次（`service.startupSync` 可等待）、`pullRepo(repoId, branch?)` 手动 RPC（只拉取/FF、up-to-date 也强制重建索引、错误仍确保缓存、绝不 push）与设置卡片/Wiki 浏览页两个「拉代码并重建索引」按钮（中英 locale、busy/disabled、成功重载、失败可见）、每次 `wiki_commit` 的远端预检（含 `createBranch` 默认 HEAD）、`retrySync` 先 FF 再 push、`RemoteSync` 状态/错误语义与通用非 GitHub 远端覆盖。v0.2.2 另补齐 `wiki_commit` 的 `createSource` 原子来源/raw 写入、200 条上限说明、`wiki_history` note 与模型侧 `[WIKI_CODE]` 错误前缀；插件已加入 Web profile 的依赖与 bundle 清单。

实现时明确的边界与偏差（完整版见[插件文档](../../plugins/vicissitude-plume.zh.md)）：

- 记忆提示词与短索引总览：每仓库仅保存 `prompt: { text: string }`（无 per-repo `enabled`、无固定字符上限；旧 state 缺失/非法值默认文本，round1 `{enabled,text}` 迁移为文本，空文本保留）；两个会话级开关 `injectMemoryPrompt`/`injectOverview` 默认 `true`，仅存 `session-bindings.json`（不写 workspace-defaults、新会话不继承非默认值）。仅通过每 Agent 的 `ctx.systemPrompt.section` 注册 `vicissitude-plume:wiki-memory`（order 400）与 `vicissitude-plume:wiki-overview`（order 410，位于记忆提示词之后），均 `interpolate:false`；总览直接读取所选仓库默认分支 HEAD 的 active `wiki/overview.md` Git blob 正文（不缓存内容、不自动创建、不截断、无长度上限；缺失/空白/归档为空），`wiki_commit` 成功后与选库、开关、默认分支/配置变更、预检、每回合首步 pre-step、DSH 启动自动拉取或手动 `pullRepo`/`retrySync` fast-forward 后刷新；缓存刷新在 RPC 完成时同步，与下一步 `assemble()`/`agent/pre-step` pin 对齐，无轮询；回合首步 pre-step 自动同步晚于该步组装，因此新总览从下一步提示词生效，但该步工具读/搜/提交已经走新 HEAD 与重建缓存；启动/手动拉取无此滞后；DSH 压缩后按活跃 section 重建两个 section；插件/Agent 释放时清理注册。
- UI 槽位：设置页仅保留 `settings.section` id `vicissitude-plume`（order 70，“Wiki 记忆”）；顶部会话选择器注册 `conversation.hero.options`（order 35）与 `conversation.session.header.utilities`（order 85），不注册 `conversation.input.left`；只读浏览页注册 `sidebar.panellist` 与 `main`（同 id `vicissitude-plume-browser`，sidebar order 32），不再放在 Settings。
- 提交身份：不保存插件级 Git 提交身份（无身份字段/RPC/设置 UI）；commit 使用仓库自身 Git 配置，push 仍使用所选凭据；遗留 `git-identity.json` 忽略且不改写。
- 系统 Git 登录：`host` 是可选 Git 服务器地址；`loginCredential` 通过系统 `git credential fill` 尝试登录（不覆盖 credential.helper、不借已存 secret askpass，允许系统交互），成功保存 secret 与 username；失败/取消/无 helper/超时保留凭据并走教程。真实 GCM/Keychain/libsecret 弹窗尚未人工验收，自动化测试用临时 git config + fake helper 覆盖。
- 仓库 location 不可就地修改（需删除后重新添加）；SSH 仅使用系统 ssh-agent，不保存密码；来源文件 `sources/` 与 `raw/` 既可由用户通过 Git 添加，也可在 v0.2.2 起用 `wiki_commit` 的 `createSource` / `rawContent` 原子创建（写入后不可变，`wiki_commit` 也继续校验/引用已有来源）。
- **FR-INDEX-02 实现修正**：v1 未物化 `log.md`、`catalog.json` 或 `links` 表；链接/反链从 HEAD 按需解析，历史来自 Git / `wiki_history`。
- 安全 reconcile：update-ref 前先持久化 `pendingReconcile`；之后只用 `git read-tree -m -u old new` 更新工作区/索引，绝不 force checkout。存在 recovery/pending 且工作区有用户改动时返回 `WIKI_RECOVERY_CONFLICT`，不覆盖文件；`repairRepo` 可显式重试安全恢复。远端 fast-forward 复用同一 pending + read-tree + cache 重建流程，且 fast-forward 前额外要求 `inspectWorktree` 干净（含 untracked）；checked-out dirty 直接 `WIKI_WORKTREE_DIRTY` 不移动 ref。
- 多分支实现（v1.1）：`src/repo/branches.ts` 统一校验/解析；5 工具 schema 各有可选 `branch`，`wiki_commit` 另有 `createBranch`。读操作按目标 branch HEAD 对象；写操作对 `refs/heads/<target>` CAS；新分支以默认分支 HEAD 为父并用空 old 值原子创建；非 checked-out 目标不写 pendingReconcile、不碰工作区（dirty 也可），只在提交后重建该分支缓存；checked-out 目标沿用原 clean 检查 + pending reconcile。缓存默认分支保留旧路径，其它分支用 `branches/<slug>-<hash>/search.sqlite`；`repo.branchSync` 保存非默认分支同步状态、`repo.sync` 兼容默认分支；`retrySync(repoId, branch?)` 先 fetch/安全 FF 再按分支重试 push；`pullRepo(repoId, branch?)` 对指定本地分支（省略默认）执行相同 fetch/FF 后强制 ensureFresh，不 push。每次 `wiki_commit` 先预检（目标 branch；`createBranch` 为默认 HEAD 并拒绝远端已存在同名分支）；非 checked-out 分支预检失步时只 CAS 本地 ref 并重建该分支缓存，不 checkout、不碰 worktree。设置页卡片显示 availableBranches 与逐分支 branchSync 状态/错误并提供按 branch 重试按钮与「拉代码并重建索引」按钮；Wiki 浏览页按钮针对当前查看分支。`service.toolCommit` 成功（含重放）后 emitChange(`tool-commit`, {repoId, branch, ...})。
- 多分支兼容细节：**所有新提交的幂等指纹固定含目标 branch** 并写 `Target-Branch` trailer，跨 branch 同 key 拒绝而不重放；旧版无 branch 指纹仅按 state 持久化的 `legacyFingerprintBranch`（迁移时冻结、不随默认分支变化）用 legacy 公式接受，无 branch 旧请求在默认切换后仍按该冻结分支回放，且 note 统一归一化；旧 `repositories.json` 无 `branchSync`/`legacyFingerprintBranch` 时归一化为 `{}`/当前 branch；切换默认分支时同步状态在 `sync`/`branchSync` 间迁移不丢失；`WikiError.details`（availableBranches 等）经 RemoteError.details 到 Client 的 `VicissitudePlumeRemoteError.details`。
- 已有合法 Wiki 的 HEAD `.gitignore` 缺少 `.cache/` 且工作区干净时，会自动追加 `.cache/` 并生成只含 `.gitignore` 的提交；脏工作区不改文件，仅用 `.git/info/exclude`。
- 远程分支自动识别（`ls-remote --symref`，回退 main/master/唯一分支）；push 的 diverged 只匹配真实的 non-fast-forward / fetch-first / remote-ahead 文案，文案说明 automatic merge/rebase/force-push disabled 且 fast-forward 在下次提交/重试前自动发生。远端同步只走通用 `git fetch --no-tags origin` + tracking ref 比较，不按托管平台/URL host 分支、不调用供应商 API；四个触发点为每回合首步 `agent/pre-step`、DSH 启动异步 `startupSync`（不阻塞 init、顺序、单仓库异常隔离、lifetime 取消）、两个手动按钮经 `pullRepo`（只拉取/FF、不 push、错误仍确保缓存）、`wiki_commit` 预检（另有 `retrySync` 先拉后推）；失败/分叉/领先状态与 `commitsAhead` 按 branch 记录，fetch 失败不得覆盖本地 ahead pending 为 synced。
- 通过可选 `ctx.inject(['relentlessSword'])` 调用 `registerToolName` 注册 5 个工具中文名（无该插件时不报错）。
- 测试含真实 DSH ToolsService/AgentLoop starter（testkit）集成与真实 Git 仓库/裸远程 `file://`，以及 `tests/sync.spec.ts` 的双独立 clone/state 共同步、真实 `agent/pre-step` 事件派发、DSH 启动真实挂载重拉（`service.startupSync`）、`pullRepo` 的 up-to-date 强制重建/FF/本地领先不 push/分叉与 HTTP 401 认证失败仍确保缓存/无 origin、dirty/untracked 保护、非 checked-out 分支与非 GitHub HTTPS URL（`insteadOf` 改写）覆盖；`tests/client.spec.ts`/`tests/client-ui.spec.ts` 覆盖 `pullRepo` endpoint/参数/中英 locale 及两个「拉代码并重建索引」按钮的 busy/成功重载/失败报错。系统 Git 登录只用临时 `GIT_CONFIG_GLOBAL` + fake `credential.helper` 验证，未对真实 GCM/Keychain/libsecret 弹窗与真实托管远程认证做人工验收；**未做**运行中 GUI 的真实浏览器交互验收、真实进程 kill 注入与万页级压力测试（recovery 用测试钩子模拟崩溃窗口）。本机 Node 22.20 低于声明引擎并给出 `node:sqlite` ExperimentalWarning（测试仍通过）。

`README.md` / `README.en.md` 已更新为实际可用状态，不再标示“规划/尚未实现”。
## 知识图谱实现（2026-12-26 增补）

- Host 新 `src/wiki/graph.ts`：`GraphService.graph(repoId, {branch?, includeArchived?})` 解析分支 HEAD → `loadSnapshot`（复用同一只读快照）→ `buildGraphFromSnapshot`。节点从 `WikiPage.meta` 取 pageId/title/path/kind/status/aliases/sourceCount；边由 `parseLinks` 得到、按 source/target/label 去重、仅保留可见目标，并按无向邻接去重计算 degree/orphan，另记录 in/out 计数与 kinds/stats；边按 source/target/label 确定性排序。`service.ts` 构造 `GraphService` 并新增 `@Remote('browserGraph')`；client API `graph(input, signal)` 映射到 `vicissitudePlume/browserGraph`。未物化 `links` 表或写 SQLite，符合 FR-INDEX-02。
- Client：`src/client/graph-layout.ts`（纯函数）提供 `folderViewLinks`（按目录分组，选最大真实度+路径序锚点，跳过已有真实边的节点对，`aux:true`）、`localSubgraph`（无向 BFS 深度 0–6，UI 限制 1–3）、`computeForceLayout`（确定性螺旋初值+golden-angle，FR 式斥力/引力/中心重力、温度冷却、包围盒缩放至 960×640、带宽 46px；Index hub 仍有最中心初始位置）；`nodeRadius` = 4.4 + 1.3√degree（上限25）；`placeLabels` 按优先级（选中 > 悬停 > 搜索 > 高度数）做贪心包围盒防重叠，标签统一在顶层 `<g class="vicissitude-plume-graph-labels">` 渲染避免被圆点遮挡，预算随缩放增加；`WikiGraph.tsx` 用零依赖 SVG 渲染节点/实线/虚线、类型图例、搜索/孤立/归档/辅助线开关、全局/局部/深度、缩放/平移/适配、悬停/聚焦和点击/键盘打开。`WikiBrowserPage.tsx` 增加 `viewMode` 态与顶部页面/图谱切换；图谱模式隐藏原两列列表/阅读体，改渲染 `WikiGraphView`，点击节点先切回页面模式并 `openPage(pageId)`。
- `DEFAULT_WIKI_MEMORY_PROMPT` 新增「让记忆连成网」段（正文 `[[pageId|label]]` 指引）；`EXPECTED_DEFAULT_PROMPT` 逐字同步。已有仓库的已存 `prompt.text` 不自动覆盖；可通过仓库设置恢复默认或手改来获得这段。
- 测试：新 `tests/graph.spec.ts` 5 项（真实 Git 仓库：链接去重与度数/孤立/kinds、归档排除与包含、feature 分支 HEAD、同目录辅助线与局部子图、布局确定性/边界/半径上限）；`tests/client.spec.ts` 增 browserGraph 端点/参数；`tests/client-ui.spec.ts` 增 4 项 jsdom（切换+拖拽平移不崩溃且 viewBox 更新+节点打开、过滤/搜索/孤立/辅助线/归档/缩放、局部图/选中焦点、失败重试）。全量 `pnpm test` 为 **15 files / 131 tests passed**（`typecheck`/`build`/`bundle` 通过）。另用 Playwright Chromium 对真实 Elysia-Wiki（246 节点、245 真实边、234 同目录辅助线）做了真实浏览器验收：拖拽平移 viewBox 正常变化且无白屏（修复了在 setState updater 内读取已失效 `event.currentTarget` 的问题）、滚轮缩放改为原生非 passive wheel 监听（消除 passive preventDefault 报错）、悬停节点高亮邻居并变暗其余节点、点击节点切回页面视图打开原文、局部图以所选页为布局中心。真实 246 页布局在 Node 类型剥离脚本下约 48ms（245真实边+234辅助边）。

## 子代理共享会话绑定（2026-12-28 增补）

- 背景：DSH 子代理是带 `origin='subagent'`、`parentSession` 的新 Session，独立 `childCtx`；Relentless-Sword 只按原始 sessionId 读写工具管理状态，本插件原先的 `ToolGate` 也按子代理自己的 sessionId 做 `bindings.ensure`，得到空绑定后自行装 deny 掩码，导致子代理看不到 Wiki 工具。工具管理插件的子代理覆盖问题交由独立任务修，这里只改 Wiki 插件。
- `SessionLocator.headerFor()` 统一读取 live Agent、session store、sessionQuery 的 header（补齐可选 `parentSession`/`origin`）；`SessionBindings.effectiveSession()` 仅对 `origin==='subagent'` 的会话沿 `parentSession` 向上追溯（visited 防环，支持多层），根会话才拥有有效绑定。`ensureBinding` 对子代理忽略（包括修复前遗留的）本地绑定并返回根的实时绑定；`setSessionRepo`/`setSessionInjections` 在子代理上调用时写到根绑定，使整棵会话树单一数据源；普通 fork/side 不继承。
- `VicissitudePlumeService.setSessionRepo` 改为 `prompt.refreshAll()` + `gate.reconcileAll()`，`setSessionInjection` 改为 `prompt.refreshAll()`；`ToolGate.reconcileAll()` 逐个 live Agent 重新解析有效绑定并安装/释放自己的标准 `tools.restrict`。子代理创建时 `agent/created` 自动使用继承绑定；根开 → 根及全部子代理可见五个工具并收到继承的记忆提示词/总览，根关 → 整棵会话树释放/重新装 deny 并清空两 section；所有步骤 pin 与工具调用通过同一有效绑定解析仓库。工具管理插件在根或子代理上额外安装的掩码与 Wiki 层取交集，本插件只释放自己的 release。
- 测试：`tests/session.spec.ts` 增「多层子代理继承、遗留子绑定忽略、子代理写回根、普通 fork 不继承、父切换门控」；`tests/integration.spec.ts` 用真实 DSH AgentLoop 创建子代理与孙代理验证工具继承、父关子关→父开子开及外部 `tools.restrict` 掩码叠加；`tests/injection.spec.ts` 增嵌套子代理继承记忆提示词/总览与父开关切换、选库清空/恢复。全量测试为 **15 files / 131 tests**。
