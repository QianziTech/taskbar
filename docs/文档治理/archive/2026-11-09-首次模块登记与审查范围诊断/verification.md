# 验证记录

## 2026-11-09 结果

- `python -X utf8 -m pytest plugins/taskbar/skills/documentation-governance/tests -q`：151 项全部通过。
- 新增 3 个测试覆盖超限仍可诊断、正式采集继续拒绝、重叠范围去重、未跟踪源码 diff 字节一致、项数超限、越界拒绝、CLI 超限退出 1，以及 README/审查目录不被改写。Windows 原文件 CRLF 按实际字节统计；子进程显式 UTF-8。
- 两个本轮任务实际执行 `prepare-review --task <路径> --check-size --json` 成功，列出 scope 材料与 diff 最大占用项；无输入包或审查记录副作用。
- `taskbar modules set 文档治理 --description '任务包 skill、分类联动、验收材料与审查流程维护' --project taskbar --json` 成功。`taskbar list --project taskbar --task TB-DOCGOV-001 --json` 返回同一 task_id，module/classification 均为文档治理。
- 本项目 `.agents/skills/documentation-governance` 为 Junction，指向仓库 `plugins/taskbar/skills/documentation-governance`；修改即时用于本机项目入口，无需全局安装。未修改其他项目副本、Hook 或模型配置。

## 范围与限制

当前提供诊断与独立验收拆包指引，没有同一任务自动分批/汇总。大小诊断不是审查 pass；紧耦合范围精确后仍超限时保留阻塞并明确所需输入。原有材料摘要与结果校验沿用，未新增审计或快照机制。

实现已随 `fc9453e` 提交，提交 hook 正常通过；本机项目 skill 链接已使用该源码。CLI 同批安装为 0.5.0，服务运行于原端口 1151。独立一审结果由 reviews 记录。
