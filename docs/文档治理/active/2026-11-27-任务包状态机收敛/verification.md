# 验证记录

## 结果

已实施并回归通过：

- P0-1 文档型任务的归档依据改为「材料完整 + 用户确认」；`--user-request` 不再绕过当前基线格式审查。
- P0-2 `inspect` 增加 `gate_applicable`、`next_action`，非归档状态不再报门禁失败；补 `formal_review` 白名单。
- P0-3 `record-acceptance` 拒绝从 `active` 写入，须先 `report-complete`。
- P1-1 文案与实现对齐（`formal_review` 驻留说明、`--reason` 必填、正文状态可回读、`state_since`）。
- P1-2 新增 `docgov reopen`，退回实施态并撤销旧现场验收。
- 命名：原「一审 / 形式审查」统一改为「格式审查」，状态词同步为「已报告待格式审查」「格式审查中」。

未实施：P1-3 可选命令（`prepare-review` / `bind` / `classify-followup`）的使用条件说明。

## 命令与输出摘要

```text
cd plugins/taskbar/skills/documentation-governance
py -X utf8 -m pytest tests -q
→ 179 passed in 71.70s（原 169 + 新增 test_state_machine.py 10 例）
```

```text
py -X utf8 plugins/taskbar/skills/documentation-governance/scripts/docgov.py \
  inspect --task "docs/文档治理/active/2026-11-27-任务包状态机收敛"
→ state: active
   gate_applicable: False
   gate_ready: -
   next_action: docgov report-complete --task ...
```

## 代码与提交依据

- 分支：`feat/tb-docgov-003-state-machine`（未合入 master，未推送）。
- 代码：`core/lifecycle.py`（正文状态词、`state_since`）、`core/tasks.py`（`gate_applicable`、`next_action`、白名单）、`core/review.py`（`ACCEPTANCE_FROM`、撤销校验）、`core/finalize.py`（文档型分支、`reopen`、`--reason` 必填）、`core/evidence.py`（基线排除 `state_since`）、`docgov.py`（`reopen` 子命令、参数）。
- 文案：`SKILL.md`、`references/lifecycle.md`、`references/review-protocol.md`、`references/task-document-templates.md`、`references/harness-adapters.md`、`README.md`、hooks 三份说明。
- 测试：新增 `tests/test_state_machine.py`；`tests/test_implementation_review.py` 两处断言随归档依据变更更新（保证仍未放行无确认归档）。

## 页面/运行/批准证据

- `test_doc_task_archives_with_materials_and_confirmation`：文档型 + 材料齐 + acceptance → `archived`。
- `test_doc_task_requires_user_confirmation`、`test_doc_task_archive_request_needs_current_review`：只有格式审查 pass 或只有归档要求 → `blocked`。
- `test_acceptance_rejects_active_task`：`active` 直接验收被拒，`report-complete` 后可记录。
- `test_reopen_revokes_acceptance_and_blocks_archive`：reopen 后 acceptance 带 `revoked_on`，门禁报「撤销」。
- `test_body_status_round_trips_for_live_states`：七个非终态正文词可回读为同一机器状态。

## 未完成项与残余风险

- P1-3 未做：`prepare-review`、`bind`、`classify-followup` 仍可能被当成必经步骤。
- `gate_ready` 由 `false` 改为 `null`：已确认 `packages/taskbar-cli` 无 `gate_ready` 消费点，当前无破坏面。
- 旧任务正文状态是自由描述（如「进行中；飞书发布…」），仍无法自动推导，需 `adopt --state`。
- 真实文档型包的端到端归档未实跑；建议用 TB-DOCGOV-002 作为首个对象，但它依赖本包先落。
- TB-DOCGOV-002 的 runtime 证据尚未实施；其 `record-acceptance` 语义已由本包定型，002 只叠加证据类型。
