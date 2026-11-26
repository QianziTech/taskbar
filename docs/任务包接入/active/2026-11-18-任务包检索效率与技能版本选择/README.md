---
task_id: TB-RETRIEVAL-001
updated_at: 2026-11-26
state: active
complexity: simple
review_policy: advisory
review_scope:
  - packages/taskbar-cli/src/search.ts
  - packages/taskbar-cli/src/application/tasks.ts
  - packages/taskbar-cli/src/cli.ts
  - packages/taskbar-cli/tests/cli.test.mjs
  - plugins/taskbar/skills/documentation-governance/SKILL.md
  - plugins/taskbar/skills/documentation-governance/README.md
  - plugins/taskbar/skills/documentation-governance/references/retrieval-routing.md
priority: P1
---

# 任务包检索效率与技能版本选择

> 当前阶段：skill 检索规则与 `taskbar search` 已实施并实测，两端版本已对照；向量检索仍待真实漏查案例。

## 目标与依据

2026-11-18，用户要求回看 Codex、Claude Code 如何加载任务包、定位代码，评估重复读取、依赖目录与 RAG 的收益，随后发现两个登记工作区实际调用的 skill 版本不同。本包回答“应该读什么、从哪份规则读、何时值得搜索”。

## 结论与交付

给定路径时，两端样本首次返回 README 的中位数均约 7～8 秒。优先解决按 ID 搜全工作区、重复返回长文本和把不同分支的 skill 当成同一版的问题。先用目标段补充词法检索，向量方案留给真实漏查案例。详见[调研与数据口径](research.md)和[实施顺序与验收](plan.md)。

既有 [TB-READ-001](../2026-11-12-页面图表与任务材料查询/README.md) 继续负责材料展示与正文读取，本包只补“按线索找包”的入口；文档存放位置由独立的 [TB-DOCREPO-001](../../../文档治理/active/2026-11-18-任务文档独立成仓与跨分支解析/README.md) 研究，三包可独立推进。

## 2026-11-26 实施

| 交付 | 位置 | 行为 |
| --- | --- | --- |
| 只读关键词检索 | `packages/taskbar-cli/src/search.ts`、`taskbar search` | 跨已登记项目搜标题、模块与目标段；精确 ID 最先，其次加权得分与更新时间；不建索引、不写状态库、不改源文件 |
| 入口选择规则 | `documentation-governance/references/retrieval-routing.md`，由 `SKILL.md` 第 1 节引用 | 路径直读、精确 ID、关键词检索、限域 `rg` 的适用条件，按问题读文档的顺序，15 秒停止条件，版本来源与何时才补语义检索 |
| 版本对照 | 本文件与 research 的版本表 | TaskBar 的 Codex/Claude Code 入口同为指向 `plugins/taskbar/skills/documentation-governance` 的链接；Warehousing 两份安装内容与之同源，但尚未包含本轮新增的 reference |

本工作区 6 个问法（含精确 ID、概念词、自然语言）首命中全部正确，单次检索 1.2～1.6 秒。原 7～8 秒是请求到首次返回 README 的整轮耗时，两者口径不同，不能直接相减。两端 CLI 小样本结果见 [research 的实施验证](research.md#实施验证2026-11-26)。

## 本阶段验收与下一步

- 能从会话样本复核时延定义、整包回读和一次跨目录慢查，区分必要依赖读取与搜索噪声。
- 能定位两个登记工作区的实际 skill 来源，给出普通检索、源码定位、语义检索的适用条件和验证方法。
- 已完成对齐工作区入口与复用既有查询设计；剩余“用未参与本次比较的真实问题评估收益”待出现真实漏查案例时再做，不以小样外推。
- 关键词检索目前只覆盖找包，材料清单与正文读取仍属 TB-READ-001；不在此包重复实现。
