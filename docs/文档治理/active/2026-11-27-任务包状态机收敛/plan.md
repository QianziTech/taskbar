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

### P0-1 按原交付目标判断完成

- 删除由 `review_scope: []` 推断整包为文档型任务的归档分支；该字段只决定本次审查输入。
- 独立文档交付按 README 中的原目标和验收条件核对；实施任务中的方案阶段仍保持 active，不能因文档审查 pass 结束原实施目标。
- 两类任务复用现有完成依据：有效的用户整体验收，或有效模型审查加已审查实现 diff / 用户明确归档要求。
- 删除 README 固定标题以及 verification.md / decisions.md 必须存在的硬门禁。验收结论可写在已有 README 中，实际交付与证据仍须核对。
- 保留既有路径、身份、当前材料、所需复检和归档后新增坏链接检查；不新增任务类型字段。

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
| `--user-request` 语义 | `SKILL.md` §5、`lifecycle.md:62` | 提供明确归档意图，替代 diff 要求；仍需当前有效模型审查及策略要求的复检 |
| `--reason` 必填 | `finalize.cancel/supersede`、`docgov.py` | 代码强制 `--reason`，与文档一致 |
| 正文状态口径 | `lifecycle.STATE_TO_BODY`、`BODY_TO_STATE` | 中间态不再统一写「进行中」，改为可回读的词：已报告待实现审查 / 待返工 / 审查受阻 / 待高级复检 / 实现审查中 |
| 状态时间 | `lifecycle.set_state` | 状态变化时写 `state_since`，`inspect` 输出；不改名、不清历史 |
| 术语 | 全仓 skill 文案与代码消息 | 中文统一为「低成本实现审查」，明确核对原验收条件、实际交付与证据；命令、配置键和机器状态保持兼容 |

### P1-2 返工与重开

- 新增 `docgov reopen --task <任务> --to active|needs_work --reason "<原话>"`：
  - 仅接受 `accepted`、`review_blocked`、`substantive_review_pending`；
  - 写 `reopened_on`、`reopen_reason`；给旧 acceptance.json 写入撤销标记并保留历史。
- 用于「已 accepted 又发现缺口」的场景，替代手改 frontmatter。
- 撤销后的人工验收不再作为当前完成依据；后续模型审查重新核验，缺失、失败、过期或缺少归档依据仍拒绝。
- 归档后的重复执行和恢复检查同样忽略已撤销人工验收，使用新的模型审查记录。

### P1-3 使用成本收敛

- SKILL §3、§6 明确 `prepare-review`、`bind`、`classify-followup` 是**可选工具**，不是每次收尾的必经步骤。
- 人工整体验收路径为 `record-acceptance → finalize`；模型审查路径从 `report-complete → formal-review` 开始，归档另按对应依据判断。

### 测试

- 独立文档任务无固定标题及 verification.md / decisions.md 时，凭用户整体验收，或模型审查加明确归档要求可归档。
- 实施任务即使把审查范围设为 []、模型误判文档阶段 pass，没有整包归档依据仍被拒绝。
- 人工验收后 reopen，再完成新实现与模型审查可归档；旧撤销记录保留，重复归档检查通过。
- 撤销人工验收后，模型记录缺失、失败、过期或未提供已审查 diff 均不能归档。
- 原有人工验收、确认与证据校验、取消/替代/归档终态限制保持。
- 新正文状态可回读，旧「已报告待格式审查」「格式审查中」仍可解析。

运行 skill 的完整 pytest 回归；所有状态变更和归档测试使用临时夹具，不推进真实任务。

## 风险与回退

- 程序不按标题或文件名猜测业务完成度。执行者、reviewer 或用户仍须按原目标逐项核对，不能将阶段性成果当作整包完成。
- 撤销记录只退出当前完成依据选择；未撤销但不合法或过期的人工记录仍按现有规则报错，不把错误当作通过。
- 中文命名调整保留旧正文映射，不改 formal-review、formal_review、formal.json 和配置键 formal；历史审查记录不批量改写。
- 变更集中在现有归档、审查、状态映射、提示与文案中，未新增状态、持久化结构或工作流。

## 验收标准

1. skill 完整 pytest 回归通过。
2. reopen 后模型路径可完成首次归档及归档重复检查，撤销记录保持原样。
3. 独立文档交付可按实际成果验收；文档阶段 pass 无法自动关闭实施任务。
4. 固定标题和过程文件名不再作为归档硬条件。
5. 对外中文名称、reviewer 提示与实际职责一致；旧命令、机器状态和历史正文兼容。
