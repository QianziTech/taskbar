# 状态机复核

## 问题

现有 `documentation-governance` 状态机（`active → implementation_reported → accepted → archived`，另含 `needs_work` / `review_blocked` / `substantive_review_pending` / `formal_review` / `canceled` / `superseded`）是否真的在支撑任务收尾，还是只在特定类型的任务上可用？

## 实测现状

| 观察 | 数据 | 含义 |
| --- | --- | --- |
| 任务包分布 | 14 个包，11 active / 3 archived | 归档只发生在 skill 自己的早期任务上 |
| 带 `verification.md` 仍 active | 4 个（TB-INGEST-001、TB-ARCH-001、TB-INIT-001、TB-BOARD-001） | 已交付但未进入收尾流程 |
| `reviews/acceptance.json` | 0 个 | 人工验收入口从未被使用 |
| 已归档 3 个 | 均 codex 原生一审 + `review_base` diff | 唯一跑通的路径是模型审查 |
| 文档型任务（`review_scope: []`） | 4 个（TB-READ-001、TB-DSH-001、TB-DOCREPO-001、TB-DOCGOV-002） | 模型路径下不可归档 |

会话旁证：Codex 侧约束说明里已出现「`gate_ready: false` 在没有已审查实现/形式证据时是预期，不是文档问题」，说明该指标被当作噪声处理；同一批 TaskBar 会话中出现 2 次「无法获取任务锁」。

## 阻断级缺陷（P0）

1. **文档型任务结构性不可归档**
   `finalize._archive_basis` 要求 `package["scope"]` 非空且存在 `changes:diff`；`review_scope: []` 的任务永不产生 diff。`evidence.capture` 又禁止把任务目录声明为范围（`path.is_relative_to(task_dir)` 直接报 `TaskError`）。结果是：交付物是文档的任务走到 `accepted` 后无法归档，只能靠用户口供或 `--user-request`。
2. **`accepted` 与 `archived` 之间缺依据状态**
   两者差的是一份 diff 或一次确认，状态机不表达；任务于是停在 `accepted` 或干脆不进入流程。
3. **`gate_ready` 对非终态恒为 false**
   `tasks.inspect` 对 active 任务也跑完整归档门禁，必然报「缺 `reviews/formal.json`」「缺已审查 diff」，把「还没到归档阶段」显示成「门禁不过」。
4. **人工验收前置报告要求已撤回（2026-11-27 复核）**
   初版把 `record-acceptance` 可从 `active` 直接进入 `accepted` 视为缺陷，但 `report-complete` 仅检查路径与状态、写回 README，不核验实现、diff 或验收证据；补跑它无法证明任务已经完成。人工整体验收沿用独立入口，仍须用户明确确认原任务整体验收通过并提供依据，不把阶段完成或 Agent 自称完成作为验收。

## 一致性缺陷（P1）

5. `lifecycle.md` 称 `formal_review`「仅为旧状态兼容保留，当前同步命令不驻留此状态」，实际 `formal.py:178` 在等待原生 reviewer 时就写入该状态。
6. `SKILL.md` 称 `finalize --user-request`「不跳过既有验收」，实际 `_archive_basis` 收到该参数直接返回空问题列表，跳过的是 diff 门禁。
7. `lifecycle.md` 要求「取消/替代保留明确终态原因」，`cancel`/`supersede` 的 `--reason` 却是可选。
8. 正文「阻塞」映射到机器状态 `active`（`lifecycle.py:50`），而 `review_blocked` 又写回正文「阻塞」，往返不成立；`implementation_reported`/`needs_work`/`substantive_review_pending` 一律写「进行中」，人眼分不出阶段。
9. `tasks.inspect` 的状态白名单漏了 `formal_review`（`tasks.py:46-49`）。
10. 状态无时间戳、无历史，只有 `archived_on`/`canceled_on`，回答不了「卡了多久」「何时 accepted」。
11. 没有 reopen 或受限 `state set`：`adopt` 在已有合法状态时 no-op，状态写错只能手改 frontmatter，而手改会静默改变审查基线。
12. 术语把低成本一致性核对说成「一审 / 形式审查」，实际深度只是格式与一致性检查，容易让人以为已有实质审查。已统一改称「格式审查」。

## 技能使用记录分析

除仓库产物外，还核对了本机 Codex / Claude Code 会话中实际调用 docgov 的痕迹。可用证据只有两类：仓库内的审查记录与任务 README，以及会话里的命令调用与输出。

### 命令与分支覆盖

| 命令 / 分支 | 实际使用 | 证据 |
| --- | --- | --- |
| `report-complete` | 用过（3 个归档任务必经） | 3 份 `formal.json` 存在且 `protocol_version: 2` |
| `formal-review` | 3 次，全部 pass | `automatic=False`、`rework_count=0`、reviewer `inherit-current` |
| `finalize` | 3 次 | `archived_on: 2026-11-10` ×3 |
| `record-acceptance` | **0 次** | 全仓库无 `acceptance.json` |
| `substantive-review` / `record-review` | **0 次** | 无 `substantive.json` |
| `prepare-review` 快照 | **0 次** | 无 `reviews/input-packages/` |
| Hook / `DOCGOV_COMPLETE` 自动流程 | **0 次** | 所有审查 `automatic=False` |
| `needs_work` / `review_blocked` / 返工 | **0 次** | 无 fail 记录，`rework_count` 恒为 0 |
| `cancel` / `supersede` | **0 次** | 无终态原因字段 |

结论：**只有「小型代码任务 + 手工 codex 一审」这一条线被真实跑过**。失败分支、返工循环、人工验收、Hook、大材料诊断全部只是设计出来的路径，没有一次实际执行。这也解释了为什么文档型不可归档、`gate_ready` 噪声这类问题一直没被发现——它们都落在这条线之外。

### 任务停留

| 观察 | 数据 |
| --- | --- |
| 归档耗时 | 3 个包均 2026-11-09 立项、2026-11-10 归档，一天内走完 |
| 长期停留 | 8 个 active 包自 2026-11-08～11-12 后再无状态推进（14～19 天） |
| 已交付未收尾 | 4 个带 `verification.md` 的包仍是 `active`，正文状态是自由描述（「进行中；飞书发布…已实现，真实账号验收待完成」） |

### 使用方式本身的问题

1. **状态推进依赖一次完整模型审查**：报告完成、预检、一审、diff 门禁四步里任何一步缺失，任务就停在 `active`，而 `active` 又同时表示「刚立项」和「做完了没走流程」，看板上无法区分。
2. **正文状态被当成进度条**：8 个包的状态更新写在正文的「进行中；……」里，机器状态没变。状态机实际上被绕开了。
3. **只会跑通一次**：3 个包结构相同（小、单仓库、有明确 base）。换成文档交付、跨仓库、先上线后建包或大材料时，流程一次都没走完。
4. **可选命令与流程步骤混在一起**：`prepare-review`、`bind`、`classify-followup` 在 SKILL 里出现频次与实际使用不成比例，会话中经常被当作必跑步骤，产生空转。

## 与 TB-DOCGOV-002 的交互


- `evidence/` 纳入 `capture` 会改变 `input_sha`：先 `record-acceptance`、后补 runtime 证据，会让验收记录直接失效。顺序必须是「先落证据、再验收」。
- `field-runtime` 免 diff 与「文档型免 diff」是两件事：前者要求有运行证据，后者交付物就是文档；共用一个开关会导致「文档任务贴段日志就归档」。
- 本包先落，002 后落，避免 `record-acceptance` 语义被连续改两次。

## 决策：文档型任务的归档依据

- 状态：已接受（2026-11-27 用户选择）
- 上下文：`review_scope: []` 的任务以文档为交付物，没有实现 diff 可审；当前门禁把它们永久挡在 `active`。
- 选择：**材料完整 + 用户确认**。材料完整性由门禁自动校验（README 四段齐全、`verification.md` 或 `decisions.md` 至少一个、无新增坏链接、正文状态行存在）；用户确认沿用 `reviews/acceptance.json` 的原话 + 逐条 criteria。
- 未采用「用 docs 提交 diff 作为依据」：需要放开「任务目录不得作为审查范围」的限制，等于给文档包再开一条实现审查路径，收益低于成本。
- 后果：文档型任务不再走模型一审归档；模型审查仍可手动跑，结果保留但不作为归档必要项。口供风险由材料完整性校验与逐条 criteria 抵消。

## 来源与证据

- `scripts/core/lifecycle.py`：`STATES`、`REVIEW_POLICIES`、`BODY_TO_STATE:50`、`set_state`。
- `scripts/core/tasks.py`：`inspect` 状态白名单与 `gate_review` 调用、`report_complete`、`adopt`。
- `scripts/core/formal.py:160-214`：状态推进与 `formal_review` 写入、返工计数。
- `scripts/core/review.py:146-179`：`validate_acceptance`、`record_acceptance`。
- `scripts/core/finalize.py:156-186`：`_archive_basis`；`:189-263`：`gate_review`；`:267-385`：`TaskLock`。
- `scripts/core/evidence.py:56-260`：`capture` 的范围与 diff 约束。
- `docs/**/README.md` 的 `state` 实测统计（2026-11-27）。
