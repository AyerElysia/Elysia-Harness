# ElyHarn 开发与提交

源码目录：`/home/ayerelysia/Elysia/Elysium/Elysium-Harness`。先完整阅读祖先与仓库的 `AGENTS.md`，如有本机 `COLLABORATION.md` 也先阅读，再检查工作树与文件归属。

## 工具与定向测试

Spark 当前使用 Node `v22.20.0` 和 pnpm `11.28.5`；pnpm 版本与 `dsh/dsh-0.4.0-rc.1/package.json` 的 `packageManager` 一致。工具位于 `/home/ayerelysia/.local/share/node-v22/bin`。

插件位于仓库根目录的 `<plugin>/`，不在 DSH 默认测试范围内。使用专用配置：

```sh
cd /home/ayerelysia/Elysia/Elysium/Elysium-Harness/dsh/dsh-0.4.0-rc.1
export PATH=/home/ayerelysia/.local/share/node-v22/bin:/usr/local/bin:/usr/bin:/bin
pnpm exec vitest run --config vitest.elysia.config.ts --maxWorkers=1 --no-file-parallelism
```

只检查某个插件时，在命令末尾追加其路径，例如 `../<plugin>/tests`。配置发现 `../*/tests/**/*.spec.ts`；不能把零测试收集当作通过。定向单元测试只验证对应契约，不代替真实模型、平台投递、重启恢复或完整构建验收。

## 改动边界

`dsh/dsh-0.4.0-rc.1/` 是依赖源码。插件通过自己的 Cordis bundle/patch 层适配，不为插件功能顺手修改上游源码、依赖版本或锁文件；不可避免的上游改动必须单独说明并先阅读 `dsh/dsh-0.4.0-rc.1/AGENTS.md`。本仓库的 `dsh/dsh-0.4.0-rc.1/vitest.elysia.config.ts` 是插件测试入口，不代表应改动 DSH 运行逻辑。

构建生成在 `src/` 旁的 `.js`、`.js.map`、`.d.ts`、`.d.ts.map` 不作为本次源码变更提交。会话、日志、备份、安装缓存、`node_modules`、私有模型配置与凭据同样不提交。不得删除或覆盖共享工作树中的未知文件来清理状态。

开发 agent 可在当前任务授权范围内自行启动、停止或重启明确归属的实例，用于开发、修复和验收，无需另等用户手动操作；操作前必须核对 PID、父进程、运行目录、端口和 owner，并记录目标、原因、结果及关键链路证据。启动入口保持一次性生命周期，不安装或推荐后台自动拉起循环，不操作无关或未授权实例。

## 提交前检查

按功能明确列出本次文件；混合修改需检查对应 hunk，禁止 `git add .` 或 `git add -A`。检查相关源码、测试、配置和文档是否说明同一最终行为，再运行与风险相称的定向检查。

暂存后核对：

```sh
git diff --cached --name-status
git diff --cached --check
git diff --cached
```

确认没有生成文件、正式数据、凭据或其他人的改动。提交说明记录实际验证与未验收部分；本地提交不等于推送或部署。涉及运行链路的推送仍须满足祖先 `AGENTS.md` 的真实启动和关键链路证据要求；验收可由 agent 在当前授权范围内执行。
