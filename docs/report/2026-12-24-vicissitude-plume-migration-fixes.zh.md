# Vicissitude-Plume 迁移问题修复验收

> 日期：2026-12-24（Asia/Shanghai）。状态：**已修复并发布 @trisetide/vicissitude-plume@0.2.2；已安装到本机桌面 profile；Elysia-Wiki 的 245 个来源/raw 快照已回填，最终 lint 0 issue / 0 advisory。**
> 原测试记录：[爱莉记忆 Wiki 五工具迁移测试](2026-12-24-vicissitude-plume-elysia-wiki-migration.zh.md)。本报告对应原报告的 ISSUE-01 ~ ISSUE-04。

## 1. 结果总览

本次没有改 `dsh/`。插件修复提交：`6ad1e0e`（`@trisetide/vicissitude-plume` 0.2.2，已推插件 origin）；npm 0.2.2 已发布为 `latest`，桌面 profile 已用正常插件管理器从 0.2.1 升级；Wiki 自动 push 成功（所有回填提交返回 `sync.state: "synced"`）。

| 原问题 | 处理 | 验证 |
|---|---|---|
| ISSUE-01：200 条 operations 上限未进契约 | 共享常量 `MAX_WIKI_COMMIT_OPERATIONS=200`；schema/README/需求/开发文档写明；错误附实际条数 | 恰好 200 条成功，201 条被拒且 HEAD 不变 |
| ISSUE-02：五工具不能创建 sources/raw | `wiki_commit` 新增 `createSource`：原子写 `sources/<id>.json` 和可选 `rawContent` 快照；不可变；支持同批 `sourceRefs`；返回 `sources` | 真实 Wiki 回填 245 个来源与 raw 快照；lint 0 advisory |
| ISSUE-03：history 看不到 note | `wiki_history` 每个 version 新增 `note: string \| null`；Git 提交 message 的正文可解析；浏览器历史显示 note | 旧、新提交均返回正确 note；无 note 的初始提交为 null |
| ISSUE-04：PTC ToolCallError 无结构化 code/details | 在 Wiki 工具 catch 边界将 `WikiError` 改为 `[WIKI_CODE] 原文`，有 details 时附 ` details=<JSON>`；Web RPC 的结构化错误不变 | 真实 wiki_read/wiki_lint 错误可读出 `[WIKI_PAGE_NOT_FOUND]` / `[WIKI_BRANCH_NOT_FOUND]` 与 availableBranches |

## 2. 代码与契约改动

- `src/wiki/commit.ts`：`operations` 支持 `createSource`。要求唯一合法 `sourceId`、JSON 对象 `record`；`record.rawPath` 只能在 `raw/` 下；新建 raw 必须同时给 `rawContent`；已有 sourceId、已有 raw path、重复 sourceId/raw path 一律拒绝覆盖。同批页面的 `sourceRefs` 可引用同批来源。结果新增 `sources: {sourceId,path,revision,rawPath}[]`；幂等重放按父/子 diff 重建该列表。
- `src/wiki/commit.ts`：提交 message 的 summary 计入 `createSource N`；原页面操作行为、分支 CAS、恢复/冲突语义不变。`MAX_WIKI_COMMIT_OPERATIONS` 在 `src/types.ts` 定义；超出时错误为 `operations must be a non-empty array of at most 200 entries (received N)`。
- `src/wiki/service.ts`：`wiki_history` 的每个 version 增加 `note`，从 `wiki_commit` 写入的 commit message 中读取；不是 plugin 生成的 commit 或没有 note 时返回 `null`。
- `src/tools.ts`：`wiki_commit` schema 说明加入 200 条上限、`createSource`、`sourceId`、`record`、`rawContent` 和同批 `sourceRefs`；所有 Wiki 工具的 model-facing 错误统一带 `[WIKI_CODE]` 前缀与可解析 details JSON。
- `src/client/api.ts` / `WikiBrowserPage.tsx`：HistoryVersion 类型和只读历史列表显示 `note`。
- 配置/状态格式没有变化：没有新的 state 文件字段；已有 Wiki 页面与状态兼容。README 双语、需求、开发文档、插件说明同步到 v0.2.2。

### ISSUE-04 的边界

`ToolCallError` 仍是 DSH PTC 的类，实例上没有 `code`/`details` 字段（DSH `runBinding` 只把 `outcome.message` 转成错误，见 dsh PTC 实现）。不修改 `dsh/` 的前提下，本包只能将稳定错误码与 details 装进 message。若后续需要真正的结构化字段，应改 DSH PTC 并在上游裁决；本次不冒充该部分已完成。

## 3. 测试与构建

- `pnpm run typecheck`：通过。
- `pnpm test`：**11 files / 90 tests passed**（原 87，新增 3 个回归用例并扩展现有用例）；耗时 346.61s。覆盖节点包括：
  - 200 条成功、201 条失败并报告 received 201；HEAD 不变。
  - 在同次提交创建 source、rawContent 和引用该新来源的页面；写后工作树干净；source 读回 raw 原文；sourceCount 与 advisory 正确；幂等重放 `sources`/页面相同；重复 sourceId 被拒且 HEAD 不变。
  - 无 note 的历史为 null，带 note 的历史返回归一化后的 note。
  - 真实 DSH ToolsService 执行错误时仍保留 `error.info.code`；模型的 ToolCallError message 带 `[WIKI_BRANCH_NOT_FOUND]` 与 availableBranches details。
- `pnpm run build` / `pnpm run bundle`：通过；重建的 `lib/` 已随插件提交。

## 4. 0.2.2 发布与安装

- npm 发布：`@trisetide/vicissitude-plume@0.2.2`，发布后 `latest=0.2.2`；临时 Granular Access Token 发布后已从 npm 页面删除，临时 npmrc 已清理。
- 桌面 profile：`remove_bundle` 0.2.1 → `install_bundle` `@trisetide/vicissitude-plume@0.2.2`；`bundle installed: true, enabled: true`。升级前后 4 个 Wiki 状态文件哈希一致，`repositories.json` 未丢失。
- 运行中实测：`wiki_history` 返回 `note`；无效 `wiki_read` 返回 `[WIKI_PAGE_NOT_FOUND] page or source not found: ...`；无效 branch 的 `wiki_lint` 返回 `[WIKI_BRANCH_NOT_FOUND] ... details={"branch":...,"availableBranches":[...]}`。

## 5. Elysia-Wiki 来源回填

对原来 245 个内容页，逐页用 `wiki_commit` 创建：`sourceId = src_legacy_<relFile SHA-256 前 16 位>`，`rawPath = raw/life_engine_workspace/<原相对路径>`，`record = {sourceId, locator, sha256, bytes, modifiedAt, capturedAt, rawPath, sourceKind}`；`rawContent` 写原文件完整字节（含 CRLF），并给页面设置 `sourceRefs: [sourceId]`；同时把之前临时加在正文末尾的“迁移记录”页脚移除，页面正文恢复为纯原始文本。未加入失败或批外页面。

| 步骤 | 文档数 | changeSetId | 父提交 |
|---|---:|---|---|
| 冒烟（USER.md） | 1 | `853769005a62dd9ff58127d6613f7233b4d169d2` | `d5b4b6933bf3106f840ed76644b596481c4782c2` |
| 来源回填 1/3 | 100 | `9de0dddcf99882da11c17c826b077ae80d2352ce` | `853769005a62dd9ff58127d6613f7233b4d169d2` |
| 来源回填 2/3 | 100 | `a5d395e9d0e8526cab3203c00c9b77028fb0795e` | `9de0dddcf99882da11c17c826b077ae80d2352ce` |
| 来源回填 3/3 | 44 | `bc1d225cb1b49d2f7114ca8412817bb3855ba094` | `a5d395e9d0e8526cab3203c00c9b77028fb0795e` |
| Index 说明更新 | 1 | `4f1ffdb6bb68b165a32f1b8ae9fbafed0e3235d7` | `bc1d225cb1b49d2f7114ca8412817bb3855ba094` |

最终 HEAD：`4f1ffdb6bb68b165a32f1b8ae9fbafed0e3235d7`。所有回填提交的 `sync.state` 均为 `synced`，页面修订与 source 创建在同一个提交中原子生效。

### 回填后的最终验证

- `wiki_lint`: `ok:true`、`pageCount:246`、`sourceCount:245`、`issues:[]`、`counts:{}`、`advisory:[]`（修复前 245 条 `no_sources`）。
- 抽检页面 `wiki/core/MEMORY.md`、`wiki/diaries/2026-0.md`、`wiki/diaries/witness/2026-08/2026-08-01/000000000001-000000000007-beb6a9d540.md`：`wiki_read` 返回的 `sources[0].available:true` 且 rawPath 正确；`wiki_read(sourceId)` 返回 `kind:"source"`、记录中的 sha256 匹配原始文件，`content` 与原始字节完全一致；页面正文不再含迁移页脚，是纯原始文本。
- `wiki_history` 对 Index 返回 3 个版本：初始化（note null）、Index 重建（note 为迁移说明）、来源回填后的 Index 更新（note 为 `来源回填：Index 说明改为结构化 sources/raw 引用`）。
- `wiki_lint` 的 index 为 `{exists:true, fresh:true, pages:246}`。

## 6. 后续

- 已修：ISSUE-01、ISSUE-02、ISSUE-03；ISSUE-04 已提供模型可解析的错误码/details，但 `ToolCallError.code` 这类 DSH 字段仍需上游修改。
- 原报告的 OBS-01（CRLF 归一）、OBS-02（原无扩展名文件）、OBS-03（旧 MEMORY 失效引用）是旧数据的边界，不是插件缺陷，未改旧数据。
