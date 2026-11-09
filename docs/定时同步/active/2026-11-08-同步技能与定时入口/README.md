---
task_id: TB-SCHEDULE-001
state: active
complexity: complex
review_policy: advisory
review_scope:
  - packages/taskbar-cli/src
  - packages/taskbar-cli/tests
  - plugins/taskbar/skills/task-package-sync
---
# 同步技能与定时入口

> 状态：计划中
> 立项日期：2026-11-08
> 最近更新：2026-11-08

## 目标与依据

按 [v0.4](../../../整体架构与实施阶段_v0.4.md) §4.2、§8.2 和 [本地看板与同步架构](../../../任务包接入/active/2026-11-08-本地看板与同步架构收敛/plan.md) 让 Agent 和 Windows 定时机制调用同一全局 CLI。依赖[备份](../../../同步备份/active/2026-11-08-原件备份与取回/README.md)与[看板](../../../飞书看板/active/2026-11-08-飞书单向任务看板/README.md)的手动同步；Web 服务关闭时定时调用仍能运行。

## 范围与实施步骤

1. 在 plugins/taskbar/skills/ 创建可选的 task-package-sync skill，引导已登记范围、调用计划/执行/状态/取回，不承载网络循环或生命周期操作；同步与定时运行不依赖 skill 安装。
2. 实现 --scheduled 并复用手动同步阶段已有的占用机制；CLI、Web 与定时共用应用逻辑，重复触发明确跳过，不再另建锁或通用队列。
3. 生成并核对 Windows Task Scheduler 启动配置：已安装 Node.js 与 CLI 的绝对路径、--config、运行账号；按用户选定频率注册。
4. 在目标账号确认非交互凭据、日志、退出状态、最近成功时间和失败重试；扫描与备份提交频率分别配置。

## 验收标准

- 从任意目录可通过全局 taskbar 执行，运行不依赖模型、源码 checkout、Python 或交互 MCP 登录。
- 同一配置不并行写入，手动与定时触发遵守同一占用行为。
- 临时失败后可继续同步，关机漏跑不伪造成功或补造历史提交。
- skill 正确解释数量、版本、看板及失败，不将同步成功视为任务完成或归档。

## 当前结论与授权边界

设计要素已抽取，skill 和定时运行尚未实施。待选择机器、账号、配置位置、扫描/提交频率、自动上传范围；不安装全局 skill，不注册真实计划任务，除非对应操作明确获准。

## 下一步

在手动同步可用后完成项目级 skill 和最小定时适配，再依据确认的账号与频率进行现场验证。
