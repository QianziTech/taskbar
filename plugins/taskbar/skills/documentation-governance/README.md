# documentation-governance

任务文档收尾：模型实现审查或用户现场整体验收，通过对应验收后安全归档。

- [Skill 入口](SKILL.md)：范围路由、渐进文档、手工和 Hook 流程。
- [生命周期](references/lifecycle.md)：状态、默认 advisory 策略、归档与历史兼容。
- [审查协议](references/review-protocol.md)：实际源码输入、逐项验收、v2 结果与相关快照。
- [配置与适配](references/harness-adapters.md)：显式选择实际可用模型、原生 Agent 工具、可选 Hook 安装。
- [模板](references/task-document-templates.md)：仅生成当前阶段需要的材料。
- [TaskBar 联动](references/taskbar-integration.md)：可选的项目/分类登记、建包索引与路径调整配套；任务文档维护不依赖 TaskBar 安装。
- [检索入口与读取顺序](references/retrieval-routing.md)：按路径、ID、关键词选入口，按问题读文档，明确 skill 版本来源与何时才补语义检索。
- [各端适配目录](hooks/README.md#统一目录职责)：从 `hooks/<harness>/adapter.json` 找安装定义，原生扩展及入口模板位于同目录；安装、协议转换与 Python 生命周期核心分别共享。

## 运行链

```text
docgov report-complete
  → formal-review
      → core.evidence.capture（任务范围快照）
      → core.provider.assess（当前 Harness 实际可用的原生 Agent 工具）
      → core.review.validate_result（唯一结果校验器）
  → [用户选择 substantive-review --approved / 人工 record-review]
  → 归档依据成立后 finalize（已审查实现 diff / 用户明确归档要求 → 锁内核验 → 移动 → 同步索引）
```

用户明确确认现场整体验收通过时，可直接 `record-acceptance --task <任务> --user-confirmation "<用户原话>" --evidence "<现场依据>" → finalize`，无需先通过低成本实现审查、复检或提供历史 diff；记录始终为 manual，保留既有模型结果。
默认模型材料上限为 512 项 / 6 MB；任务可用 `review_limits` 调整。任务定位遵循[检索入口](references/retrieval-routing.md)：已知路径直接读取；ID/关键词按 TaskBar 加速、`docgov search`、rg 的顺序回退。`docgov detect-workspace` 和本地搜索只读任务材料，不依赖 TaskBar。
模型路径未配置模型、缺材料、调用失败或结果过期都不会降级成纯结构 pass。
文档校验、局部修订和阶段审查不触发整包归档。模型路径正常完成须有已审查的实现 diff；用户明确要求归档时可用 `finalize --user-request "<原话>"`，该参数仍保留模型路径的验收要求。用户现场整体验收使用上面的独立入口。
不再要求全仓库 HEAD/脏文件一致、全仓库空白检查或“无提炼”独立收据。
保留任务身份、相关证据版本、事件去重、有限返工、路径安全、互斥与失败恢复。
已归档 v1 历史可读；未归档任务须有 v2 实现审查或用户现场整体验收，不能重写历史冒充通过。

## 验证

```text
python -m pytest skills/documentation-governance/tests -q
```

核心运行使用 Python 标准库；测试依赖 pytest，模型审查依赖当前 Harness 暴露的原生 Agent 工具。
Hook 明示当前标识，手工审查按实际主 Agent 会话传 `--harness`。派发前核对请求身份，使用本端原生 reviewer。声明入口和标识见 [Harness 身份表](hooks/README.md#harness-身份从哪里来)。

各端各用自己的 reviewer 配置目录，保留 `.codex/reviewers.json` / `.claude/reviewers.json`。待处理请求和绑定按 Harness 隔离，最终验收记录与任务状态共用。物料和真实验收进度见 [多端 Hook](hooks/README.md)，旧共享配置兼容见 [配置与适配](references/harness-adapters.md)。
自动测试使用测试 reviewer 与原生调用结果夹具，覆盖范围隔离、过期结果、实际输入传输、无 Provider 不放行及归档安全；不等于真实模型验收能力已验证。
严格目录规范检查仍可单独运行 `scripts/validate_docs_structure.py`，不作为默认成果验收门禁。

独立 docs 仓库与跨实现仓库任务使用 `review_repositories`，按仓库采集源码与起始提交 diff；原单仓库字段保留兼容。旧任务无法推导状态时使用 `adopt --state`，不默认猜状态。
