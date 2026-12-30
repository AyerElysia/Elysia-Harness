# ElyH 插件开发规范（v3.4）

> 状态：2026-12-29（v3.4：新增所有未来插件的 GitHub Actions 发布接入要求）。旧版 `capability-core` / `capability-host` / 全局工具开关方案已废弃；旧代码已归档到
> `archive/_archive-elysium-v1/`，只作为迁移参考。
>
> 本文是今后 根目录下各插件包的模板与验收基线。与本文冲突时，以本文为准。
> 架构总览见 [ElyH 扩展能力架构](../architecture.md)，组件展开见
> [ElyH 扩展组件架构](elyh-plugin-architecture.zh.md)，旧实现拆分见
> [旧实现迁移映射](elyh-legacy-migration.zh.md)，每插件文档见
> [插件文档索引](../plugins/README.md)。
>
> 原则：**插件独立运行；一个插件一个包；Host 与强相关 Client 不拆包；扩展插件只提供 Tool 或 Event 扩展点；编排插件负责工具面与门禁；不引入插件级全局开关。**
>
> 不存在“主意识插件”“潜意识插件”“记忆插件”这种按主体命名的插件类型。旧包中的这些概念必须拆成 Tool Provider、Event Adapter、Service 或 UI。

## 1. 适用范围

适用于本仓库新增或重构的根目录插件包，不适用于 `dsh/dsh-0.4.0-rc.1/` 内的上游包。

一个插件至少满足：

- 能在 profile 中单独添加、单独移除；
- 移除后不留下工具、事件 kind、槽位、监听器、定时器或写文件句柄；
- 有自己的测试，覆盖挂载与卸载；
- **可发布性与新插件同样强制**：仓库根有 `.github/workflows/publish.yml`（由标准模板 [`elyh-plugin-publish.workflow.yml`](elyh-plugin-publish.workflow.yml) 复制，包含完整质量门与 `pnpm publish`），并在首次发布前给插件仓库配置 Actions secret `NPM_TOKEN`；没有这些不算具备发布条件。所有 ElyH 插件（现有与今后新建）的统一发布流程见根 [`AGENTS.md`](../../AGENTS.md) 的 Releasing any ElyH plugin to npm 与 §3.1；
- 在 [`docs/plugins/`](../plugins/README.md) 有独立文档，写清它提供什么、挂到哪里、权限、失败行为和状态位置；
- 如果支持 standalone，还必须写清 manager、manage 开关和切换失败行为。

插件只按扩展点分类：

| 扩展点 | 说明 |
|---|---|
| Tool Provider | 注册模型可调用的工具 |
| Event Adapter | 接外部事件或监听宿主事件；可以发布上下文或触发 turn |
| Service / Transport | 为 Tool/Event 提供发送、TTS、ASR、存储、索引等底层能力 |
| Policy / Gate | 控制工具可见性、执行、确认、压缩策略 |
| UI | 面板、页面、侧栏、检查器 |
| Orchestration | 工具面、Daybreak Sentinel、预设组合 |

一个包可以同时提供多项，但 README 和测试必须按扩展点写清边界。不要用“某个主体”的插件名掩盖它实际提供的工具或事件。

## 2. 包的形状

| 类型 | 是否允许 | 结构 |
|---|---|---|
| Host-only | 允许 | `src/index.ts`，无 `dsh.client` |
| Host + Web 页面，强相关 | **默认** | 同一包内 `src/index.ts` + `src/client/*`；`package.json` 同时声明 `dsh.client` 与 `dsh.bundle` |
| 把一个插件的 Host 和 Client 拆成两个包 | 禁止 | 会造成安装、卸载、版本、依赖分裂 |
| 独立共享核心包 | 当前目标下不需要 | 新架构不再引入 `capability-core` 这类第三方共享状态包 |

规则：

- 本插件自己的 Host 状态与自己的 Web 页面，必须同包。
- 不要为了“以后可能复用”提前拆包；出现第二个真正独立的消费者时再评估。
- `relentless-sword` 是一个完整的 Host + Client 编排插件，不是外部 core 的消费者。

### 2.1 Elysium 主题插件命名

主题插件使用统一身份格式：

```text
显示名：Elysium/<Character>-<Signet>
包名：@trisetide/<character>-<signet>
插件 id：<character>-<signet>
目录：<character>-<signet>/（父仓库根目录；独立 git 子模块）
```

示例：

| 显示名 | 包名 / 插件 id | 目录 | 职责 |
|---|---|---|---|
| **Elysium/Relentless-Sword** | `@trisetide/relentless-sword` / `relentless-sword` | `relentless-sword/` | 工具面 / 门禁 |
| **Elysium/Daybreak-Sentinel** | `@trisetide/daybreak-sentinel` / `daybreak-sentinel` | `daybreak-sentinel/` | 上下文事件 / 时间 / 自定义事件 / Session 工具 / 会话群组 |
| **Elysium/Flawless-Ego** | `@trisetide/flawless-ego` / `flawless-ego` | `flawless-ego/` | 预设管理 |
| **Elysium/Hoarding-Calico** | `@trisetide/hoarding-calico` / `hoarding-calico` | `hoarding-calico/` | 飞书 / KOOK / QQ(NapCat) 入站与回复 |
| **Elysium/Trickster-Contraption** | `@trisetide/trickster-contraption` / `trickster-contraption` | `trickster-contraption/` | Ayla CLI 接入 / MCP / 设置页 |
| **Elysium/Vicissitude-Plume** | `@trisetide/vicissitude-plume` / `vicissitude-plume` | `vicissitude-plume/` | 多仓库 LLM Wiki：顶部会话选库 / 5 个模型工具 / 侧栏只读浏览 |

规则的边界：

- 显示名使用角色与刻印的品牌写法；包名和 id 使用小写、连字符。
- npm 作用域是 `@trisetide`（发布账号），产品显示名仍是 `Elysium/<Character>-<Signet>`；两者不要混用。
- 官方英文拼写可以与显示名不同：Relentless Sword、Flawless Ego；显示名由产品决定。
- 主题命名只用于 Elysium 系列；普通功能插件仍可使用功能性名字。
- 同一插件不能在文档、包名、插件 id 之间混用旧名字。

预设管理插件也按主题命名：

```text
显示名：Elysium/Flawless-Ego
中文名：无瑕之人
包名：@trisetide/flawless-ego
插件 id：flawless-ego
目录：flawless-ego/
```

它保留预设管理职责，但**不再提供“为模型全局注入预设管理工具”开关**。

### 2.2 管理插件与 standalone 模式

支持 standalone 的源插件必须声明一个可选的 manager 服务：

```text
managedBy: 'daybreakSentinel'        // 示例
```

#### manager 不存在

```text
强制 standalone
不显示 manage 开关
插件自己保存订阅、队列、注入
```

#### manager 已挂载

```text
显示 manage 开关
默认关 = standalone
打开 = managed
```

#### manager 消失

```text
managed 不自动切 standalone
源插件进入 unavailable / paused
保留事件定义和状态
明确报错，等 manager 回来或用户手动切 standalone
```

禁止自动 fallback，也禁止 manager 回来时自动把 standalone 改成 managed。

#### 开关显示条件

- 只有声明了 manager 的源插件才有 manage 开关；
- 只有 manager 服务实际可用时才显示；
- Client 通过 Host 快照的 `managerAvailable` / `mode` 渲染，不能靠包是否安装猜测；
- manager 插件自身不显示 manage 开关。

#### managed 与 standalone 的职责

```text
standalone:
  源插件保存订阅、队列、注入和本地状态

managed:
  源插件只负责触发和发布
  manager 保存订阅、队列、注入和日志
```

两种模式必须互斥。不要出现同一事件被源插件和 manager 各投递一次。

### 2.3 每插件文档

每个插件在 [`docs/plugins/`](../plugins/README.md) 有一份独立文档，至少覆盖：

```text
身份与状态
职责与非职责
包内结构
事件 / 触发器
工具与 RPC
standalone / managed
状态与持久化
权限、隐私、安全
生命周期、失败与恢复
测试与验收
边界与迁移
```

“规划”“当前启用”“归档”必须与实际代码状态一致。不能把未实现的能力写成已经可用。

每个插件 README 使用统一章节顺序：这个插件是什么 / 用途 / 优势 / 功能 / 环境要求 / 安装 / 配置 / 使用 / 数据与权限 / 开发 / English / License；`README.en.md` 按 What this plugin is / Use cases / Advantages / Features / Requirements / Installation / Configuration / Usage / Data and permissions / Development / 中文 / License 对应。

## 3. 目录模板

```text
<name>/（父仓库根目录；独立 git 子模块）
  .github/workflows/publish.yml  # 统一 GitHub Actions 发布工作流（新插件必须，复制标准模板）
  package.json
  cordis.patch.yml
  README.md
  README.en.md
  tsconfig.json
  tsconfig.build.json
  tsdown.config.ts          # 仅当有 dsh.client
  build/                    # vendored 客户端打包预设（有 dsh.client 时）
  vitest.config.ts
  src/
    index.ts                # Host 入口：name / inject / Config / apply
    ...
    client/                 # 仅当有 Web 页面
      index.ts
      api.ts
      locales.ts
      *.tsx
      *.module.css
  tests/
    host.spec.ts
    client-*.spec.ts        # 仅当有 Web 页面
```

约定：

- `src/index.ts` 是 Host 的唯一入口；不要从 `src/client` 反向 import Host 内部实现。
- Client 只通过 Connection RPC / Remote 访问 Host，不直接读写 Host 状态文件。
- `cordis.patch.yml` 只放一个 bundle row。
- `lib/` 与 `pnpm-lock.yaml` 提交，保证 GitHub 安装和可复现构建；`node_modules/` 不提交。`lib/client.js` 由 `bundle` 生成后再提交。
- 每个 `<name>/` 是独立仓库的子模块；父仓库只记录 `.gitmodules` 与 gitlink，不复制插件源码。
- 每个插件仓库（现有与今后新建）都必须有 `.github/workflows/publish.yml`；新插件从 [`elyh-plugin-publish.workflow.yml`](elyh-plugin-publish.workflow.yml) 原样复制并按自身是否有 client / 多包能力微调，禁止缺省。

### 3.1 独立仓库、子模块与发布

每个插件是独立仓库，父仓库只用 git submodule 钉住一个提交：

```sh
# 首次
git submodule add <plugin-repo-url> <name>

# 父仓库检出
git submodule update --init --recursive

# 升级指针
cd <name> && git fetch && git checkout <tag-or-commit> && cd ..
git add <name> && git commit -m "chore(submodule): <name> -> <commit>"
```

版本、依赖锁、`lib/` 构建产物和 npm 发布都在插件仓库内完成。**ElyH 所有插件（含今后每个新建插件）的发布只走 GitHub Actions**，详见根 [`AGENTS.md`](../../AGENTS.md) 的 “Releasing any ElyH plugin to npm”；本节是新建插件的接入规范。

### 新插件首次发布前必须做的一次性接入

1. **加入统一 publish workflow**：将父仓库标准模板 [`elyh-plugin-publish.workflow.yml`](elyh-plugin-publish.workflow.yml) 复制到新插件仓库的 `<name>/.github/workflows/publish.yml`。模板包含 `workflow_dispatch` 和 `release: published` 触发、`environment: npm-publish`、pnpm `11.28.5`、Node `24.22.3`（须与 `package.json` 的 `engines.node` 对齐）、`pnpm install --frozen-lockfile` → `pnpm run typecheck` → `pnpm test` → `pnpm run build` → `pnpm run bundle` → 配置 `NPM_TOKEN` 回退 → `pnpm publish --access public --no-git-checks`。没有 client 的 Host-only 插件按模板去掉 `pnpm run bundle`；有额外平台包的插件（如 `trickster-contraption`）在同一 workflow 里扩展构建和依次发布并逐个等待，不得手工分包发布。
2. **配置新仓库的 Actions secret `NPM_TOKEN`（一次）**：在 GitHub Actions repository secrets 中设置（或经有权限的 `gh secret set` 注入）；值不得写入文件、聊天或日志。当前 TriSeTide 没有可继承的组织级 `NPM_TOKEN`（组织级查询返回 404），所以新仓库首次发布前都要配置一次自己的 repository secret；现有六个插件仓库已全部配置。OIDC/Trusted Publishing（`id-token: write`）可在以后配置，当前未接通，workflow 的实际有效凭据是 `NPM_TOKEN` 回退。
3. **本地验证并推送**：`pnpm install --frozen-lockfile`、`pnpm run typecheck`、`pnpm test`、`pnpm run build`、`pnpm run bundle`（有 client）通过；把 `lib/`、`package.json`、`.github/workflows/publish.yml` 等提交并推送到插件独立仓库的 `main`。

### 每次发布（现有插件与新插件相同）

```sh
cd <name>
gh workflow run publish.yml -R TriSeTide/dsh-<name>   # 一次只触发一个仓库
gh run view <run-id> -R TriSeTide/dsh-<name>         # 等运行绿色；dispatch 成功不等于 publish 成功
npm view @trisetide/<name> dist-tags --json --prefer-online   # 确认 latest 已到新版本
```

禁止常规使用本地 `npm publish`、`npm login`、npmjs 网页临时令牌或 `Confirm Password to Continue`。同一时间只允许一个插件仓库的发布在途；必须等 npm `latest` 确认可见后再升/发下一个插件。若 npm 报账号暂时 suspended / risk control / E403，所有仓库立即停止触发，等用户明确确认解封后再只触发一次。发布只在用户明确要求时进行。
父仓库不发布 npm 包，只钉住可运行的提交。消费者可以钉不同提交；版本或 DSH 兼容性不满足时由插件在启动时显式报错，不静默降级。

## 4. package.json

```json
{
  "name": "@trisetide/<name>",
  "version": "0.1.0",
  "publishConfig": {
    "access": "public"
  },
  "license": "MIT",
  "type": "module",
  "main": "./lib/index.js",
  "types": "./lib/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/index.d.ts",
      "default": "./lib/index.js"
    },
    "./client": {
      "types": "./src/client/index.ts",
      "default": "./lib/client.js"
    },
    "./src/*": "./src/*",
    "./package.json": "./package.json",
    "./cordis.patch.yml": "./cordis.patch.yml"
  },
  "files": [
    "lib/**/*.js",
    "lib/**/*.d.ts",
    "lib/**/*.map",
    "src/**/*.ts",
    "src/**/*.tsx",
    "src/**/*.css",
    "cordis.patch.yml",
    "README.md",
    "README.en.md"
  ],
  "engines": {
    "dsh": "^0.4.0-rc.1",
    "node": "^24.22.3 || >=26.13.1"
  },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "bundle": "tsdown",
    "test": "vitest run --maxWorkers=1 --no-file-parallelism",
    "typecheck": "tsc --noEmit"
  },
  "peerDependencies": {
    "@deepseek-ai/dsh": "^0.4.0-rc.1"
  },
  "devDependencies": {
    "@deepseek-ai/dsh": "0.4.0-rc.1"
  },
  "dsh": {
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-client-connection",
        "@deepseek-ai/dsh-client-locale",
        "@deepseek-ai/dsh-client-ui-layout",
        "@deepseek-ai/dsh-client-ui-sidebar",
        "@deepseek-ai/dsh-client-ui-slots"
      ]
    },
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  }
}
```

规则：

- 没有 Web 页面时删除 `exports["./client"]`、客户端 `files`、`dsh.client` 和 `tsdown.config.ts`。
- `peerDependencies` 只列真正需要的运行时服务，每个 `@deepseek-ai/dsh-*` 用 `^0.4.0-rc.1`；`devDependencies` 用精确 `0.4.0-rc.1`，不写 `link:` 或 `workspace:`。
- `@deepseek-ai/cordis` 用 `^4.3.0`，`@deepseek-ai/schemastery` 用 `^3.21.0`；peer 与 dev 使用同一版本线。
- `engines.dsh` 必填，声明插件兼容的 DSH 版本线；`engines.node` 与仓库基线一致。
- 不再声明 `capability-core` 或 `capability-panel` 依赖。
- 工具插件不安装编排插件也能运行；编排插件只是可选的会话管理层。

## 5. cordis.patch.yml

```yaml
# <name>: one bundle row owns Host and (optional) browser half.
- insert:
    - id: elysia-<name>
      name: '@trisetide/<name>'
      config:
        stateDir: !!js dshHomePath('<name>')
```

规则：

- row id 使用 `elysia-<name>`，与包名对应。
- 有持久状态才传 `stateDir`；状态目录必须在 harness home 下，通过 `dshHomePath()` 生成。
- **不再有 `global` 配置项，也没有插件级全局开关。**
- 一个 bundle 只插一行；Client 由同包的 `dsh.client` 自动进入浏览器 roster。
- profile 的 `dependencies` 与 `dsh.profile.bundles` 各加一次，移除时两处一起删。

## 6. 工具插件规范

### 6.1 正常注册，不做开关

工具插件就是普通工具插件：

```ts
export const name = 'elysia-<name>'
export const inject = ['tools']

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.tools.register(defineTool({
    name: '<domain>_<action>',
    description: 'One sentence the model can act on.',
    parameters: {},
    async execute(args, exec) {
      exec.signal.throwIfAborted()
    },
  })), 'elysia-<name>.tool')
}
```

规则：

- 工具插件**不提供** `global` 配置，不提供“为模型全局注入……”开关，不读写全局工具状态。
- 不做“注册/注销”式开关；工具在插件挂载时注册，在卸载时 dispose。
- 不依赖编排插件也能工作；编排插件不在时，工具就是正常全局工具。
- 不把工具注册到 `relentless-sword` 的 catalog；编排插件只“拉取”实际工具，不接收工具推送。
- 同一个工具名只能有一条注册路径。

### 6.2 作用域

| 方式 | 适用 | Relentless-Sword 行为 |
|---|---|---|
| 全局 `ctx.tools.register()` | 普通工具；所有普通会话可见 | 可由会话 enabled set / `tools.restrict()` 控制 |
| 官方预设静态工具 | 预设行注册的工具 | `origin: static`、`locked: true`，不可关闭 |
| 自定义预设静态工具 | 自定义预设行注册的同名工具 | 不重复注册；执行前按 session enabled set 门禁 |
| Relentless-Sword 挂载的扩展工具 | 会话需要时才挂载的工具套件 | 声明保持稳定；未启用执行返回 `UNKNOWN_TOOL` |
| 预设 / Agent 行内注册的非特殊工具 | 只属于该预设或 Agent 的工具 | Relentless-Sword 默认只展示；没有执行门禁时不承诺可关闭 |

如果需要“只在某个预设出现”，就在该预设行挂载工具，不要做插件级开关。

### 6.3 稳定声明与禁用语义

工具从 schema 中消失会让模型改用别的工具，因此扩展工具在会话内必须保留稳定声明：

```text
已启用 → 正常执行
未启用 → schema 仍在，执行 UNKNOWN_TOOL
```

实现边界：

- 全局工具由 `tools.restrict()` 隐藏还是保留 schema，取决于当前实现；Relentless-Sword 的扩展工具不得靠注销定义来关闭。
- 官方预设静态工具由预设拥有，Relentless-Sword 不能也不应该关闭。
- 自定义预设静态工具由预设实现执行，Relentless-Sword 只加 `tools/pre-execute` 门禁。
- 静态工具与动态工具同名时，必须选择一条注册路径，不能重复注册同名工具。

### 6.4 中文显示名

工具和上下文事件仍然必须有中文显示名，但不再通过旧 `capabilityHost.registerToolName` 或私有 catalog 提供。

推荐方式：

- 工具插件在客户端或 Host 侧提供一份**显示名元数据**：`toolId -> nameZh`；
- 编排插件存在时，工具栏显示中文名；不存在时退回原始工具 id，不影响工具运行；
- 上下文事件在注册 kind 时直接带 `nameZh`。

工具插件可选地调用编排插件的**纯显示元数据**接口：

```ts
ctx.inject(['relentlessSword'], scope => {
  const relentlessSword = scope.get('relentlessSword')
  if (relentlessSword === undefined) return

  scope.effect(
    () => relentlessSword.registerToolName('<domain>_<action>', '中文动作名'),
    'elysia-<name>.tool-name',
  )
})
```

这个调用只影响显示名，不改变工具注册、可见性或开关；没有编排插件时直接跳过，工具照常工作。

要求：

- 中文名短、可读、动作明确，例如“创建预设”“列出任务”。
- 不得把中文名写成工具 id 的重复或拼动态状态。
- 中文名只影响展示，不参与模型 schema，不影响工具可见性。
- 新增工具没有中文名时，编排插件显示 id 并记录诊断，不得伪造翻译。

### 6.5 工具命名、schema 与执行

- 工具名：`snake_case`，带领域前缀，如 `team_task_create`、`schedule_create`。
- 描述：第一句写动作和对象，第二句写边界/副作用。
- 参数：JSON Schema；必填项显式声明；不要把 secrets 放进默认值或描述。
- 执行：首行 `exec.signal.throwIfAborted()`；外部调用有超时和错误分类。
- 输出：结构化、可序列化；模型展示文本在 `output.render` 明确生成。
- 审批：有写副作用、安装、账号、外发消息的工具必须走 DSH approval/permission。
- 失败：抛稳定 code 的错误，不返回“成功但没做什么”。
- 不创建 session；不替用户选择预设；不把工具调用变成隐藏后台任务。

## 7. 上下文事件规范

上下文事件与工具不同：Daybreak Sentinel 无法从工具注册表推断事件 kind，因此 provider 必须声明并发布。

### 7.1 注册 kind

```ts
ctx.inject(['daybreakSentinel'], scope => {
  const gate = scope.get('daybreakSentinel')
  if (gate === undefined) return

  scope.effect(() => gate.registerContextKind({
    kind: '<plugin>.<event>',
    nameZh: '中文事件名',
    description: 'One line describing what the event carries.',
    activeByDefault: false,
    ttlMs: 15 * 60_000,
    maxBytes: 65_536,
    maxQueueDepth: 64,
    parameters: [
      { key: 'sources', labelZh: '来源会话', type: 'session', multiple: true, allowAll: true, allowFuture: true },
    ],
  }), 'elysia-<name>.context-kind')
})
```

规则：

- `kind` 用 `<plugin>.<event>`，全局唯一，不带版本号。
- `nameZh` 必填。
- `description` 是面板和模型都能读的一行说明。
- `activeByDefault: false` 表示默认不唤醒轮次；主动事件才显式 `true`。
- 注册必须放在 `ctx.effect` 中，卸载时 kind 一起消失。
- 重复 kind 是 provider bug，Daybreak Sentinel 应抛错，不要静默覆盖。
- 没有 Daybreak Sentinel 时，provider 应明确降级，不要注册私有总线伪装成面板事件。
- `parameters` 是订阅参数 schema；面板渲染，源插件解释。它可以包含来源会话、来源客户端、全部、未来新会话。
- 时间事件是例外：它属于创建它的会话，不进入 kind 订阅。

### 7.2 发布事件

```ts
await ctx.daybreakSentinel.publish({
  kind: '<plugin>.<event>',
  source: '<plugin>',
  origin: { plugin: '<plugin>', instance: '...', channel: '...', conversation: '...' },
  summary: 'Short, model-readable sentence; no secrets.',
  params: { /* JSON-serializable */ },
  content: [{ type: 'text', text: 'source-admitted content' }],
  active: false,
  dedupeKey: '<stable-key>',
  causationId: '<event-id-or-action-id>',
  visibility: { sessionIds: ['...'] },
})
```

要求：

- `source` 用稳定插件 id，方便事件日志归因；`origin` 携带可选的实例、来源会话和渠道元数据。
- `summary` 一行，不塞完整 `params` 或隐私字段。
- `params` 必须 JSON 可序列化、有大小上限；旧 `payload` 仍作为兼容别名接受。
- `content` 只能放源插件已经准入的用户/上下文内容；Daybreak Sentinel 不重新过滤，只校验序列化和大小。
- `dedupeKey` 用于重试/重复投递；去重作用域是 kind + source。
- `causationId` 用于因果链，不参与投递过滤。
- `source` 和 `origin` 不做通用过滤；订阅者订阅 kind 后收到源插件允许发布的所有事件。
- `visibility` 只能收窄目标，不能绕过订阅。
- `publish` 返回投递计数；失败/抑制是正常结果。
- 事件是上下文注解，不是用户命令；不要把“请执行 X”写进 `params`。
- 发布前先注册 kind；未注册 kind 应被拒绝。

### 7.3 三层事件模型

```text
第一层：独立外部插件事件
  → 注册 kind、发布、多会话订阅

第二层：Daybreak Sentinel 自定义事件
  → 模板/脚本/内部与外部触发
  → 多会话订阅

第三层：Daybreak Sentinel 时间事件
  → timer / timer preset / absence
  → owner 会话
  → 不订阅
```

- Event-Scripts 和 Session-Communication 已合并到 Daybreak Sentinel，不再是独立包。
- 纯时间事件使用 timer 工具，复杂条件使用 event rule 工具。
- 原生 DSH Schedule 不作为 ElyH 时间源，也不在 Daybreak Sentinel 中拦截。
- 时间引擎使用通用 RRULE / 时区库，支持到秒。
- 会话群组是跨会话事件、`session_send`、turn 来源和 `session_create` 的唯一作用域；详见 [ElyH 会话群组](elyh-session-groups.zh.md)。

### 7.4 Event Adapter 与 Service

Event Adapter 只做适配，不拥有 Agent 生命周期：

- 入站渠道把外部消息转成 DSH 输入或 pending 事件；不得调用 `agents.create()` 来替代宿主创建 session。
- 生命周期消费者在 `ctx.effect` 中注册，监听器、队列、定时器随插件卸载清理。
- 请求归档类 hook 失败时应阻断该次模型调用，不静默吞掉。
- 发送器、TTS、ASR、SQLite、索引是 Service，不直接注册模型工具；Tool Provider 调用它们。
- 一个 Event Adapter 没有 Daybreak Sentinel 时也要能明确降级：不注册私有总线伪装成可订阅上下文。
- 事件 `params` 与 `content` 必须可 JSON 序列化；外部附件只保存引用，不把字节复制进上下文。

## 8. 编排插件规范：Elysium/Relentless-Sword

### 8.1 身份

```text
显示名：Elysium/Relentless-Sword
中文名：无烬之剑
Official identity：Relentless Sword
English package：@trisetide/relentless-sword
Plugin id：relentless-sword
目录：relentless-sword/
```

官方英文写法是 **Relentless Sword**；显示名使用 **Elysium/Relentless-Sword**，包名使用小写 `@trisetide/relentless-sword`。用户界面的模式名是 **工具编辑模式**（内部状态字段仍叫 `orchestrated`）。

### 8.2 一个包

`@trisetide/relentless-sword` 是**一个插件包**：

```text
src/index.ts        Host：会话模式、工具限制、预设预览数据
src/client/*        工具/预设视图、模式胶囊
```

没有外部 `capability-core`，没有第二个“panel”包。

### 8.3 工具编辑模式

- 会话标题栏有一个胶囊：**工具编辑模式**。
- 关闭：隐藏 `工具 | 预设` 标签；属于会话群组的 Daybreak Sentinel `事件 | 定时 | 日志` 仍然显示；
  若当前正停留在被隐藏的视图，客户端立即回落到可见视图，不保留选中态或占位内容。
- 开启：显示 `工具 | 预设`；所有全局工具初始 deny；预设静态工具保留。
  每次从关闭切换到开启时都把会话的全局工具重置为初始 deny（清空已启用的全局工具），
  不沿用关闭前的工具勾选。
- 无会话群组：不显示 `事件 | 定时 | 日志`。
- 模式持久化到 session；切换不新开会话；下一次 step 生效。
- 现有会话和新会话都可以切换。
- 关闭工具编辑模式时移除限制；开启时安装限制。

### 8.4 顶部视图

不换排、不加第二排。Relentless-Sword 只注册两个原生 Conversation view：

```text
工具 | 预设
```

Daybreak Sentinel 独立注册：

```text
事件 | 定时 | 日志
```

完整顺序：

```text
工具 | 预设 | 事件 | 定时 | 日志
```

- Daybreak Sentinel 的视图无条件注册，不受工具编辑模式管理。
- 工具编辑模式关闭时，Relentless-Sword 用客户端标签标记隐藏 `工具 | 预设`，而不是隐藏 Daybreak Sentinel 标签。
- 窄屏时横向滚动，不折行。
- 不在 Relentless-Sword 中插入 Daybreak Sentinel 的标签、健康页或上下文状态。

### 8.5 各视图职责

| 视图 | 归属 | 职责 |
|---|---|---|
| 工具 | Relentless-Sword | 当前会话全局工具的实际状态；只写 session 限制 |
| 预设 | Relentless-Sword | 当前预设的工具面、系统提示词、注入的提示词文件预览；只读 |
| 事件 | Daybreak Sentinel | 当前会话的上下文事件订阅、订阅参数、自定义事件规则 |
| 定时 | Daybreak Sentinel | 当前会话 timer、timer preset、absence |
| 日志 | Daybreak Sentinel | 当前会话的上下文注入日志 |

### 8.6 会话工具限制

- 工具插件注册自己的工具；编排插件从实际 definitions 读取，不维护第二份工具目录。
- 每个 live Agent 安装会话限制；新 Agent 在 `agent/created` 安装；现有 Agent 在启动时枚举安装。
- 工具注册/注销时监听 `tools/change` 并重算；录制失败不能阻断模型调用。
- **官方预设静态工具**：`origin: static`、`locked: true`；`setTool` 返回 `TOOL_STATIC_LOCKED`，不安装可关闭门禁。
- **自定义预设静态工具**：不重复注册同名工具；登记为预设 static，并用 `tools/pre-execute` 按 session enabled set 放行/拒绝。关闭时 schema 仍在，执行返回 `UNKNOWN_TOOL`。自定义预设中与特殊工具同名的行仍是可切换的特殊工具，不进入锁定静态卡；只有官方预设的专属静态工具锁定。
- **Relentless-Sword 挂载的扩展工具**：在会话 context 中挂载，声明保持稳定；未启用执行返回 `UNKNOWN_TOOL`。
- **模型查看/修改会话工具**：`session_tools_list` / `session_tools_update` 是普通全局注册，带 step-time `when`；只有调用会话开启工具编辑模式并显式启用时才可见、可调用。修改范围必须与目标会话“工具”页共用同一投影，只接受页面中开关可操作的动态行；整批校验后单次提交，任一越界即整批拒绝。
- `tools.restrict()` 只处理 global 工具；不能撤销预设/Agent scope 的注册。对自定义静态工具，门禁是唯一正确的执行边界。
- 默认编排会话关闭所有扩展工具，只保留预设静态工具；用户按 session 放行。
- 同名工具只能有一条注册路径；静态/动态重叠时必须由客户端去重并记录诊断。

### 8.7 预设标签

只读展示：

- 当前预设的静态工具面；
- 当前会话实际组装的 system prompt；
- 预设引用的提示词文件列表；
- 提示词文件内容预览。

不在此页编辑预设、提示词或文件。

### 8.8 中文翻译

- 编排插件所有 UI 文案必须有中文和英文 locale。
- 工具/上下文显示名优先中文，id 作为代码保留。
- 编排插件暴露 `registerToolName(toolId, nameZh)` 作为可选显示元数据；它不控制工具开关。
- 事件 kind、工具 id、包名、插件 id 不翻译。
- 缺少中文名时显示 id 并记录诊断，不在 UI 里伪造名称。

### 8.9 Daybreak-Sentinel 独立包

`@trisetide/daybreak-sentinel` 是上下文事件平台，不属于 Relentless-Sword：

- Remote：`daybreakSentinel/list`、`daybreakSentinel/setContext`，以及 timer/rule/session/group 接口；
- 管理通用 envelope：`source`/可选 `origin`、`params`、已准入 `content`、`causationId`；
- 所有第一、二层 kind 都允许多个会话订阅；`source` 只做元数据、日志、去重和因果，不做通用过滤；
- 订阅参数可包含来源会话、来源客户端、全部、未来新会话；
- 内置时间引擎：相对/绝对/重复/秒级/absence；timer 属于 owner 会话，不订阅；
- 内置 timer preset：采用后生成独立实例，不 fan-out；
- 内置自定义事件引擎：模板、脚本、内部/外部触发器；Event-Scripts 已合并；
- 拥有 `session_list` / `session_read` / `session_send` / `session_create`；`session_create` 支持群组、预设、工作区和宿主支持的模型配置，且这些工具受会话群组约束；
- 拥有会话群组数据和群组管理页；无群组会话不显示 Daybreak Sentinel 三视图；
- 不使用、不导入或不拦截原生 DSH Schedule；
- 没有 `status`、健康页或健康计数；
- 不读取 Relentless-Sword 的 `orchestrated`；
- 订阅、队列、TTL、dedupe、按 kind 背压、日志独立持久化到 `daybreak-sentinel-state.json`；
- 默认 `batchMs = 1200`、`maxWaitMs = 5000`；忙时只排队，空闲时合并唤醒；
- 事件注入在 `agent/pre-step`，不创建 DSH 官方 Agent 群组；
- UI 在事件/定时/日志三个原生 view 中展示，群组管理页在 ElyH 侧栏。

## 9. Client 规范

只有需要 Web 页面时才写 `src/client`。

- 使用 Connection RPC / Remote 访问 Host，不直接读状态文件。
- 所有 slot、listener、定时器、订阅必须在 effect 内清理。
- 不在 Client 重新实现 Host 状态机；Client 只投影 Host 数据。
- 动态标签必须通过会话 header/view slot 条件注册，不要直接改 DSH 原生导航。
- 同一文档的多个 UI 用事件同步；跨标签页用 BroadcastChannel；禁止轮询。

## 10. 测试与验收

工具插件至少覆盖：

- 单独安装、单独卸载；
- 工具真的注册、真的 dispose；
- 没有编排插件时仍可用；
- 中文显示名元数据存在时显示中文，不存在时退回 id。

Event Adapter 至少覆盖：

- 入站事件被适配成正确的输入或上下文；
- 没有 Relentless-Sword 时明确降级，不伪造私有总线；
- 监听器、队列、定时器、索引在卸载后清理；
- 外部附件只保留引用，不复制字节。

编排插件至少覆盖：

- 官方预设静态工具 `TOOL_STATIC_LOCKED`；
- 自定义预设静态工具关闭后仍在 schema，执行 `UNKNOWN_TOOL`；
- 扩展工具未启用仍在 schema，执行 `UNKNOWN_TOOL`；
- 启用后执行正常；
- 现有 live Agent 和新 `agent/created` 都会安装限制；
- `tools/change` 后新工具进入控制；
- 编排会话初始只保留预设静态工具；
- session 放行/关闭正确；
- Relentless-Sword 只注册工具/预设视图；
- Daybreak Sentinel 的事件/定时/日志视图在工具编辑模式开启/关闭时都可用；
- 预设预览按 session 取数；
- 切换模式不新开会话；
- 卸载时清理所有 restriction、监听器、slot。

## 11. 踩坑

### 11.1 不要用一次性 `ctx.get` 后永久 return

服务异步挂载；需要等待时使用 `ctx.inject` / 生命周期事件，不要在 `apply` 里判断一次就退出。

### 11.2 不要把工具开关做成插件私有布尔值

新架构没有插件级全局开关。工具插件只注册普通工具；会话限制由编排插件统一管理。

### 11.3 `restrict` 只作用于 global 工具

预设/Agent scoped 工具不受影响；不要承诺控制它们。

### 11.4 不要靠轮询

会话限制、工具变化、标签状态都应由事件驱动。

## 12. 交付清单

- [ ] 一个插件一个包；Host 与强相关 Client 未拆包。
- [ ] 包名是 `@trisetide/<name>`，`publishConfig.access` 为 `public`，版本独立。
- [ ] 插件仓库是独立 git 子模块；父仓库只更新 gitlink，不复制源码。
- [ ] `lib/` 与 `pnpm-lock.yaml` 已提交；`node_modules/` 已忽略。
- [ ] 没有 `capability-core` / `capability-panel` 依赖。
- [ ] 工具插件没有 `global` 配置和全局注入开关。
- [ ] `cordis.patch.yml` 只有一行；profile 依赖与 bundle 同步。
- [ ] 工具/事件有中文显示名或明确降级诊断。
- [ ] 编排插件只依赖自己的 Host + Client。
- [ ] 所有注册、监听、定时器、slot 都在 effect 内。
- [ ] 状态目录在 home 下，并加入 `.gitignore`。
- [ ] `typecheck`、`test`、`build`、`bundle` 通过。
- [ ] README 按统一章节顺序（这个插件是什么 / 用途 / 优势 / 功能 / 环境要求 / 安装 / 配置 / 使用 / 数据与权限 / 开发 / English / License），`README.en.md` 结构对应。
- [ ] `.github/workflows/publish.yml` 已按 `elyh-plugin-publish.workflow.yml` 配齐（含 `typecheck` / `test` / `build` / `bundle` 与 `pnpm publish --access public --no-git-checks`，Node 版本与 `engines.node` 对齐）；新插件仓库首次发布前已配置 repository Actions secret `NPM_TOKEN`。
- [ ] 发布只经一次 `gh workflow run publish.yml -R TriSeTide/dsh-<name>` 完成，运行绿色且 `npm view @trisetide/<name> dist-tags --json --prefer-online` 已确认新版本；未使用本地 `npm login`、网页临时令牌或本地 `npm publish`。
- [ ] 架构文档和插件文档已同步。
