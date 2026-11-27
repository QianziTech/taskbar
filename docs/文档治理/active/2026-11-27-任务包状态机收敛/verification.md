# 验证记录

## 结果

本轮三个修正已完成：

- reopen 后的 acceptance.json 保留撤销记录；首次归档、归档重复执行和恢复检查改用新的有效模型审查依据，不再被旧撤销记录阻断。
- review_scope 仅控制审查输入。删除空 scope 的任务类型推断和归档特例，删除固定标题以及 verification.md / decisions.md 必须存在的硬门禁；原目标与整体验收要求保持。
- 对外中文名称统一为「低成本实现审查」，明确核对原验收条件、实际交付和证据。formal-review、formal_review、formal.json 及配置键 formal 保持不变；旧正文状态保留读取兼容。

前一轮已恢复从 active 直接记录人工整体验收；本轮继续保留用户确认、验收依据、材料一致性和终态限制。

## 命令与输出摘要

在 `plugins/taskbar/skills/documentation-governance` 执行：

```text
py -X utf8 -m pytest tests/test_state_machine.py tests/test_implementation_review.py tests/test_review_capacity_acceptance.py -q -p no:cacheprovider
→ 72 passed in 60.51s

py -X utf8 -m pytest tests -q -p no:cacheprovider
→ 193 passed in 85.27s
```

## 相关场景

- `test_reopened_manual_acceptance_can_finish_with_model_review`：人工验收 → reopen → 新实现及模型 pass → archived；旧撤销记录字节不变，从原 active 路径和 archive 路径重复 finalize 均返回 already_archived。
- `test_revoked_acceptance_does_not_replace_model_evidence`：模型记录缺失、fail、过期、未提供实现 diff 四种情形仍被拒绝。
- `test_document_deliverable_can_archive_without_fixed_template`：无固定标题、verification.md、decisions.md，独立文档交付可凭用户整体验收，或模型 pass 加明确归档要求收尾。
- `test_document_stage_pass_does_not_archive_unimplemented_task`：实施任务将 review_scope 设为空且模拟 reviewer 误判阶段 pass，仍因缺整包归档依据而保留 active。
- `test_user_archive_request_does_not_bypass_review`：用户归档意图仍不能跳过有效模型审查。
- `test_legacy_review_status_remains_readable`：旧「已报告待格式审查」「格式审查中」可继续读取；写回使用「已报告待实现审查」「实现审查中」。

## 实现与边界

- 主要代码位于 `core/finalize.py`、`core/lifecycle.py`、`core/provider.py`；相关 CLI、Hook、协议与任务材料已同步文案。
- 测试使用临时任务和明确的 reviewer 替身，验证生命周期与归档规则；未调用真实 reviewer，也未归档真实任务。
- P1-3 的可选命令说明仍待完成，runtime 证据策略尚未实施。本轮三项修正不代表这些后续范围已交付。
