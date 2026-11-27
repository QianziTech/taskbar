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

- 初版按 P0/P1 拆分见[实施计划](plan.md)；本轮已纠正 P0-3，人工整体验收可以从 active 直接记录。
- 用户已定：文档型任务的归档依据用「材料完整 + 用户确认」，不再要求实现 diff。
- 与 TB-DOCGOV-002 共享 `record-acceptance` 与归档门禁的改动点；本包已先落，002 只叠加 runtime 证据。
- 2026-11-27 已实施 P0-1～P0-3、P1-1、P1-2 与「格式审查」改名，回归 179 passed；证据见[验证记录](verification.md)。P1-3（可选命令说明）未做。
- 2026-11-27 后续核对 `report-complete` 调用链后，撤回人工验收的前置报告要求；该命令只登记候选完成。`inspect` 对未完成任务提示继续实施与验证，对已有有效验收依据的任务直接提示归档。完整回归 185 passed；本轮只调整这条路径，其余设计问题仍待复核。

## 下一步

- 继续复核本分支其余设计问题；本轮局部修正不代表整包验收完成，暂不进入归档流程。
