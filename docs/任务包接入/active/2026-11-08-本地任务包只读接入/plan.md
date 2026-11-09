# 实施计划

1. 配置明确 projects、root、docsRoot、可选 modules/tasks/materials、taskIdMappings 与 statePath；错误输入给出可定位提示。
2. 发现 docs/<模块>/active|archive/<任务>/README.md，解析 YAML 与正文标题/下一步；沿用 docgov 明确的旧状态规则。
3. 业务身份为 (project_id, task_id)，SQLite 一张映射表存当前路径与展示字段；无 ID 使用 module-name，与现有 docgov 一致。配置中的 taskIdMappings 用于显式改名/跨模块接续；不做相似标题猜测。
4. 材料按项目根相对路径列出，读取包内文件和显式额外材料，解析 Markdown 本地引用并报告未选入或缺失依赖；不追踪未配置路径或符号链接。
5. tasks list 更新本机映射；sync --dry-run 仅在内存规划，列拟发布字段和目的地缺口。未实施的执行命令明确拒绝。
6. 用 Node 测试覆盖输入边界和真实文件行为，使用 TaskBar 本项目运行一次 list/dry-run，并验证 npm 产物包外执行。

SQLite 采用 Node.js 内置 node:sqlite；受支持运行时为 Node.js >=24.9.0，当前版本会输出实验性 API 提示。该选择避免用户为同步运行安装 Python 或原生扩展构建工具，不修改系统 Node.js。

## 2026-11-08 试运行反馈接续

本轮用户已授权实施 [当前目录注册与分类登记方案](init-plan.md)，测试后更新本机已安装的 TaskBar，并提交本次变更。补充 init、分类登记、目录感知列表及首次使用提示；分类标准和任务创建由 Agent/skill 维护。其余反馈继续按原范围保留，不自动扩展为全部修复。
