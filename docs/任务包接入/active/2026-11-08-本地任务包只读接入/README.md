---
task_id: TB-INGEST-001
state: active
complexity: complex
review_policy: advisory
review_scope:
  - packages/taskbar-cli/src
  - packages/taskbar-cli/tests
  - packages/taskbar-cli/examples
  - packages/taskbar-cli/README.md
  - packages/taskbar-cli/package.json
  - package-lock.json
  - packages/taskbar-cli/tsconfig.json
---
# 本地任务包只读接入

> 状态：进行中
> 立项日期：2026-11-08
> 最近更新：2026-11-08

## 目标

从显式登记的项目读取新旧任务包，列出稳定身份、原状态、下一步和材料范围，生成没有外部副作用的同步计划。

## 依据与依赖

- [整体架构 v0.4](../../../整体架构与实施阶段_v0.4.md) §4.1、§5、§6.1、§8.1、§10 P1。
- [格式背景](../../../任务包格式与skill接入约定_v0.1.md)；实际状态映射依据项目内 docgov。
- 依赖 [TB-INIT-001](../../../项目初始化/active/2026-11-08-任务中心与项目初始化/README.md) 的工程；[实施计划](plan.md)。

## 范围与授权

实现用户配置及 --config、tasks list、sync --dry-run、JSON 结果与退出码；SQLite 持久化身份和路径，支持显式旧路径身份映射。只读源任务；dry-run 不写本机数据库或外部目的地。不改其他业务项目，不连接备份或飞书。

## 验收标准

1. 默认读取 ~/.taskbar/config.json；显式配置优先，所有项目路径相对于配置文件解析，与启动目录无关。
2. 只发现登记文档根中选定 active/archive 任务。已有 ID 保留，无 ID 按模块与目录派生；改标题、归档保持身份；显式重映射可接续目录改名。
3. 重复 ID 报出全部冲突包，单包损坏不掩盖其他正常任务；未知状态显示待确认，不从 archive 位置猜完成。
4. 包内原件、附件与显式关联材料被列出；跨目录引用、缺失或不允许材料有具体说明，不将遗漏称为完整备份。
5. dry-run 列任务、拟发布字段、材料和缺少目的地；不写源文件、SQLite、备份目录或网络，不假报同步成功。
6. 测试覆盖新旧包、重复 ID、归档、映射、附件及依赖、源文件不变、非项目目录调用；工程检查通过。

## 当前结论

P1 已实现：显式配置和默认用户配置、任务发现、SQLite 映射、旧状态兼容、附件与链接缺口报告、tasks list 和 sync --dry-run。9 个行为测试以及全部工程检查通过，TaskBar 自身 5 个包可被 CLI 和现有 docgov 识别，详见 [验证记录](verification.md)。

2026-11-08 接续试运行反馈：按用户确认的 [当前目录注册与分类登记方案](init-plan.md) 实现 0.2.0 的 `init`、`modules set` 和目录感知 `list`。项目可包含多个仓库与客户分支；分类由 Agent/skill 决定，未分类任务仍可见。原有扫描范围与任务身份保持兼容；新增场景及原有回归共 15 项测试通过。安装与提交结果见 [验证记录](verification.md#020-首次登记与分类接入)。完整 TUI/Web、状态筛选、引用维护和 SQLite 警告处理仍待后续实施。

源资料只读；dry-run 不写数据库。示例配置未选入的交叉引用会准确报告，未把本项目材料宣称为已完整备份。正式状态保持 active，本轮未启动独立审查或归档。备份、飞书和定时运行由后续任务分别交付。

## 下一步

向 TB-BACKUP-001 提供任务与材料计划，接续原件复制、Git 提交和取回；本包后续按明确要求进行正式审查与归档。
