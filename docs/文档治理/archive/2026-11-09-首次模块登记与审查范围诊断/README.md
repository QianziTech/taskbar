---
task_id: TB-DOCGOV-001
state: archived
complexity: simple
review_policy: advisory
priority: P1
review_base: 979137141a616dfd9de490eee688e3c200a64535
review_scope:
  - plugins/taskbar/skills/documentation-governance/SKILL.md
  - plugins/taskbar/skills/documentation-governance/references/taskbar-integration.md
  - plugins/taskbar/skills/documentation-governance/references/task-document-templates.md
  - plugins/taskbar/skills/documentation-governance/references/review-protocol.md
  - plugins/taskbar/skills/documentation-governance/scripts/core/evidence.py
  - plugins/taskbar/skills/documentation-governance/scripts/docgov.py
  - plugins/taskbar/skills/documentation-governance/tests/test_implementation_review.py
archived_on: 2026-11-10
---

# 首次模块登记与审查范围诊断

> 状态：已完成
> 立项日期：2026-11-09
> 最近更新：2026-11-09

## 目标与范围

落实本轮问题 1、5。用户确认采用“范围诊断 + 拆包指引”，不扩展同一任务的分批结果汇总协议。

## 调查结论

skill 已规定已接入项目中新模块通过 modules set 登记，但入口不醒目，也未明确区分“任务可发现”与“分类已登记”。本轮补齐命令、结果核对和未接入/范围受限的边界。

审查默认限制 128 项、600000 bytes；当前文件全文、直接引用和限定范围 diff 共同占用预算，宽目录与大日志/生成物可能使真实审查在调用前失败。旧错误只提示超限，无法查看完整规模和最大占用项。不能以自动加大上限或截断材料替代验收。

## 验收条件

1. skill 在首次模块缺登记时指引 modules set，维护入口，并按 task_id 核对 classification；未接入项目不擅自 init，不扩大选定范围。当前新模块按现有机制完成登记。
2. prepare-review --check-size --json 沿用正式范围与 diff 规则，统计总项数、字节数和最大 10 项；超限仍可完成诊断，不生成审查文件、不修改状态、不调用模型，路径与缺失声明仍报错。
3. 正式采集继续执行既有限制和材料一致性机制；错误指出触发材料及诊断命令。诊断不生成可冒充通过的审查结果。
4. 拆包指引要求独立验收与原验收项对应，紧耦合部分保留整体验收；明确没有自动分批汇总，不以局部 pass 宣称整包完成。
5. Python 相关回归通过，完成提交；项目已有本地 skill 目录链接指向维护源码，因此本机使用入口同步生效。

## 完成记录

实现、151 项回归、首次模块登记及本机 skill 入口核对已完成，独立一审通过。详见 verification.md 和 reviews/formal.json。

## 归档说明

- 归档日期：2026-11-10
- 状态：accepted
