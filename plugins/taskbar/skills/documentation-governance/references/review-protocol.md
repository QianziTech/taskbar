# 两级实现审查协议

## 职责

- 预检：路径、机器状态、可读取的审查范围等确定性条件。格式规范是提示，不据此判实现通过。
- 低成本实现审查：低成本模型独立只读核对原验收条件、实际实现、相关测试/运行证据，发现明确遗漏和矛盾。
- 实质审查：用户选择后由高级模型深入复检根因、边界、调用链、回归和验证充分性。

两级都核对原目标、实际交付与证据，代码任务都读取实现，区别在深度与预算。都不修改实现、不自动修复、不再调用其他 reviewer。
中文名称为「低成本实现审查」；命令 `formal-review`、状态 `formal_review`、配置键 `formal` 与记录 `formal.json` 保持兼容。
必须区分独立文档交付与实施任务中的文档阶段；`review_scope: []` 仅限制输入，不改变原目标。独立文档交付按原定成果核对，验收记录可写在 README 等已有材料中；固定标题或特定过程文件名不决定是否通过。原任务仍待实施时，方案完整或阶段审查 pass 都不能作为整包完成依据。

## 输入与范围

`core/evidence.py` 为两个深度、结果录入和归档生成同一输入契约：

- README、plan、verification、implementation、decisions 的现有内容；
- 这些文档直接引用的本地证据，不递归爬取其他文档；
- `review_scope` 或 `review_repositories` 中的实际源码/测试/必要依赖，目录范围包含新增文件；
- 提供明确 `review_base` 时附限定范围的已提交+未提交 diff；未跟踪新文件仍提供实际内容。

默认采集上限 512 项、6000000 bytes（6 MB）；可在任务 README frontmatter 使用 `review_limits: {"files": 1024, "bytes": 12000000}` 按当前模型容量调整。两个字段均为可选正整数，省略时继承默认值；该配置同时用于诊断、准备、低成本实现审查、回填与归档。采集上限不保证模型上下文容量，reviewer 仍须完整读取必要材料；超限/不可读/范围越界不截断放行。
二进制材料仅提供存在性与摘要；模型不能据此声称已看过图像或验证页面。
测试记录是执行者的证据，不等于 reviewer 独立运行过测试；缺必要证据时必须补证/人工验收。

## 大型任务的范围诊断与拆包

先运行 `docgov prepare-review --task <任务> --check-size --json`。它沿用正式采集的范围、直接引用与 diff，返回材料项数（含每仓库 diff）、原文件与 diff 的总字节数、上限和最大的 10 项；只读，不落审查包、不调用模型、不改变状态。退出 0 表示未超限、1 表示超限、2 表示路径/声明错误；大小合格不等于验收通过，也不是模型 token 预算承诺。

1. 对照原验收条件，把 `review_scope` 从整片业务目录收敛到实际改动、调用点、必要依赖和测试。检查锁文件、生成物、长日志是否确为验收材料；不能仅为过限删除必要证据。测试输出保留命令、结果和相关失败信息，完整原件按需引用。
2. 仍过大时按可独立交付、可独立验收的业务范围拆任务，而非按文件数机械切片。原包的 plan 用一张简单对应表记录原验收项归属、依赖及跨边界集成验收；子包保留自己的范围、验证与审查，原包未兑现的承诺仍保持 active。是否调整原范围由当前授权决定，不能用拆包掩盖未完成项。
3. 紧耦合调用链、跨仓库兼容性、迁移等不可独立验收的部分保留整体验收。范围精确后仍超限，可按当前模型容量调整任务 `review_limits`；上下文仍不足时说明具体限制，转人工整体验收或另行授权的分批协议。不反复提交同一超限包、不截断、不以某一子包 pass 宣称整包完成。

当前只提供范围诊断和拆包流程，没有同一任务的自动分批审查/结果汇总命令。`record-review` 仍是低成本实现审查后的复检入口。用户明确确认现场整体验收通过时，使用独立 `record-acceptance`，不要求先有低成本实现审查。

## 结果

`scripts/schemas/review-result.schema.json` 定义 v2 记录及 `$defs.assessment` 模型输出。
模型只返回 verdict、criteria、acceptance_gaps、followup_candidates；调用器记录真实 provider/model、run_id、task_id 和输入摘要，模型不抄写哈希或自报身份。

每个 criteria 包含：

```json
{
  "requirement": "原任务验收条件",
  "verdict": "pass",
  "evidence": ["source:src/feature.py#L10-L20", "task:verification.md"],
  "reason": "实现与该验收条件的对应依据"
}
```

- pass 必须逐项通过且有非空、可定位的证据；不能同时存在 acceptance_gaps。
- 实现任务 pass 至少引用实际源码/diff，不能只引完成说明或二进制摘要。
- 用于正常完成归档的低成本实现审查还须引用 `changes:diff`（多仓库为 `changes:diff:<仓库路径>`），确认具体实现变更兑现原验收承诺；“存在 diff”本身不是通过理由。
- 证据键和可选行号必须存在于当前快照。
- fail / needs_human 必须有具体缺口；一般优化放 followup_candidates，不阻止原验收通过。
- 模型不可用、超时、输出无效或运行期间材料变化：不接受、不归档、不自动切换模型。
- 当前实现的规则校验只能核对结构和引用，不能证明模型理解正确；真实模型能力需用授权的已知样例另行验证。

## 一份基线与一个校验器

`reviewed_baseline.input_sha` 绑定实际审查材料，不绑定全仓库 HEAD/无关脏文件。
同一快照用于去重、结果录入和锁内归档核验；生成收据与状态推进不参与摘要。
`review.validate_result` 是唯一结果校验实现。旧 v1 仅在历史归档读取时兼容，新验收不放行 deterministic pass。

## 人工与高级复检

现场整体验收使用 `record-acceptance --task <任务> --user-confirmation "<用户原话>" --evidence "<现场版本/环境、通过的验收项或记录位置>"`。它保存独立 manual 记录 `reviews/acceptance.json`，允许从 active/needs_work/review_blocked 等非终态进入 accepted。无需低成本实现审查/复检、review_base 或本地源码；不受模型材料上限限制。完成后可直接 `finalize`，无需额外 `--user-request`。原有模型结果保留，不改写为 pass。
只可依据用户对原任务整体验收的明确确认，先把现有缺口与其确认范围核对清楚，不由 Agent 从部署成功推导。保存用户原话和可复核的现场依据；现场记录针对声明版本，不能表示本地后续版本通过。绑定任务现有过程文档，文档变动后需更新记录，不采集链接指向的源码、大日志、二进制或实现 diff。

`substantive-review --approved` 只能在用户明确选择后运行。Hook 不代传授权，不自动消耗高级模型。
`record-review --verdict pass --evidence "..."` 保留低成本实现审查后的人工复检入口，必须先有当前低成本实现审查 pass；记录始终标记 manual，不能用 `--model` 伪装成模型运行。现场整体验收走独立 `record-acceptance`。
外部 JSON 必须回传 prepare-review 的任务身份和当前 input_sha；不能在录入时重绑定旧结果。

多仓库 pass 必须引用每个声明仓库的实际源码或 diff；正常归档至少有一份已审查实现 diff，且所有采集到的非空 diff 都需引用。只读依赖无需制造变更。格式见 lifecycle.md。
