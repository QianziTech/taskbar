---
task_id: TB-INIT-001
state: active
complexity: simple
review_policy: advisory
review_scope:
  - .gitignore
  - AGENTS.MD
  - README.md
  - packages/taskbar-cli/package.json
  - packages/taskbar-cli/package-lock.json
  - packages/taskbar-cli/tsconfig.json
  - packages/taskbar-cli/eslint.config.js
  - packages/taskbar-cli/.prettierrc.json
  - packages/taskbar-cli/.prettierignore
---
# 任务中心与项目初始化

> 状态：进行中
> 立项日期：2026-11-08
> 最近更新：2026-11-08

## 目标

建立能接续执行的 TaskBar 任务中心，把首期设计落实成独立任务包，并建立可构建、检查、打包的 CLI 工程。

## 依据

- 用户 2026-11-08 本轮明确要求创建任务中心、任务包并开始执行，配置 gitignore。
- [整体架构 v0.4](../../../整体架构与实施阶段_v0.4.md) §10.1、§11。
- [实施计划](plan.md)。

## 范围与授权

创建任务总入口、5 个正式任务包及模块入口；CLI 工程放在 packages/taskbar-cli，配置 strict TypeScript、ESLint、Prettier、Node 测试和 npm bin。维护根 README 与当前阶段描述，配置 .gitignore。复用已有本地 Git 仓库；不提交、推送或发布。

## 验收标准

1. 任务中心能导航全部首期实施包，各包有稳定 ID、依据、范围、依赖、下一步和可验证验收。
2. CLI 子包提供 build、typecheck、lint、format、format:check、test；依赖精确锁定；npm 产物仅包含运行所需文件。
3. 临时独立 prefix 安装打包产物后，在非项目目录可调用 taskbar，不修改用户全局安装。
4. 依赖、构建产物、本地配置、SQLite、日志、备份工作目录和 Python 缓存被忽略；源码、锁文件、任务文档及附件保持可跟踪。

## 当前结论

任务中心、5 个任务包、CLI 工程与忽略规则均已建立。build/typecheck/lint/format:check 与 9 个行为测试通过；npm tarball 已在临时独立 prefix 安装并从非项目目录调用。[验证记录](verification.md) 保存实际结果。

已有本地 .git，无提交、无远端；未重新初始化或变更分支。正式 npm 包名在发布前确认，开发包采用 private。按工作区约定未启动生命周期审查或归档，机器状态保持 active。

## 下一步

工程产物可供 TB-BACKUP-001 接续使用；本包后续按明确要求进行正式审查与归档。
