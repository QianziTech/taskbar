# 可选项目 Hook

只有用户要求自动收尾时安装；不是每次 Skill 调用的前置动作。
先按 [适配说明](../../references/harness-adapters.md) 配置实际可用 reviewer。

UserPromptSubmit 只绑定当前提示里的任务路径；Stop 只在已绑定、无后台任务、非递归且最后回复有独立行 `DOCGOV_COMPLETE` 时执行候选验收。
候选验收必须经过实际低成本实现审查；普通结束不推进。高级复检不由 Hook 自动授权。
无提炼无需额外收据；异常允许对话结束但不归档。有限返工和重复事件保护由共享核心维护。

安装当前项目：`python <skill>/scripts/install_hooks.py --harness claude-code --repo <项目根> --apply`。
安装器生成 120 秒 Hook 进程超时；随后原生 reviewer 的等待与停止由宿主管理，该超时不限制模型审查时长。旧配置应显式重装，不绕过宿主信任。
