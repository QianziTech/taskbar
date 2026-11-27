# 实施计划：任务包状态机收敛

> 状态：主体已实施；P0-3 已按本轮结论调整，P1-3 可选命令说明待实施
> 编制日期：2026-11-27
> 依据：[README](README.md)、[复核结论](research.md)

## 范围

修正 `plugins/taskbar/skills/documentation-governance/` 的状态与门禁，使三种真实存在的情形都能正确收尾：文档型交付、已交付未收尾、审查受阻后返工。

## 非目标

- 不新增状态枚举（不加 `blocked` / `delivered`），只在现有状态上修正语义与可达性。
- 不引入工作流引擎、事件日志、数据库；状态时间戳只写 frontmatter 一个字段。
- 不改 `review_base` diff 审查本身的规则。
- 不处理 TB-DOCGOV-002 的 runtime 证据；两者共享的 `record-acceptance` 由本包先改，002 再叠加。

## 实施步骤

### P0-1 文档型任务的归档依据（核心）

`finalize.gate_review` 增加独立分支，先于模型路径判断：

```text
scope 为空（review_scope: []）
  → 材料完整性：README 有 目标/依据/当前结论（或 归档说明）
                 且存在 verification.md 或 decisions.md
                 且无新增坏链接
  → 用户确认：reviews/acceptance.json 通过 validate_acceptance
  → 两者齐备才通过；缺 acceptance 时提示 docgov record-acceptance
```

- `_archive_basis` 对 `scope == []` 不再要求 `changes:diff`：改由上述分支处理。
- `--user-request` 仍可用于文档型，但**不再免除材料完整性**：只替代 acceptance 这一项。
- 文档型不再强制模型一审；已有 `formal.json` 保留，不作为归档必要条件。

### P0-2 状态语义与可执行提示

- `tasks.inspect`：新增 `gate_applicable`（state ∈ ARCHIVEABLE）与 `next_action`（可直接复制的命令）；`gate_ready` 在非终态返回 `null`，不再恒 false。
- `docgov inspect` 文本输出同步这两项；无归档阶段时不打印门禁问题清单。
- 补 `formal_review` 到 `inspect` 状态白名单（`tasks.py:46-49`）。
- `active` 提示先完成原任务实施与验证；`accepted` 的下一步根据已有归档依据判断，依据有效时直接提示 `finalize`。

### P0-3 保持人工验收独立入口（本轮调整）

- `report-complete` 只登记候选完成；撤回人工验收必须先报告完成的要求。
- `review.record_acceptance` 允许从 `active`、`implementation_reported`、`needs_work`、`formal_review`、`review_blocked`、`substantive_review_pending`、`accepted` 记录用户整体验收，仍拒绝取消、替代和归档终态。
- 归档路径仍要求 acceptance 完整（用户原话 + 证据 + 逐条 criteria），不因来源变化放宽。

### P1-1 文档与实现对齐

| 项 | 位置 | 处理 |
| --- | --- | --- |
| `formal_review` 是否驻留 | `references/lifecycle.md:53` | 改为「等待原生 reviewer 期间驻留，回填后离开」 |
| `--user-request` 语义 | `SKILL.md` §5、`lifecycle.md:62` | 明确它替代的是 diff/acceptance 依据，仍需材料完整与既有审查记录有效 |
| `--reason` 必填 | `finalize.cancel/supersede`、`docgov.py` | 代码强制 `--reason`，与文档一致 |
| 正文状态口径 | `lifecycle.STATE_TO_BODY`、`BODY_TO_STATE` | 中间态不再统一写「进行中」，改为可回读的词：已报告待一审 / 待返工 / 审查受阻 / 待高级复检 / 审查中 |
| 状态时间 | `lifecycle.set_state` | 状态变化时写 `state_since`，`inspect` 输出；不改名、不清历史 |
| 术语 | 全仓 skill 文案与代码消息 | 「一审 / 形式审查」统一改称「格式审查」，避免把一致性核对说成实质审查 |

### P1-2 返工与重开

- 新增 `docgov reopen --task <任务> --to active|needs_work --reason "<原话>"`：
  - 仅接受 `accepted`、`review_blocked`、`substantive_review_pending`；
  - 写 `reopened_on`、`reopen_reason`，清 `archived_on`；不动已有审查记录（基线变化会让旧记录自然失效）。
- 用于「已 accepted 又发现缺口」的场景，替代手改 frontmatter。

### P1-3 使用成本收敛

- SKILL §3、§6 明确 `prepare-review`、`bind`、`classify-followup` 是**可选工具**，不是每次收尾的必经步骤。
- 人工整体验收路径为 `record-acceptance → finalize`；模型审查路径从 `report-complete → formal-review` 开始，归档另按对应依据判断。

### 测试

新增 `tests/test_state_machine.py`：

1. 文档型 + 材料齐 + acceptance → finalize archived。
2. 文档型缺 `verification.md`/`decisions.md` → 拒绝。
3. 文档型无 acceptance、无 `--user-request` → 拒绝并给出 `record-acceptance` 提示。
4. 文档型带 `--user-request` 但材料不全 → 仍拒绝（不能只凭口供）。
5. `record-acceptance` 从 `active`、`review_blocked` 均可 recorded；缺用户确认或依据时拒绝，取消/替代/归档终态仍拒绝。
6. `inspect` 对 active 返回 `gate_applicable=false`、`gate_ready=null`、`next_action` 非空。
7. `cancel` 缺 `--reason` → 报错。
8. `reopen` accepted → active，`reopened_on`/`reopen_reason` 落盘；不适用于 `archived`。
9. 正文状态回读：`set_state` 后 `body_status` 能映射回同一机器状态。

回归：`python -m pytest tests -q` 全绿；现存 3 个归档包不受影响。

## 风险与回退

- **文档型放开后变成无人复核**：材料完整性是硬校验（缺 verification/decisions 直接拒绝），且必须有用户原话；模型审查仍可手动跑。
- **`gate_ready: null` 影响调用方**：`inspect --json` 的消费方（TaskBar 看板）需按 `gate_applicable` 判断；本次同时更新 `docs/README.md` 与模块说明。
- **正文状态词变化影响旧任务**：`BODY_TO_STATE` 保留旧词映射，旧 README 仍可推导；只新增词，不删。
- **回退**：改动集中在 `lifecycle.py`、`tasks.py`、`review.py`、`finalize.py`、`docgov.py` + 4 份文案 + 新增测试文件，按文件撤销即可。

## 验收标准

1. `python -m pytest tests -q` 全绿，含新增 9 个用例。
2. 文档型包（用夹具构造）能走完 `record-acceptance → finalize`；材料不全时被拒。
3. `inspect` 对 active 任务不再报告「缺 diff」，改为 `next_action`。
4. 三个已归档包 `gate_review` 仍通过，`inspect` 结果不变。
5. 文案与实现逐条对得上：`formal_review` 驻留、`--user-request` 语义、`--reason` 必填、正文状态词。
