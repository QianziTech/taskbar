# 状态机复核

## 问题

现有 `documentation-governance` 状态机（`active → implementation_reported → accepted → archived`，另含 `needs_work` / `review_blocked` / `substantive_review_pending` / `formal_review` / `canceled` / `superseded`）是否真的在支撑任务收尾，还是只在特定类型的任务上可用？

## 初版局部样本与本轮纠正

下列数量来自初版对 TaskBar 本仓库的扫描，不能外推为 skill 在所有项目、所有会话中的调用次数。

| 观察 | 数据 | 含义 |
| --- | --- | --- |
| 任务包分布 | 14 个包，11 active / 3 archived | 归档只发生在 skill 自己的早期任务上 |
| 带 `verification.md` 仍 active | 4 个（TB-INGEST-001、TB-ARCH-001、TB-INIT-001、TB-BOARD-001） | 有阶段验证记录；是否完成仍需对照原目标和剩余验收 |
| `reviews/acceptance.json` | 0 个 | 本仓库样本未见人工验收记录 |
| 已归档 3 个 | 均 codex 原生一审 + `review_base` diff | 这三个样本采用模型审查路径 |
| 审查范围为空的任务（`review_scope: []`） | 4 个（TB-READ-001、TB-DSH-001、TB-DOCREPO-001、TB-DOCGOV-002） | 仅说明当前审查输入；不能据此判断整包交付类型 |

会话旁证：Codex 侧约束说明里已出现「`gate_ready: false` 在没有已审查实现/形式证据时是预期，不是文档问题」，说明该指标被当作噪声处理；同一批 TaskBar 会话中出现 2 次「无法获取任务锁」。

## 初版问题与修正结论（P0）

1. **审查范围不能代替交付类型（本轮修正）**
   初版把 `review_scope: []` 当作文档型任务并增加特例，这是错误的类型推断。独立文档交付和实施任务的文档阶段都可能使用空 scope。独立文档可以沿用用户整体验收或模型审查加明确归档要求收尾；实施任务不能因方案阶段 pass 自动归档。本轮删除空 scope 特例和固定标题、过程文件存在性硬门禁，继续按原目标与实际验收依据判断。
2. **审查通过与整包归档依据分别判断**
   accepted 表示当前审查通过，归档还需核对整包完成依据；二者不同并不意味着要新增一个状态。通过 gate_applicable、gate_ready 和 next_action 说明当前阶段及缺口即可。
3. **`gate_ready` 对非终态恒为 false**
   `tasks.inspect` 对 active 任务也跑完整归档门禁，必然报「缺 `reviews/formal.json`」「缺已审查 diff」，把「还没到归档阶段」显示成「门禁不过」。
4. **人工验收前置报告要求已撤回（2026-11-27 复核）**
   初版把 `record-acceptance` 可从 `active` 直接进入 `accepted` 视为缺陷，但 `report-complete` 仅检查路径与状态、写回 README，不核验实现、diff 或验收证据；补跑它无法证明任务已经完成。人工整体验收沿用独立入口，仍须用户明确确认原任务整体验收通过并提供依据，不把阶段完成或 Agent 自称完成作为验收。

## 初版一致性观察与后续修正（P1）

5. `lifecycle.md` 称 `formal_review`「仅为旧状态兼容保留，当前同步命令不驻留此状态」，实际 `formal.py:178` 在等待原生 reviewer 时就写入该状态。
6. `SKILL.md` 称 `finalize --user-request`「不跳过既有验收」，实际 `_archive_basis` 收到该参数直接返回空问题列表，跳过的是 diff 门禁。
7. `lifecycle.md` 要求「取消/替代保留明确终态原因」，`cancel`/`supersede` 的 `--reason` 却是可选。
8. 正文「阻塞」映射到机器状态 `active`（`lifecycle.py:50`），而 `review_blocked` 又写回正文「阻塞」，往返不成立；`implementation_reported`/`needs_work`/`substantive_review_pending` 一律写「进行中」，人眼分不出阶段。
9. `tasks.inspect` 的状态白名单漏了 `formal_review`（`tasks.py:46-49`）。
10. 状态无时间戳、无历史，只有 `archived_on`/`canceled_on`，回答不了「卡了多久」「何时 accepted」。
11. 初版缺少 reopen：`adopt` 在已有合法状态时 no-op。本分支已补受限退回入口，撤销旧人工验收；本轮继续修复后续模型路径，生命周期状态本身不作为实现材料变化。
12. 初版改称「格式审查」与原需求不符：这一层实际由低成本模型对照原验收条件、实际交付和证据核对，代码任务会读取实现。本轮统一为「低成本实现审查」，保留 formal-review 等命令和记录键，以及旧正文状态的读取兼容。

## 初版产物统计的适用边界

本轮重新核对了 Codex 历史库与 Claude Code 会话：9 月 21 日有 Stop Hook 触发审查，11 月 6 日有审查发现导出统计及状态映射错误后的返工，11 月 17 日有运行日志补证和失败回填。此前“这些路径从未使用”的结论不成立。下表仅保留初版本仓库产物观察，不据此推导全局使用频率。

### 本仓库产物观察

| 命令 / 分支 | 初版样本观察 | 证据 |
| --- | --- | --- |
| `report-complete` | 用过（3 个归档任务必经） | 3 份 `formal.json` 存在且 `protocol_version: 2` |
| `formal-review` | 3 份 pass 记录，不能据此统计调用次数 | `automatic=False`、`rework_count=0`、reviewer `inherit-current` |
| `finalize` | 3 个归档结果 | `archived_on: 2026-11-10` ×3 |
| `record-acceptance` | 样本无记录 | 本仓库当时未见 `acceptance.json` |
| `substantive-review` / `record-review` | 样本无记录 | 未见 `substantive.json` |
| `prepare-review` 快照 | 未统计调用次数 | 无特定目录不能证明未调用 |
| Hook / `DOCGOV_COMPLETE` 自动流程 | 这 3 份审查为手动 | 样本记录 `automatic=False` |
| `needs_work` / `review_blocked` / 返工 | 样本未见 fail | 不能代表其他项目或历史会话 |
| `cancel` / `supersede` | 样本无终态记录 | 未见终态原因字段 |

结论：当前仓库样本不足以评价 skill 的全部使用路径。历史已经支持低成本实现核对、误归档防护和独立人工验收的必要性；本轮修复依据是已复现的路径阻断与错误类型推断。

### 任务停留

| 观察 | 数据 |
| --- | --- |
| 归档耗时 | 3 个包均 2026-11-09 立项、2026-11-10 归档，一天内走完 |
| 长期停留 | 8 个 active 包自 2026-11-08～11-12 后再无状态推进（14～19 天） |
| 存在验证记录但仍 active | 4 个带 `verification.md` 的包仍是 `active`，正文状态是自由描述（「进行中；飞书发布…已实现，真实账号验收待完成」） |

### 初版推断的修正

1. 人工整体验收已有独立路径，不能把所有 active 任务都归因于未跑模型流程；仍缺现场验收的任务应继续保持 active。
2. 正文可以记录阶段进度，机器状态表达生命周期；无需把每个阶段都新增为状态。
3. 文档型与实施型须按原目标区分，材料规模和源码仓库数量不决定任务是否完成。
4. 可选命令的使用条件仍应按原范围说明，不因命令存在就视为必跑步骤。

## 与 TB-DOCGOV-002 的交互


- `evidence/` 纳入 `capture` 会改变 `input_sha`：先 `record-acceptance`、后补 runtime 证据，会让验收记录直接失效。顺序必须是「先落证据、再验收」。
- field-runtime 仍是待实施的证据策略；独立文档交付复用已有整体验收路径，不再设置按空 scope 免 diff 的特例。
- 本包先落，002 后落，避免 `record-acceptance` 语义被连续改两次。

## 本轮决策

- 整包完成按原目标与验收条件判断。移除由空 review_scope 自动定义任务类型的分支，不新增类型字段。
- 固定标题、verification.md / decisions.md 文件名只是组织建议，验收结论可以写在已有 README 中；其存在与否不能代替实际成果核对。
- reopen 撤销旧人工验收后保留记录，但后续归档转入当前模型审查路径，重复归档和恢复检查采用相同选择。模型结果缺失、失败、过期或归档依据不足仍不通过。
- 中文名称统一为低成本实现审查；机械预检与高级复检职责分别保留，命令、配置键和机器状态保持兼容。

## 来源与证据

- `scripts/core/lifecycle.py`：`STATES`、`REVIEW_POLICIES`、`BODY_TO_STATE:50`、`set_state`。
- `scripts/core/tasks.py`：`inspect` 状态白名单与 `gate_review` 调用、`report_complete`、`adopt`。
- `scripts/core/formal.py`：状态推进与 `formal_review` 写入、返工计数。
- `scripts/core/review.py`：`validate_acceptance`、`record_acceptance`。
- `scripts/core/finalize.py`：`_archive_basis`、`gate_review`、`_verify_archive_target`、`reopen`。
- `scripts/core/evidence.py`：`capture` 的范围与 diff 约束。
- `docs/**/README.md` 的 `state` 实测统计（2026-11-27）。
