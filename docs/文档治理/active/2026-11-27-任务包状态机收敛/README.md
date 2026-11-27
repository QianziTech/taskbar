---
task_id: TB-DOCGOV-003
priority: P1
state: active
complexity: complex
review_policy: advisory
review_scope:
  - plugins/taskbar/skills/documentation-governance
updated_at: 2026-11-27
---
# 任务包状态机收敛

> 状态：进行中（P0/P1 已实施，待格式审查）
> 立项日期：2026-11-27
> 最近更新：2026-11-27

## 目标

让任务包状态机只在真正需要验收的地方设门：文档型任务能以「材料完整 + 用户确认」归档，非终态任务不再被当成门禁失败，状态能与实际交付进度对上。

## 依据

- 2026-11-27 用户要求复核现有状态机，并参考以往 Claude Code / Codex 使用任务包 skill 的对话。
- 实测数据：14 个任务包中 11 个 active、3 个 archived；4 个带 `verification.md` 的任务仍停在 active；`reviews/acceptance.json` 为 0 个；文档型（`review_scope: []`）4 个。
- 已归档的 3 个都走 codex 原生一审 + `review_base` diff，人工验收入口从未被使用。
- 明细与代码位置见[复核结论](research.md)。

## 当前结论

- 4 条阻断级缺陷、7 条一致性缺陷，按 P0/P1 拆分见[实施计划](plan.md)。
- 用户已定：文档型任务的归档依据用「材料完整 + 用户确认」，不再要求实现 diff。
- 与 TB-DOCGOV-002 共享 `record-acceptance` 与归档门禁的改动点；本包已先落，002 只叠加 runtime 证据。
- 2026-11-27 已实施 P0-1～P0-3、P1-1、P1-2 与「格式审查」改名，回归 179 passed；证据见[验证记录](verification.md)。P1-3（可选命令说明）未做。

## 下一步

- 跑一次格式审查与归档：`docgov report-complete` → `docgov formal-review` → `docgov finalize`，用本包自身验证新门禁。
