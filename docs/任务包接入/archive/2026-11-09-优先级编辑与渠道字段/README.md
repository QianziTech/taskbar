---
task_id: TB-PRIORITY-001
state: archived
complexity: simple
review_policy: advisory
predecessors:
  - docs/任务包接入/archive/2026-11-09-任务排序筛选与登记边界
priority: P1
review_base: d51622cf01a86dd460cf283fb6ce664b8cf6bf6a
review_scope:
  - packages/taskbar-cli/src/priority.ts
  - packages/taskbar-cli/src/markdown.ts
  - packages/taskbar-cli/src/store.ts
  - packages/taskbar-cli/src/packages.ts
  - packages/taskbar-cli/src/paths.ts
  - packages/taskbar-cli/src/application/tasks.ts
  - packages/taskbar-cli/src/api/schemas.ts
  - packages/taskbar-cli/src/server/routes.ts
  - packages/taskbar-cli/src/server/http.ts
  - packages/taskbar-cli/web/api/client.ts
  - packages/taskbar-cli/web/components/TaskDetail.vue
  - packages/taskbar-cli/web/composables/useTaskBrowser.ts
  - packages/taskbar-cli/web/pages/TaskWorkspace.vue
  - packages/taskbar-cli/tests/priority.test.mjs
  - packages/taskbar-cli/tests/web.test.mjs
  - plugins/taskbar/skills/documentation-governance/references/taskbar-integration.md
  - plugins/taskbar/skills/documentation-governance/references/task-document-templates.md
  - docs/飞书看板/active/2026-11-08-飞书单向任务看板/README.md
archived_on: 2026-11-10
---

# 优先级编辑与渠道字段

> 状态：已完成
> 立项日期：2026-11-09
> 最近更新：2026-11-09

## 目标与依据

用户要求“新的 skill 往 D:\Warehousing 更新”，“优先级可以在 TaskBar 以及后续飞书等渠道进行修改”；进一步明确“飞书侧本次落为相关规划任务的同步字段，TaskBar 写回原任务以及 db”。本轮延续提交、本机部署要求，提供页面编辑并同步规划，不实施飞书远端写入或回调。

## 范围与验收

1. Warehousing 已有 Codex/Claude 两份 documentation-governance 更新为本仓库维护版本；核对本地差异，保留目标独有文件、Hook 和 reviewer 配置，验证新命令。
2. TaskBar 详情可修改 P0–P3 或未标注，显示保存过程、成功与错误；列表、详情及重新打开页面看到同一值。
3. 写回任务 README 的 priority 元数据并更新 SQLite 的 priority 列；旧数据库保留身份与字段、按需新增列，旧包无 frontmatter 也可修改。保持正文、ID、正式状态与文档内容不变；YAML 元数据块序列化可规范化其格式并保留注释。null 明确清空，覆盖旧正文优先级，避免清空后又回落到旧值。
4. 写操作限定配置选中项目/任务，由身份解析实际路径；非法值/额外路径字段/重复身份拒绝，沿用回环同源 JSON 保护。原件写入失败不返回成功；索引写入失败准确说明原件已保存，普通刷新可重建索引。
5. 本机读取仍以源文件为准，手工 metadata 修改在刷新后更新 DB。priority 加入同步预览和飞书任务规划，远端编辑与冲突处理留在飞书适配实施时落实。
6. 完成相关回归、真实浏览器保存验证、0.6.0 本机安装和提交。

## 实施步骤

先更新已有 skill 副本；新增最小 priority 写入函数及共享业务方法，schema 生成 API 类型，HTTP 和 Vue 接入；新增 SQLite 列并通过现有 save 刷新索引；更新飞书规划，再测试、提交和部署。

## 当前结论与边界

priority 是任务排期属性，本次授权允许从 TaskBar 修改；任务身份、正式状态和生命周期仍由原任务包及 docgov 维护。归档任务亦可调整优先级，明确只改该字段，不重写历史审查结论。原件与 SQLite 是两个存储，没有跨文件事务；出现部分失败时保留真实结果并通过既有刷新修复索引，不新增恢复框架。

## 完成记录

实现、38 项测试、页面验证、Warehousing 两端 skill 更新及 0.6.0 本机部署均已完成。一审发现的 YAML 多行标量保留缺口已修复，并由同一 reviewer 复核通过，详见 verification.md 和 reviews/formal.json。

## 归档说明

- 归档日期：2026-11-10
- 状态：accepted
