# 渡尘之羽（Vicissitude-Plume）插件开发文档

> 状态：2026-12-22，v1.0 设计定稿；**已实现**（Host + Client；自动化测试/构建通过；真实 GUI/远程认证/进程 kill 注入未验收）。
> 关联：[需求文档](REQUIREMENTS.zh.md) · [插件契约](../../plugins/vicissitude-plume.zh.md) · [插件架构图](diagrams/plugin-architecture.png) · [提交流程图](diagrams/plugin-commit-flow.png)。

## 1. 目标与约束

包名 `@trisetide/vicissitude-plume`，插件 id `vicissitude-plume`，仓库 `dsh-vicissitude-plume`，目录 `vicissitude-plume/`（ElyH 根目录下的独立 git 子模块）。

它是泛用 DSH 插件：一个 Host 服务 + 同包 Web Client，凭 DSH 标准工具注册、会话作用域、凭据、Connection RPC 和 Slot 工作；可单独安装，不依赖 Daybreak-Sentinel、Relentless-Sword、Flawless-Ego 或任何 ElyH 专有服务。实现遵守 [ElyH 插件开发规范](../elyh-plugin-spec.zh.md)：不修改 `dsh/`、一个包、一条 bundle row、所有注册可释放、Client 不直接读文件、不轮询。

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
  ├─ GitManager：init / clone / commit / push / 状态机
  ├─ WikiService：页、来源、提交、历史、lint
  └─ SearchIndex：每仓库一份可重建 SQLite FTS 缓存
        │
        ├─ <仓库 A>/wiki/**.md + sources/ + raw/ + .git/
        ├─ <仓库 B>/wiki/**.md + ...
        └─ <插件状态目录>/repositories.json · bindings · workspace-defaults
```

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
    errors.ts  types.ts  state.ts  service.ts  tools.ts
    repo/                    # manager, init, git, gitRepo, exec, credentials, reconcile
    session/                 # locator, bindings, tool-gate
    wiki/                     # pages, snapshot, search, service, commit
    client/
      index.ts / api.ts / locales.ts / RepoPicker.tsx / WikiIcon.tsx
      SettingsPage.tsx / WikiBrowserPage.tsx
  tests/
    host · repo · wiki · session · recovery · integration · protocol · client · client-ui
```

所有工具、作用域过滤、监听器、Slot、RPC 都在 `ctx.effect` 内注册并释放。`apply()` 不阻塞在首次网络或 Git 操作上；耗时操作由服务状态和 UI 异步刷新。

## 4. 插件状态与配置

插件自己只保存**不含访问令牌或密码的元数据**，放在 `dshHomePath('vicissitude-plume')` 指向的 `stateDir`：

```text
stateDir/
  repositories.json        # 仓库配置与最近状态
  credentials.json         # credentialId、显示名、类型、username、host；不含密码/token
  session-bindings.json    # sessionId → repoId | null
  workspace-defaults.json  # workspaceKey → repoId | null
```

仓库配置至少包含 `repoId`、`name`、`location`、`branch`、`credentialRef?`、`autoPush`、格式版本。远程地址中的账号信息在日志/界面显示前必须脱敏。访问令牌或密码通过 DSH 凭据服务写入，或由系统 keychain／Git 凭据助手管理。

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

1. **本地路径**：不存在或为空目录 → `git init -b <branch>`；已有仓库 → 检查 HEAD 的 `llm-wiki.json` 和 `wiki/`。
2. **远程地址（实际实现）**：在 `stateDir/repos/<repoId>` 执行 `git init -b <branch>` + `git remote add origin`，用 `git ls-remote`/`ls-remote --symref` 检查远程并推断默认分支（未指定 branch 时识别 master 等，而非硬编码 main），再 `git fetch origin refs/heads/<branch>:refs/remotes/origin/<branch>` 与 `git checkout -B <branch> refs/remotes/origin/<branch>`（不使用 `git clone`）。空远程仓库则创建初始结构后首次 push；已有合法 Wiki 则直接登记；有内容但没有合法格式标记的普通仓库 → `WIKI_REPO_NOT_COMPATIBLE`，不写任何文件。
   判断一个目录是否为独立仓库必须使用 `git rev-parse --show-toplevel` 并确认其等于该目录（按真实路径比较），不能只看 `rev-parse --git-dir` 成功：后一种写法在 `stateDir/repos/<repoId>` 位于另一个 Git 工作树（例如 ElyH 主仓）时会把父仓库当成目标仓库。本地目录初始化同样使用这个判断。
3. 初始化只写 `llm-wiki.json`、`.gitignore`、最小 `wiki/index.md`（合法 frontmatter 与 `kind: index`，正文不是伪造记忆）并生成第一笔 commit。
4. 登记仓库为“待连接／需要认证／已就绪／同步失败”等明确状态；失败的初始化不留下被当成成功的状态。

不自动在已有普通仓库里初始化；不自动覆盖用户改动。若仓库的工作区存在未提交改动，`wiki_read` 仍读 HEAD；写入会报 `WIKI_WORKTREE_DIRTY`。

## 6. Git 与凭据

### 6.1 Git 操作

- 所有 Git 命令走统一子进程适配器：记录仓库、操作、开始时间与退出码；设置超时、可取消；避免在终端 prompt 上无限等待。
- 读取从 HEAD 的 Git 对象；写入经临时 index，`hash-object -w` → 新 tree → commit 对象 → `update-ref` 的 expected-old CAS。只切换引用后才同步工作区。
- 提交后同步：若配置了远程且 `autoPush`（有远程时默认 true），按顺序 push。push 失败/远程不可达/认证失败不回滚 commit，不清掉提交；只把 `sync` 状态标为 pending 并显示 `commitsAhead` 与可重试错误。
- 远程非快进或分支分叉时停止，不自动 pull/merge/rebase，不 force push。保留本地提交和状态；由用户处理。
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

每个仓库独立一份 `.cache/llm-wiki/search.sqlite`（由 `.gitignore` 忽略），实际 schema 只有 `pages`（pageId、path、blob、title、kind、status、aliases、sources、body）、`page_fts`（FTS5 trigram）与 `index_meta(head, built_at, status, pages)`。**v1 未实现** `links` 表、`catalog.json` 与 `log.md`；链接/反链从 HEAD 按需解析，历史由 Git / `wiki_history` 提供，相关需求已如实修正。

- `wiki_commit` 成功并切换 HEAD 后，标 dirty 或更新缓存；下一次 `wiki_search` 必须确认对应 HEAD，必要时重建。
- 中文用 FTS5 trigram 或等效分词；短词回退到标题/别名匹配。缓存缺失、损坏或 `index_meta.head != HEAD` 时从 HEAD 重建。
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
    { "op": "restore", "pageId": "pg_...", "baseRevision": "<git blob oid>" }
  ],
  "note": "可选"
}
```

`operations` 非空；每页每批最多一个操作；修改/归档/恢复要带 `baseRevision`。`create` 的 `tempKey` 只在本次请求内有效，正文可用 `[[~tempKey|label]]` 引用同批新页，宿主生成 pageId 后解析。`kind` 是可选开放标签；`path` 是展示位置、不可逃出仓库。

### 9.1 提交算法

1. 解析并校验 schema、调用者 Session、当前绑定的仓库和可见错误；计算请求指纹。
2. 取该仓库写锁；按 `Idempotency-Key` 查 Git 历史：已成功则回放结果，同键异指纹报错。未选仓库直接 `WIKI_NO_REPO_SELECTED`。
3. 确认工作区没有未提交修改；按 HEAD 核对所有 `baseRevision`（blob OID），检查路径、别名、来源、链接与归档状态；失败不创建 commit。
4. 为 create 预分配 `pageId`、解析临时链接；用临时 Git index 基于 HEAD 的新 tree 写对象（`hash-object -w`、commit 对象）；提交信息含 `Actor-Session:`、`Idempotency-Key:` trailer。
5. 用 `update-ref` 以旧 HEAD 为 expected 原子切换。失败的更新不会移动引用；期间外部移动 HEAD 会 CAS 失败，报 `WIKI_REF_CONFLICT`。
6. 成功后检出新 HEAD 到工作区、更新 cache、触发 auto push（若有远程且启用）。commit 一旦成功，工作区或缓存同步失败只记 recovery 状态，不能报成提交失败。
7. 响应丢失时同幂等键重试，按 trailer 找回原 commit；不产生第二次提交。

### 9.2 错误边界

| 条件 | 结果 |
|---|---|
| 任一 `baseRevision` 不一致 | `WIKI_VERSION_CONFLICT`，不创建 commit |
| 同幂等键不同请求指纹 | `WIKI_IDEMPOTENCY_MISMATCH` |
| 未选仓库 / 仓库不可用 | `WIKI_NO_REPO_SELECTED` / `WIKI_REPO_UNAVAILABLE` |
| 工作区有未提交相关修改 | `WIKI_WORKTREE_DIRTY`，不覆盖 |
| 外部提交使 HEAD 改变 | `WIKI_REF_CONFLICT`，重读后重试 |
| 链接/别名/来源错误 | `WIKI_INVALID_LINK` / `WIKI_ALIAS_CONFLICT` / `WIKI_SOURCE_UNAVAILABLE`，整批不提交 |
| Git 仓库不可读 | `WIKI_STORE_UNAVAILABLE` / `WIKI_STORE_CORRUPT` |
| HEAD 已提交但工作区/缓存未同步 | 成功 + recovery 标记，不宣称提交失败 |

## 10. 工具实现要点

- **`wiki_search`**：必需 `query`；可选 kind、时间、includeArchived、limit。限定当前仓库和 HEAD 状态后查询 FTS，返回稳定 ID、标题、blob revision、摘要与命中原因。不返回整页、不直接作答。
- **`wiki_read`**：`ref`（pageId 或 sourceId）、可选 `revision`（旧提交/blob）、offset/limit。从 HEAD 或 Git 对象读；返回正文、版本、链接/反链、来源引用；大小有界、可续读。只读。
- **`wiki_commit`**：见第 9 节。不得在工具内直接写文件或 SQLite。
- **`wiki_history`**：按 pageId 列提交、blob、时间、作者 Session 和 diff 摘要，分页；正文读取仍走 `wiki_read`。
- **`wiki_lint`**：结构化检查（`dangling_link`、`missing_source`、`duplicate_alias`、`index_missing`、`fts_missing` 等）加只给阅读的候选；不得自动改写。
- 所有工具在步骤开始解析 Session→repo；同一调用只读一个仓库；没有匹配仓库就报错。

## 11. UI 与 RPC

**设置页**（`settings.section`，id `vicissitude-plume`，order 70，label `navMemory`）：仓库列表与状态；添加仓库向导（本地路径或远程 URL、分支、凭据引用、autoPush、测试连接），保存按钮在初始化/提交期间显示保存中/正在初始化并保存、spinner 与状态提示；Git 凭据列表（共享条目，显示 host 与 secret 状态，“系统登录”按钮）与带 host 输入/提示的凭据表单；新增带 host 的 HTTPS 凭据后自动 `loginCredential`（显示正在请求系统登录…，成功刷新快照与成功状态，失败显示可读错误并自动打开通用托管平台 Token 教程）；失败状态、待同步与重试。Settings 不再有“Wiki 浏览”section，也不再有 Git 提交身份区块。 添加/编辑仓库与添加/编辑凭据的字段统一在共用 `ModalDialog` 弹窗中（`role=dialog`/`aria-modal`/`aria-labelledby`、首字段聚焦、Tab 焦点陷阱、Escape 或遮罩关闭并还原触发按钮焦点、busy 时禁止关闭）；关闭后清空表单状态与测试结果，保存/测试连接 success/error 在弹窗内显示，保存成功关闭弹窗并显示 notice，失败保持弹窗与输入。

**顶部会话选择器（实际实现）**：空白新会话页注册 `conversation.hero.options`（id `vicissitude-plume-repo-picker-hero`，order 35），已有会话标题栏右侧注册 `conversation.session.header.utilities`（id `vicissitude-plume-repo-picker-header`，order 85，位于 Daybreak-Sentinel 群组选择器 order 90 左侧）。DSH 的 `ConversationHeader` 在 blank/`hideChrome` 时不渲染 header utilities，而 `ConversationContent` 只在 blank hero 且有 `sessionId` 时渲染 `conversation.hero.options`，因此两处互补且一个会话只显示一个选择器；不再注册 `conversation.input.left`。两处渲染同一 compact 的图标+文字+下拉 `Menu`（共享 `@deepseek-ai/dsh-client-ui-primitives`：anchor/items/selectedId/onSelect/onClose/portal/compact/minWidthFromAnchor），按钮带 title/aria-label/aria-haspopup/aria-expanded、busy 禁用；默认文案 `noRepo`（不使用 Wiki），菜单含 noRepo、仓库名称与状态/不可用项，失败显示重试。选择调用 `setSessionRepo(sessionId, repoId|null)`，Host 更新绑定和工作区默认并重新协调工具门。

**只读记忆浏览页（左侧栏 main panel）**：`sidebar.panellist`（id `vicissitude-plume-browser`，order 32，label `navBrowser`，`WikiIcon` 接收 size）与 `main`（同 key）注册，不再作为 `settings.section`。全宽/全高 main 页面，桌面两栏（左侧可滚动/粘性页面与搜索结果列表，右侧阅读区），窄屏单列；首次进入/切换仓库自动加载页面并带 Abort/request id 竞态处理，选中页面显示加载态且旧响应不覆盖新选择；正文用共享 `MarkdownText` 安全渲染，技术元数据/差异折叠，lint 放次要折叠区；搜索 Enter/按钮、空 query 回页面列表、含归档 toggle 刷新当前列表/结果；保留旧 revision、续读与历史分页、link/backlink/source 跳转和 lint 结果；只读 RPC。

Client 不直接读仓库或 SQLite，不轮询；数据由 RPC 快照/事件更新。UI 文案中英文齐全；所有 slot、监听器与 RPC 注册在 effect 中。

## 12. 失败、恢复与安全

- 仓库状态机：`uninitialized → needs-auth → ready`、`sync-pending`、`sync-failed`、`unavailable`；每种错误给可操作说明，禁止自动换库。
- 认证失败或凭据缺失：保留本地仓库并提示需要凭据；不把密码/Token 写日志；远程 URL 显示时遮掉账号段。
- Git 仓库损坏：拒绝写并报告；不自动 `reset --hard` 或清理用户文件。缓存损坏：删除 `.cache/llm-wiki` 并从 HEAD 重建。
- 卸载：移除 5 个全局工具、每个 Agent 的 restrict、UI slot、RPC 和监听；不删仓库和状态文件。

## 13. 测试与验收

- 单元：仓库配置校验、凭据引用；空/已有/非法仓库初始化；页面 frontmatter、链接、别名、幂等/冲突、Git 临时 index/commit/update-ref；绑定解析、工作区继承（含 `null`）、工具过滤算法；FTS 重建；host 归一化与旧数据无 host 兼容。
- 凭据登录：`tests/credential-login.spec.ts` 用临时 `GIT_CONFIG_GLOBAL` + fake `credential.helper`（不触发真实 GCM）验证 `loginCredential` 成功保存 secret、username 补全、快照/状态不泄密、交互 env、失败保留凭据、缺 host/SSH/未知 id 的结构化错误。
- 集成：临时 DSH profile 装载/卸载；没有 ElyH 其它插件时工作；有工具管理插件时其默认关闭/逐项开关不被破坏；两个 Session 绑不同仓库互不干扰；一个 Session 切换仓库从下一 step 生效。
- Git 验收：快进自动 push、push 失败留下本地 commit 并显示 pending、远端分叉不 force。
- UI 验收：设置、凭据不回显、新会话与会话顶部选择器、侧栏只读浏览（两栏/自动加载/搜索/竞态/无障碍）、事件刷新无轮询。
- 完整验收按[需求文档第 9 节](REQUIREMENTS.zh.md#9-验收)的 AC-01 至 AC-11；真实记忆库首次接入另需用户授权。

## 14. 实施顺序（不代表另一个架构）

| 阶段 | 内容 | 出口 |
|---|---|---|
| M0 | 脚手架、状态文件与格式标识、仓库配置模型 | 能创建空仓库、加载状态；不实现功能 |
| M1 | Git 适配器、空/远程仓库初始化、凭据连接测试 | 多仓库接入、初始 commit、失败状态可读 |
| M2 | 会话绑定、工作区继承、全局注册 + 会话过滤、5 个工具读写 | 选库→调用闭环；无库不可用；工具管理可共存 |
| M3 | 搜索缓存重建、lint、只读浏览、自动 push 与同步状态 | AC-05 至 AC-11 通过 |
| M4 | 体验补齐：错误提示、中英 locale、跨平台凭据覆盖 | 可以发首个公开版本 |

## 15. 实现状态与已知边界（2026-12-22）

已按本设计与需求实现 @trisetide/vicissitude-plume（v0.2.0）：多仓库配置与共享/独立 Git 凭据、本地/远程初始化与 `llm-wiki.json` 格式校验、自动 push/待同步/分叉停止、会话选库与工作区继承、五个普通全局工具 + 按会话 `tools.restrict` 门控与 step pin、Markdown+Git 权威与每仓库 `.cache/llm-wiki/search.sqlite` FTS5 缓存重建、只读浏览页、设置页、中英 locale、完整测试与 Client bundle。插件已加入 Web profile 的依赖与 bundle 清单。

实现时明确的边界与偏差（完整版见[插件文档](../../plugins/vicissitude-plume.zh.md)）：

- UI 槽位：设置页仅保留 `settings.section` id `vicissitude-plume`（order 70，“Wiki 记忆”）；顶部会话选择器注册 `conversation.hero.options`（order 35）与 `conversation.session.header.utilities`（order 85），不注册 `conversation.input.left`；只读浏览页注册 `sidebar.panellist` 与 `main`（同 id `vicissitude-plume-browser`，sidebar order 32），不再放在 Settings。
- 提交身份：不保存插件级 Git 提交身份（无身份字段/RPC/设置 UI）；commit 使用仓库自身 Git 配置，push 仍使用所选凭据；遗留 `git-identity.json` 忽略且不改写。
- 系统 Git 登录：`host` 是可选 Git 服务器地址；`loginCredential` 通过系统 `git credential fill` 尝试登录（不覆盖 credential.helper、不借已存 secret askpass，允许系统交互），成功保存 secret 与 username；失败/取消/无 helper/超时保留凭据并走教程。真实 GCM/Keychain/libsecret 弹窗尚未人工验收，自动化测试用临时 git config + fake helper 覆盖。
- 仓库 location 不可就地修改（需删除后重新添加）；SSH 仅使用系统 ssh-agent，不保存密码；来源文件 `sources/` 与 `raw/` 由用户通过 Git 添加（`wiki_commit` 只校验/引用）。
- **FR-INDEX-02 实现修正**：v1 未物化 `log.md`、`catalog.json` 或 `links` 表；链接/反链从 HEAD 按需解析，历史来自 Git / `wiki_history`。
- 安全 reconcile：update-ref 前先持久化 `pendingReconcile`；之后只用 `git read-tree -m -u old new` 更新工作区/索引，绝不 force checkout。存在 recovery/pending 且工作区有用户改动时返回 `WIKI_RECOVERY_CONFLICT`，不覆盖文件；`repairRepo` 可显式重试安全恢复。
- 已有合法 Wiki 的 HEAD `.gitignore` 缺少 `.cache/` 且工作区干净时，会自动追加 `.cache/` 并生成只含 `.gitignore` 的提交；脏工作区不改文件，仅用 `.git/info/exclude`。
- 远程分支自动识别（`ls-remote --symref`，回退 main/master/唯一分支）；push 的 diverged 只匹配真实的 non-fast-forward / fetch-first / remote-ahead 文案。
- 通过可选 `ctx.inject(['relentlessSword'])` 调用 `registerToolName` 注册 5 个工具中文名（无该插件时不报错）。
- 测试含真实 DSH ToolsService/AgentLoop starter（testkit）集成与真实 Git 仓库/裸远程 `file://`；系统 Git 登录只用临时 `GIT_CONFIG_GLOBAL` + fake `credential.helper` 验证，未对真实 GCM/Keychain/libsecret 弹窗与真实托管远程认证做人工验收；**未做**运行中 GUI 的真实浏览器交互验收、真实进程 kill 注入与万页级压力测试（recovery 用测试钩子模拟崩溃窗口）。本机 Node 22.20 低于声明引擎并给出 `node:sqlite` ExperimentalWarning（测试仍通过）。

`README.md` / `README.en.md` 已更新为实际可用状态，不再标示“规划/尚未实现”。
