# Elysium/Bodhi-Eye（善法之瞳）

> 状态：2026-12-29，**已实现（核心功能与自动化测试/构建通过；独立仓库与 gitlink 已建立并推送；尚未加入 desktop profile、未安装到运行中的 Harness、未发布 npm）**。
> 需求与设计：[Bodhi-Eye 需求与设计](../architecture/bodhi-eye/REQUIREMENTS.zh.md) · 开发规范：[ElyH 插件开发规范](../architecture/elyh-plugin-spec.zh.md) · README：[README.md](../../bodhi-eye/README.md)。

## 1. 身份与状态

| 项 | 值 |
|---|---|
| 显示名 | Elysium/Bodhi-Eye（善法之瞳）；官方英文拼写 Bodhi Eye |
| 包名 | `@trisetide/bodhi-eye` |
| 插件 id | `bodhi-eye` |
| 目录 | `bodhi-eye/`（ElyH 根目录下的独立 git 子模块） |
| 仓库 | `https://github.com/TriSeTide/dsh-bodhi-eye` |
| 角色 | ElyH/Bodhi-Eye（善法之瞳）：Host-only 只读会话记忆插件——会话日志分页目录 + 每页摘要 + 按轮按页读 + 按页搜索 + 授权列会话 + 压缩后目录系统提示 |
| DSH 兼容 | `^0.4.0-rc.1` / Node `^24.22.3 || >=26.13.1` |
| 当前状态 | 已实现（v0.1.0；typecheck、2 文件 12 项测试、build 通过；已建独立仓库并推送 `main`；未加入 profile、未发布） |

## 2. 职责与非职责

**职责：**

- 把会话原始日志按轮次与字符预算分成页；每页用官方辅助模型槽生成 1–3 句中文摘要，按页面内容 SHA-256 哈希缓存在插件状态目录；无模型/失败时退化到可读预览。
- 两个中文全局只读工具：`session_recall`（`directory` / `read` / `search`，可选 `session_id`，省略即当前会话）与 `session_memory_list`（可读会话目录，支持分页；原 `session_list` 与 daybreak-sentinel 重名后改名）。
- 权限：自己；当前会话已加入 ElyH 会话群组时，仅同一群组的成员会话（同 cwd 不再叠加）；未加入群组（或无 `daybreak-sentinel`）时，同一 cwd 的会话。群组状态由可选 `daybreakSentinel` 的 `sessionList` 成员的 `groupName` 判定。
- 每个 live Agent 注册固定中文指南 section（`bodhi-eye:guide`）；`compaction/end` 无 error 后在 `bodhi-eye:directory` 注入一次压缩前的页目录快照并提示用工具查原文。
- 通过可选 `relentlessSword.registerToolName` 注册「会话回忆」「列出会话」中文显示名。

**非职责：**

- 不写会话日志、不写 Wiki、不改 `dsh/dsh-0.4.0-rc.1/`；不自动把会话沉淀成长期记忆。
- 不建新的全文索引：优先用 `ctx.sessionSearch`；缺失或失败时用页文本扫描退化。
- 不越过当前跨会话边界（已入群组按群组，否则按 cwd）越权；无 `daybreak-sentinel` 时不伪造群组。

## 3. 包内结构

| 文件 | 角色 |
|---|---|
| `src/index.ts` | Host 入口：`name`、`inject`、`Config` 重导出、`apply` |
| `src/config.ts` | Config schema（`z.object`）与 `resolveConfig` 校验/默认值 |
| `src/errors.ts` | `SessionMemoryError` 与稳定错误码 |
| `src/pages.ts` | 纯函数：turn 分组、分页、内容哈希、摘要输入、预览、文本搜索退路 |
| `src/summery.ts` | 辅助模型槽 `bodhi-eye-pages` 绑定，`ctx.llm.prepareCall` + `stream` 摘要请求 |
| `src/state.ts` | `SummaryStore`：`summaries.json` 读取、串行写入、临时文件+改名原子写 |
| `src/format.ts` | 中文渲染：目录、读页/读轮、搜索、列会话 |
| `src/prompt-injection.ts` | 每 Agent 的指南与压缩目录 systemPrompt section 注册/刷新/销毁 |
| `src/service.ts` | 权限、会话读取、摘要队列、工具定义与各 action |
| `cordis.patch.yml` | 插入 `elysia-bodhi-eye` 与 `auxiliary-model-bodhi-eye-pages` 两行 |
| `tests/pages.spec.ts`、`tests/host.spec.ts` | 纯函数/摘要/状态测试与 Context+ToolExecutionPipeline+真实 Agent 测试 |
| `README.md`、`README.en.md` | 规范章节顺序的双语 README |
| `.github/workflows/publish.yml` | 统一发布 workflow（host-only，去掉 `pnpm run bundle`） |

## 4. 事件 / 触发器

- `session/event`：`turn/end` 时为 live Agent 的会话准备已封页的缺摘要页（后台队列）；`compaction/end` 无 error 时刷新该会话的压缩目录 section。
- `agent/created` / `agent/disposed`：自动注册/清理该 Agent 的两个 systemPrompt section；`start()` 遍历 live Agent。
- 无轮询定时器；摘要等待是工具调用内的短预算（`summaryWaitMs`），超时显示预览。

## 5. 工具与 RPC

| 工具 | 参数 | 输出 |
|---|---|---|
| `session_recall` | `action`（required，`directory`/`read`/`search`）、`session_id?`、`page?`、`turn?`、`from_page?`、`query?` | 中文纯文本；只读；`host:'independent'`、并发安全 |
| `session_memory_list` | `page?`、`limit?` | 中文纯文本；只列可读会话（已入群组：自己+同群组；否则自己+同 cwd） |

调用卡片 `presentCall` 返回中文标题（如「会话回忆：读取第 3 页」「会话回忆：搜索「…」」「列出可读会话」）。没有 Client / RPC 接口。

## 6. standalone / managed

不适用。本插件是普通全局工具插件，不声明 manager，也不提供任何插件级/会话级开关；没有 `daybreak-sentinel` 时独立运行（群组兼容分支缺省）。

## 7. 状态与持久化

- `stateDir` 来自配置（bundle 用 `!!js dshHomePath('bodhi-eye')`）；状态文件 `<stateDir>/summaries.json`。
- 记录：`sessions[sessionId].summares[pageContentHash] = { key, summary, fallback?, model?, updatedAt }`；加载时校验结构，损坏/缺失/版本不符从空缓存开始；`put` 串行并在临时文件写完改名。
- 摘要哈希包含页号、轮次范围与全部可见内容；页面变化或页布局移位都会得到新哈希而失效旧摘要。
- 摘要的出模请求不在会话日志中留事件；结果与模型名记录在状态文件。

## 8. 权限、隐私、安全

- 调用者仅来自 `exec.agent.session`；先查可选 `ctx.get('daybreakSentinel')?.sessionList(callerId, signal)` 的返回成员（带 `groupName` 表示已入群组）：
  1. 已加入 ElyH 会话群组：只允许自己与同一群组的成员会话（独占；同 cwd 但不在群组的会话不可读）。
  2. 未加入群组（或无 `daybreak-sentinel`、查询失败降级）：允许自己与 cwd 完全相同的会话（`ctx.sessionQuery.filterSessions` 再核对目标 header 的 cwd）；无 cwd 时只有自己。
- 不存在、越权统一返回 `SESSION_MEMORY_UNAUTHORIZED` 的中文提示，不区分不存在与无权。
- `session_memory_list` 只汇总以上可读会话；`relentlessSword` 的中文显示名只是显示元数据。
- 读页只保留工具调用的名称+参数短摘要与结果字数/错误摘要；不暴露工具结果原文到大文本中。
- 状态文件只在本机 home 下；不含密码/令牌；不写会话日志。

## 9. 生命周期、失败与恢复

- `apply` 校验配置（失败即抛 `TypeError` 且不注册）→ `init` 等 `SummaryStore.ready` → 绑定辅助模型槽 → 注册两个工具（`ctx.effect`）→ 注册 `session/event` 监听 → 注入中文显示名（可选）→ 启动 prompt injector。
- 卸载（`ctx.effect` 清理）→ `lifetime.abort()` 取消摘要请求、清队列、唤醒等待者、销毁每 Agent 两个 section；工具一起注销。
- 摘要失败/超时/无辅助模型：加入本进程 attempted 集只试一次，界面用页预览退化；不使工具调用失败。
- 索引搜索不可用或抛错：回退到页文本全词子串扫描，不把内部错误直接暴露给模型；可预期的错误用 `SessionMemoryError` 中文字句与稳定 code（`SESSION_MEMORY_INVALID_ARGS`、`SESSION_MEMORY_UNAUTHORIZED`、`SESSION_MEMORY_STORE_FAILED` 等）。

## 10. 测试与验收

- `tests/pages.spec.ts`：按轮数/字符预算分页、替换消息/注入上下文/思考块不进页、工具结果原文不入页、内容哈希稳定与变化、预览、搜索退路、假 LLM 摘要请求与文本解析、SummaryStore 重启用加载。
- `tests/host.spec.ts`：工具注册/卸载（含不再注册 `session_list`）与中文 presentCall、中文显示名注册/销毁、非法配置拒绝、分页目录/摘要缓存/失效/读页/读轮/无页提示、索引搜索按页归组与文本退路、群组独占与 cwd 权限（含 daybreak 存在但未入群组、无 daybreak 独立降级）、列会话分页、真实 Agent+systemPrompt 的指南与压缩后目录注入及卸载移除。
- 基线：`tsc --noEmit`、`vitest run tests/pages.spec.ts tests/host.spec.ts`（2 文件 12 项）、`tsc -p tsconfig.build.json` 全部通过（本地使用参考插件的 node_modules junction，因为新插件尚无 pnpm-lock）。真实桌面 profile 尚未安装验证。

## 11. 边界与迁移

- 独立仓库 `https://github.com/TriSeTide/dsh-bodhi-eye` 已建立并推送 `main`（`7f0db9b` → `1222636` → 改名提交 `99f6bad`）；父仓库已将其登记为 gitlink 子模块。`pnpm-lock.yaml` 仍未生成、未加入 profile、未配置 GitHub Actions secret `NPM_TOKEN`、未发布 npm（npm 账号未解封前不发）。
- 命名（2026-12-29）：按 Elysium 主题插件规范，显示名 **Elysium/Bodhi-Eye（善法之瞳）**，包名 `@trisetide/bodhi-eye`，插件 id `bodhi-eye`，目录 `bodhi-eye/`，仓库 `TriSeTide/dsh-bodhi-eye`；早期工作名 `session-memory` 已废弃。bundle 行 id 为 `elysia-bodhi-eye`，辅助模型槽为 `auxiliary-model-bodhi-eye-pages`（任务 `bodhi-eye-pages`），系统提示 section 为 `bodhi-eye:guide` 与 `bodhi-eye:directory`。
- 列会话工具名为 `session_memory_list`（原 `session_list` 与 `daybreak-sentinel` 的工具 `session_list` 重名后改名）；`@deepseek-ai/dsh-tool-session-query` 只作参考，未挂载该实验包。
- 权限口径：会话群组是独占的跨会话边界（已入群组→自己+同群组；否则→自己+同 cwd）；2026-12-29 按用户更正。
- 不依赖 `vicissitude-plume` 或任何其他 `@trisetide` 插件。
