# 两级实现审查协议

## 职责

- 预检：路径、机器状态、可读取的审查范围等确定性条件。格式规范是提示，不据此判实现通过。
- 形式审查：低成本模型独立只读核对原验收条件、实际实现、相关测试/运行证据，发现明确遗漏和矛盾。
- 实质审查：用户选择后由高级模型深入复检根因、边界、调用链、回归和验证充分性。

两级都读取实现，区别是深度与预算，不是“第一级只看文档”。都不修改实现、不自动修复、不再调用其他 reviewer。
必须区分本轮文档修改、阶段验收与整个任务目标；`review_scope: []` 仅限制输入，不改变原目标。原任务仍待实施时，不能以方案完整判其已完成。单独要求的文档审查可以通过，但不构成整包归档依据。

## 输入与范围

`core/evidence.py` 为两个深度、结果录入和归档生成同一输入契约：

- README、plan、verification、implementation、decisions 的现有内容；
- 这些文档直接引用的本地证据，不递归爬取其他文档；
- `review_scope` 或 `review_repositories` 中的实际源码/测试/必要依赖，目录范围包含新增文件；
- 提供明确 `review_base` 时附限定范围的已提交+未提交 diff；未跟踪新文件仍提供实际内容。

默认上限 128 个文件、600 KB 材料；超限/不可读/范围越界不截断放行。
二进制材料仅提供存在性与摘要；模型不能据此声称已看过图像或验证页面。
测试记录是执行者的证据，不等于 reviewer 独立运行过测试；缺必要证据时必须补证/人工验收。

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
- 用于正常完成归档的一审还须引用 `changes:diff`（多仓库为 `changes:diff:<仓库路径>`），确认具体实现变更兑现原验收承诺；“存在 diff”本身不是通过理由。
- 证据键和可选行号必须存在于当前快照。
- fail / needs_human 必须有具体缺口；一般优化放 followup_candidates，不阻止原验收通过。
- 模型不可用、超时、输出无效或运行期间材料变化：不接受、不归档、不自动切换模型。
- 当前实现的规则校验只能核对结构和引用，不能证明模型理解正确；真实模型能力需用授权的已知样例另行验证。

## 一份基线与一个校验器

`reviewed_baseline.input_sha` 绑定实际审查材料，不绑定全仓库 HEAD/无关脏文件。
同一快照用于去重、结果录入和锁内归档核验；生成收据与状态推进不参与摘要。
`review.validate_result` 是唯一结果校验实现。旧 v1 仅在历史归档读取时兼容，新验收不放行 deterministic pass。

## 人工与高级复检

`substantive-review --approved` 只能在用户明确选择后运行。Hook 不代传授权，不自动消耗高级模型。
`record-review --verdict pass --evidence "..."` 保留人工验收入口，必须先有当前一审 pass；记录始终标记 manual，不能用 `--model` 伪装成模型运行。
外部 JSON 必须回传 prepare-review 的任务身份和当前 input_sha；不能在录入时重绑定旧结果。

多仓库 pass 必须引用每个声明仓库的实际源码或 diff；正常归档至少有一份已审查实现 diff，且所有采集到的非空 diff 都需引用。只读依赖无需制造变更。格式见 lifecycle.md。
