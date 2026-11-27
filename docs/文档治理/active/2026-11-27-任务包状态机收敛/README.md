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

> 状态：进行中（本轮三项修正已完成，193 项回归通过）
> 立项日期：2026-11-27
> 最近更新：2026-11-27

## 目标

让任务状态与实际交付进度一致：未到归档阶段时清楚提示下一步，原任务整体验收后能顺利收尾，重开后可采用新的有效验收依据。

## 依据

- 2026-11-27 用户要求复核现有状态机，并参考以往 Claude Code / Codex 使用任务包 skill 的对话。
- 初版统计只覆盖本仓库当时的 14 个任务包，不能外推 skill 的全部使用历史；有 verification.md 不等于整包已交付，空 review_scope 也不能判定任务类型。
- 本轮用户明确要求修复 reopen 后模型路径被旧撤销记录阻断、纠正任务类型与固定格式门禁，并对齐低成本实现审查名称。
- 明细与代码位置见[复核结论](research.md)。

## 当前结论

- 初版按 P0/P1 拆分见[实施计划](plan.md)；本轮已纠正 P0-3，人工整体验收可以从 active 直接记录。
- 独立文档交付按原目标验收，可使用用户整体验收或模型审查加明确归档要求；实施任务中的文档阶段仍保持 active。review_scope 只管审查输入，不增加任务类型字段。
- 与 TB-DOCGOV-002 共享 `record-acceptance` 与归档门禁的改动点；本包已先落，002 只叠加 runtime 证据。
- report-complete 仅登记候选完成，人工整体验收无需先补报；inspect 按当前依据提示下一步。前一轮完整回归 185 passed。
- 本轮撤销旧人工验收后允许重新走模型路径，并覆盖归档重复检查；移除空 scope 特例及固定标题、过程文件门禁；中文统一为「低成本实现审查」，旧命令和机器状态保持兼容。完整回归 193 passed，见[验证记录](verification.md)。
- P1-3 的可选命令说明仍待完成；runtime 证据策略尚未实施。

## 下一步

- 按剩余范围接续可选命令说明；本轮未对真实任务执行验收或归档。
