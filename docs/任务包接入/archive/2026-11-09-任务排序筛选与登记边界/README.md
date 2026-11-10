---
task_id: TB-BROWSE-001
state: archived
complexity: simple
review_policy: advisory
priority: P1
review_base: 979137141a616dfd9de490eee688e3c200a64535
review_scope:
  - packages/taskbar-cli/src/markdown.ts
  - packages/taskbar-cli/src/packages.ts
  - packages/taskbar-cli/src/application/tasks.ts
  - packages/taskbar-cli/src/api/schemas.ts
  - packages/taskbar-cli/web/composables/useTaskBrowser.ts
  - packages/taskbar-cli/web/components/TaskList.vue
  - packages/taskbar-cli/web/components/TaskDetail.vue
  - packages/taskbar-cli/web/pages/TaskWorkspace.vue
  - packages/taskbar-cli/web/utils/format.ts
  - packages/taskbar-cli/tests/cli.test.mjs
  - packages/taskbar-cli/tests/web.test.mjs
archived_on: 2026-11-10
---

# 任务排序筛选与登记边界

> 状态：已完成
> 立项日期：2026-11-09
> 最近更新：2026-11-09

## 目标与范围

落实本轮问题 2、3、4：说明本机登记局限，按更新时间倒序展示任务，增加可选优先级，默认隐藏归档任务，合并 Web 状态/位置筛选，并在筛选获取时显示遮盖。用户已明确第 2 点仅调查和记录方案，不改登记存储。

## 调查结论

配置的项目 ID、机器路径、分类、范围和显式旧 ID 映射保存在 `~/.taskbar/config.json`，旧包已解析的身份还保存在 SQLite。仅克隆仓库不能迁移这些关系；换机路径需要重配，多人分类可能不一致，项目 ID 改变会形成新的身份命名空间，旧任务改目录后丢失映射可能产生新身份。README 内显式 task_id 不依赖本机映射，无改名旧包仍可按同一模块/目录派生 ID。

候选后续方案：项目 ID、分类及旧任务逻辑映射跟随项目共享声明；本机保留绝对路径、选择偏好与凭据。需明确迁移、配置优先级和多人维护约定后再实施，本轮不引入共享注册表、中枢或数据迁移。

原列表按目录发现顺序展示，没有更新时间/优先级字段；状态与 area 同时显示且默认全量。异步已有请求序号防止旧响应覆盖，但只有刷新按钮显示读取中，旧列表仍可点击。

## 验收条件

1. 查询按 updated_at → 正文最近更新/最后更新 → README mtime 的取值规则倒序；同时间按身份稳定排序；无效元数据有提示，不改源文档。文件时间会受 checkout/复制影响，明确标识该回退来源。
2. 可选 priority 为 P0–P3；缺失显示未标注，无效值提示；只作标识，不覆盖时间排序。
3. Web 默认未归档；全部状态包含归档，已归档筛选同时覆盖 archive 目录与 archived 状态。卡片不再重复显示位置；详情保留原状态，HTTP 原状态/位置契约兼容，归档深链接可打开。
4. 初次、刷新和筛选读取均有加载遮盖，阻止旧内容交互，成功/失败后撤销；快速切换仍以最新请求为准。
5. 本机登记局限及共享声明候选有记录；存储架构不变。完成相关测试、0.5.0 提交及本机安装/页面验证。

## 完成记录

实现、33 项测试、浏览器验证和修正后的 0.5.0 本机部署已完成；首次一审的正文非法优先级缺口已修复，同一 reviewer 复核通过。详见 verification.md 和 reviews/formal.json。

## 归档说明

- 归档日期：2026-11-10
- 状态：accepted
