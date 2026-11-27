# 实施计划：runtime 证据与 field-runtime 策略

> 状态：待批准实施（本文件只定方案，未改代码与文案）
> 编制日期：2026-11-27
> 依据：[README](README.md)、[评估与约束](research.md)「实施形态」

## 范围

在 `plugins/taskbar/skills/documentation-governance/` 内落地 research.md 的 5 项实施形态，使「先上线、后建包」的任务可以用生产运行证据逐条收尾，而不是只能补一份拿不到 diff 的静态审查。

- 新增证据类型 `runtime:<id>` 与结构化文件 `evidence/runtime-<id>.json`。
- `record-acceptance` 支持逐条 criteria（runtime 或人工），**仍强制要求用户明确确认原话**。
- 新增审查策略 `field-runtime`：没有 `review_base` / 实现 diff 也可归档，但必须有有效 runtime 证据。
- `finalize` 校验证据文件存在、字段完整、窗口合法、版本非空、无回滚、触发量大于 0。
- 同步 SKILL 与 references 文案，把「部署事件」与「观察窗口内的运行证据」分开表述。

## 非目标

- 不建日志采集、不对接监控平台、不新增调度与审计框架（`AGENTS.md` 边界）。
- 不用 runtime 证据替代范围一致性、展示可读性、权限合规类验收项。
- 不改动 `review_base` 生成本地 diff 的既有模型审查路径；旧任务行为不变。
- 不在本任务内试跑真实线上任务：仓库当前没有「已上线且日志可查」的对象，试跑列为剩余项。
- 不在本任务内重构状态机：状态机缺陷见 research.md「状态机复核」，需另行批准（见下节）。

## 现状约束（2026-11-27 复核）

- 本任务属文档型（`review_scope: []`），当前状态机下模型路径无法归档：`_archive_basis` 要 diff，而 `capture` 不允许把任务目录声明为范围。本任务最终只能走 `record-acceptance` 或 `finalize --user-request`。
- `field-runtime` 与「文档型免 diff」必须分开：前者要求有运行证据，后者交付物就是文档。合并会导致「贴一段日志就归档」。
- `evidence/` 纳入快照会改变 `input_sha`，因此顺序固定为「先落 runtime 证据 → 再审查/验收」，否则验收记录立刻失效。
- 阻断级状态机缺陷（文档型不可归档、`gate_ready` 噪声、`record-acceptance` 可从 `active` 直进 `accepted`）不在本计划内，需单独批准后再改。

## 需求追踪矩阵

| 需求（research 实施形态） | 实施步骤 | 验收项 | 验证证据 |
| --- | --- | --- | --- |
| 1 证据类型 `runtime:<id>` | S1、S2 | 引用 `runtime:<id>` 能解析到文件；文件不合规时审查/归档被拒 | `tests/test_runtime_evidence.py` 正反用例 |
| 2 逐条 record-acceptance | S4 | 允许逐条 criteria + uncovered；缺用户原话仍报错 | 用例 `test_acceptance_still_requires_user_confirmation` |
| 3 策略 `field-runtime` | S3、S6 | 无 base 无 diff 可归档；缺 runtime 证据被拒 | 用例 `test_field_runtime_archives_without_diff` |
| 4 finalize 校验 | S5 | 零流量、含回滚、未来窗口、版本为空均被拒 | 参数化负例 |
| 5 禁止清单 | S5、S7 | 文案与门禁一致：未部署/无流量/版本不符/窗口内回滚不得收尾 | SKILL §4 与 `gate_review` 分支对照 |

## 实施步骤

### S1 数据契约：`evidence/runtime-<id>.json`

```json
{
  "id": "dashboard-prod",
  "system": "Loki prod / datasource grafana-prod",
  "version": "taskbar-cli@0.3.1 (commit 1a2b3c4)",
  "window": {"from": "2026-11-20T00:00:00Z", "to": "2026-11-26T00:00:00Z"},
  "trigger": {"metric": "http_requests_total{route=\"/api/tasks\"}",
              "query": "sum(increase(http_requests_total{route=\"/api/tasks\"}[6d]))", "value": 18432},
  "success": {"metric": "2xx/total", "query": "sum(rate(...{status=~\"2..\"})) / sum(rate(...))", "value": 0.9985},
  "errors": {"metric": "5xx rate", "query": "sum(rate(...{status=~\"5..\"}))", "value": 0},
  "rollbacks": 0,
  "location": "https://grafana.prod/d/abc（数据保留 90 天）",
  "uncovered": ["并发 > 200 的写入路径窗口内未触发"]
}
```

确定性判据（全部满足才算有效证据）：

| 判据 | 规则 | 失败含义 |
| --- | --- | --- |
| 身份 | `id` 匹配 `^[a-z0-9][a-z0-9._-]*$`，且等于文件名中的 `<id>` | 引用与文件不对应 |
| 系统 | `system` 非空字符串 | 无法定位数据来源 |
| 版本可归因 | `version` 非空且 ≥4 字符（应含 release/commit） | 「现在正常」无法归因到交付版本 |
| 窗口合法 | `from`/`to` 为 ISO-8601，`from < to`，跨度 ≥ 1 小时，`to` 不晚于当前时间（容差 5 分钟） | 未来窗口或空窗口不可复核 |
| 路径被触发 | `trigger.metric`/`query` 非空，`trigger.value` 为数值且 `> 0` | 零流量也是零错误 |
| 结果可量化 | `success`、`errors` 各有非空 `metric`/`query` 与数值 `value` | 只有 error=0 会掩盖静默失败 |
| 无回滚 | `rollbacks` 为整数且 `== 0` | 窗口内回滚则窗口作废 |
| 未覆盖项 | `uncovered` 必须存在且为字符串数组（可空） | 未声明覆盖边界视为整包替代 |
| 可复核位置 | `location` 非空 | 事后无法复核等于不可验证 |

### S2 采集与证据解析

- 新增 `scripts/core/runtime.py`：`RUNTIME_DIR = "evidence"`、`ref_id(ref)`、`load(task_dir, id)`、`validate(task_dir, id, now=None) -> list[str]`。
- `scripts/core/evidence.py::capture`：在任务文档之后扫描 `evidence/runtime-*.json`，以 `runtime:<id>` 为键加入 `sources`（文本形式，走同一 `check_limit`）；`acceptance_only=True` 时同样加入，使现场验收也能校验 runtime 证据。
- 只采集 `evidence/` 下符合命名的 JSON；其他文件忽略，避免把大日志搬进任务包。
- 顺序约束：证据必须先于审查/验收落盘。`evidence/` 参与 `input_sha`，事后补文件会让已记录的审查与验收失效。

### S3 审查结果校验

- `scripts/core/review.py::validate_evidence`：`runtime:` 引用必须同时满足「在快照内」与「`runtime.validate` 无问题」，否则报「运行时证据不合格: runtime:<id> …」。
- `implementation_reference` 判定不变：runtime 不算实现证据，不能顶替源码/diff 引用；`review_scope` 非空的 pass 仍需 source/diff。
- `validate_result` 结构不变（v2 协议不升版）。

### S4 `record-acceptance` 逐条化

- 签名扩展：`record_acceptance(task_dir, area, *, user_confirmation, evidence, criteria=None, uncovered=None)`。
  - `criteria=None` 时保持现状：单条「原任务整体目标及验收条件已由用户确认通过」。
  - 传入 `criteria` 时逐条写入，每条 `{requirement, verdict: pass, evidence: [...], reason}`；runtime 引用按 S3 校验。
  - `uncovered` 写入记录新字段，进入 `followup_candidates` 语义（不构成 `acceptance_gaps`，但必须在记录中显式列出）。
- **保留**：`user_confirmation` 仍必填非空、`reviewer.model` 仍为 `manual`、`acceptance_evidence` 仍必填。runtime 证据只能让逐条 criteria 通过，不能替代用户对整体验收的确认。
- CLI：`docgov record-acceptance` 增加 `--criterion "<验收条件>=<evidence键[,evidence键]>"`、`--uncovered "<项>"`；`--runtime <id>` 作为 `--criterion` 的语法糖（等价 append `runtime:<id>`）。
- 不新增「无用户确认也可 accepted」的分支。

### S5 归档门禁

- `scripts/core/finalize.py::_archive_basis(package, formal, user_request, policy)`：新增 `policy` 参数。
  - `policy == "field-runtime"`：跳过 diff 要求，改为要求正式审查 `evidence` 中至少有一条 `runtime:<id>`，且该证据在 `package["sources"]` 内并通过 S1 判据；缺则返回「field-runtime 任务缺少已校验的 runtime 证据」。
  - 其余策略走现有 diff 分支，行为不变。
- `gate_review`：把 `meta["review_policy"]` 传入；现场验收分支在 `validate_acceptance` 之后追加 `runtime` 引用校验（同样只校验被引用到的证据）。
- `scripts/core/lifecycle.py`：`REVIEW_POLICIES` 增加 `"field-runtime"`；`need_substantive` 对其返回 `False`（不强制高级复检）。
- `scripts/core/formal.py`：`ALLOWED_DIRS` 增加 `"evidence"`；`scripts/validate_docs_structure.py` 的 `TASK_SUBDIRS` 同步。

### S6 文案

- `SKILL.md` §4：把现文「仅确认局部现象、部署成功、阶段结束或 Agent 自称完成，均不能作为整体验收确认」拆成两类——部署事件仍不算验收；观察窗口内的运行证据可按逐条 criteria 计入，但整体收尾仍以用户确认为准。
- `SKILL.md` §5：补 field-runtime 的归档依据一句，与 `_archive_basis` 一致。
- `references/lifecycle.md`：策略列表加 `field-runtime` 说明；归档门禁段落补 runtime 分支与禁止清单。
- `references/review-protocol.md`：证据键一节补 `runtime:<id>` 的四项条件与反例（自证循环、零流量、挑样本、版本漂移、保留期不足、隐私与体积）。
- `references/task-document-templates.md`：目录树补 `evidence/`，README frontmatter 示例注明 `review_policy: field-runtime` 的适用前提。
- `README.md`（skill）：运行链补 runtime 证据与 field-runtime 一句。

### S7 测试

新增 `tests/test_runtime_evidence.py`：

1. `test_field_runtime_archives_without_base`：`review_policy: field-runtime`、`review_scope` 有源码、无 `review_base`；stub provider 引用 `source:` 与 `runtime:` → finalize 归档成功。
2. `test_zero_traffic_is_rejected`：`trigger.value = 0` → `validate_evidence` 报错，`gate_review` 非空。
3. `test_rollback_in_window_invalidates`：`rollbacks = 1` → 拒绝。
4. `test_future_or_empty_window_rejected`：`to` 在未来 / `from == to` → 拒绝。
5. `test_missing_uncovered_or_version_rejected`：缺 `uncovered`、`version` 为空 → 拒绝。
6. `test_unknown_runtime_ref_rejected`：引用不存在的 `runtime:xxx` → 拒绝。
7. `test_default_policy_still_requires_diff`：`advisory` + 无 base → 仍 blocked（回归）。
8. `test_acceptance_still_requires_user_confirmation`：`--criterion` + runtime 齐全但缺原话 → error。
9. `test_acceptance_records_criteria_and_uncovered`：逐条 criteria + `uncovered` 非空 → accepted，`gate_review` 通过，记录 `reviewer.model == "manual"`。
10. `test_record_acceptance_cli_flags`：子进程跑 `--criterion/--uncovered/--runtime`。

回归：`python -m pytest tests -q` 全绿。

## 风险与回退

- **形式主义换皮**：只贴「没有报错」仍可能过关。对冲：S1 的触发量、窗口、回滚、可复核位置四项为硬判据，并有对应负例测试；文案不宣称 runtime 能替代范围类验收。
- **自证循环**：Agent 自己写「日志正常」。对冲：强制 `system`/`query`/`location`/`version` 可复核字段，且归档仍需用户确认；记录中保留查询口径供复核。
- **策略被滥用**：任何任务都可以标 `field-runtime`。对冲：缺 runtime 证据时门禁直接拒绝；`review_scope` 非空的 pass 仍要求 source 引用，runtime 不能顶替。
- **与 `AGENTS.md` 边界冲突**：只增证据文件格式与归档校验，不建采集、不接监控平台、不新增调度；文案中明确不构成审计框架。
- **回退**：改动集中在 `core/` 4 个文件 + `docgov.py` + 2 份 references + schema/目录白名单 + 新增 `runtime.py` 与测试文件。回退按文件撤销即可；移除 `field-runtime` 后旧任务自动回落 `advisory`（需补 diff），已归档记录不受影响。`evidence/` 对既有任务为空目录时 `capture` 不新增 source，`input_sha` 不变。

## 验收标准

1. `python -m pytest tests -q` 全绿，含 S7 的 10 个新用例。
2. 用夹具复现「先上线后建包」任务：`field-runtime` + 有效 runtime 证据 → `finalize` 返回 `archived`；缺版本标识、零流量、窗口含回滚、未来窗口、缺 `uncovered` 全部被拒且任务保留 active。
3. `record-acceptance` 在缺 `--user-confirmation` 时仍返回 error，不生成 `reviews/acceptance.json`。
4. 文案与实现一致：SKILL §4/§5、lifecycle、review-protocol 对 runtime 的描述与 `gate_review` 行为逐条对得上。
5. 旧路径无回归：既有 `advisory`/`substantive-*` 任务、`record-acceptance` 单条记录、v2 结果校验行为不变。
6. 文档型任务（`review_scope: []`）不得被 `field-runtime` 收尾：缺 runtime 证据时门禁必须拒绝，避免用运行日志掩盖「交付物是文档」这一类任务。

## 剩余项（实施后仍需）

- 在一个真实已上线且日志可查的任务上试跑一次，验证「逐条替代」确实少了形式步骤；当前仓库无非本任务可用的线上对象，需另行确定。
