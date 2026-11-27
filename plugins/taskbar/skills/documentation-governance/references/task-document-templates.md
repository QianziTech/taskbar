# 任务文档模板（渐进生成）

只创建当前阶段需要的文件；删除不适用的可选小节，不保留空占位。生命周期、状态机与归档门禁见 `lifecycle.md`。

## 任务目录

```text
docs/<模块>/
├── README.md               # 模块当前摘要与入口
├── active/
│   └── YYYY-MM-DD-任务概要/
│       ├── README.md       # 必需：状态(frontmatter+正文)、目标、依据、当前结论、下一步
│       ├── research.md     # 有未知事实时才生成
│       ├── plan.md         # 方案可执行时才生成
│       ├── decisions.md    # 有关键取舍时才生成
│       ├── implementation.md  # 实施跨多批次时记录完成项与偏差
│       ├── verification.md    # 准备完成时记录命令、结果、证据、残余风险
│       ├── assets/         # 该任务专属资产
│       └── reviews/        # 发生审查时生成（由 docgov 维护）
│           ├── formal.json
│           ├── acceptance.json  # 用户现场整体验收时生成，不冒充模型审查
│           ├── substantive.json
│           └── receipts/   # 运行凭据（会话/run 收据），不写进 README
├── SOP/                    # 当前可重复执行的操作步骤
├── reference/              # 当前有效设计、字段契约、稳定 ADR
└── archive/                # 已完成/取消/被替代任务快照（YYYY-MM-DD-任务概要/）
```

`YYYY-MM-DD` 为任务立项日期；归档不重命名目录，只更新 README 记录完成/替代日期。`reviews/` 与 `assets/` 是推荐子目录；额外说明文件属于规范提示，不因文件名而否决实现验收。
简单任务的验收结论可直接写在 README 中，无需为归档额外创建 verification.md 或 decisions.md。是否完成按原目标和验收内容判断，不能以固定标题或文件存在代替核对。

模块分类依据项目约定，可按客户、功能、技术端等组织；建包时优先复用适合的已有模块，并维护相关入口。已接入 TaskBar 时按 [联动说明](taskbar-integration.md)登记相关分类，新任务写入稳定 task_id；无 TaskBar 时仍使用本模板，不要求先登记或安装 CLI。

## `README.md`

```markdown
---
task_id: <module>-YYYYMMDD-NNN     # 可选；建议模块内稳定唯一
priority: P2                       # 可选：P0 紧急 / P1 高 / P2 普通 / P3 低；null 明确清空，可在 TaskBar 详情修改
# updated_at: 2026-11-09           # 可选；TaskBar 优先读取它，其次正文最近更新，最后 README 修改时间
state: active                       # 见 lifecycle.md 状态枚举
complexity: simple                  # simple | complex
review_policy: advisory             # 低成本实现审查；高级复检可选
review_scope: []                     # 当前仅审查文档；不代表整包完成。实施审查填写源码/测试/必要依赖路径
# review_base: 明确的起始提交 SHA（可选，用于任务范围 diff）
# review_limits: {"files": 1024, "bytes": 12000000}  # 可选，默认 512 项 / 6 MB
# docs 独立仓库/跨业务仓库时改用 review_repositories，格式见 lifecycle.md
followup_policy: successor-by-default
predecessors:                       # 仅后继任务填写
  - docs/<module>/archive/YYYY-MM-DD-原任务
---
# 任务概要

> 状态：进行中 | 调研中 | 计划中 | 阻塞 | 已完成 | 已取消 | 已替代
> 立项日期：YYYY-MM-DD
> 最近更新：YYYY-MM-DD
> 前序任务：docs/<module>/archive/YYYY-MM-DD-原任务（仅后继任务；relation type=follow_up, reason=…）
> 需求追踪模式：强制（可选；不填写时默认为参考，不触发硬门禁）

## 目标

一句话说明要得到的业务或工程结果。

## 依据

- `仓库@提交`、代码路径、测试、证据或上游任务。

## 需求依据

- `需求 ID`：[原始稿章节或当前需求矩阵](链接)。

## 允许变更边界

- 可以改变：实现方式或已被真实证据纠正的技术假设。
- 不得改变：未经批准的业务目标、规则、范围和验收口径。

## 偏离检查

- 与需求基线：一致 | 存在待批准变更。
- 新增范围：无 | 列出内容与批准状态。

## 当前结论

- 已确认事实与仍未完成内容。

## 下一步

- 一个可直接执行的动作。
```

归档时把"下一步"改为"归档说明"，补完成、取消或替代日期与残余风险。`canceled/superseded` 的 README 在正文记录原因与替代/取消日期，机器状态由 `docgov cancel|supersede` 维护。

## `research.md`

```markdown
# 调研

## 问题
## 已确认业务需求
## 已确认客观事实
## 技术推断与未确认项
## 与基线冲突项
## 建议需求变更及批准状态
## 来源与证据
## 对计划的影响
```

## `plan.md`

```markdown
# 实施计划

## 范围
## 非目标
## 需求追踪矩阵

| 需求 ID | 实施步骤 | 验收项 | 验证证据 |
| --- | --- | --- | --- |

## 实施步骤
## 风险与回退
## 验收标准
```

没有 `需求追踪模式：强制` 标记时，上述追踪章节仅供参考，可以按任务需要使用或删除；Skill 与校验脚本不得因缺失而阻断。

## `decisions.md`

```markdown
# 决策记录

## 决策：标题

- 状态：已接受 | 已替代
- 日期：YYYY-MM-DD
- 上下文：为什么必须决策。
- 选择：决定采用什么。
- 替代方案：评估过什么及未采用原因。
- 后果：收益、代价和后续约束。
```

## `verification.md`

```markdown
# 验证记录

## 结果
## 命令与输出摘要
## 代码与提交依据
## 页面/运行/批准证据
## 未完成项与残余风险
```

低成本实现审查由低成本模型对照真实实现与上述证据逐项验收，不能以模板标题或关键词判通过。无 SOP/reference 提炼时无需额外命令；实际交付要求仍须完成。高级模型复检由用户选择后运行。
