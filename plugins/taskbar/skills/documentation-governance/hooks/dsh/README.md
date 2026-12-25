# DSH 任务包 Hook 与会话阅读

此 Bundle 包含原有生命周期 Hook 和独立只读会话入口。启用 `taskbar-documentation-governance` 时继续配置 `python`、`hookScript`、`workspaceRoot`（或显式 `scope: global`）和可选 `docsRoot`。`hookScript` 指向的 skill 需要包含同目录下的 `dsh_context.py`。

新对话的“查看工作区任务”在工作区检测通过且 Hook 启用时出现，可阅读真实任务并追加提示词到当前草稿；用户确认发送后才执行。既有对话的 `TaskBar` 标签读取该 DSH 会话已有绑定，显示任务 ID、状态和任务包内 Markdown 材料。没有绑定时可选择任务预览，页面读取不创建绑定、不修改任务或运行生命周期命令。宿主的标签列表为全局注册，因此未绑定会话仍可见 TaskBar 标签，并显示未关联说明。

`taskbar-docgov-reader` 通过宿主已认证、仅 owner 的精确 Connection 路由读取会话实际工作目录，复用 profile 中启用的 Hook 配置和 skill 本地识别能力，不依赖全局 TaskBar CLI 或 `taskbar-dsh` 看板 Bundle。配置冲突、脚本缺失和读取失败显示具体错误；工作区未启用或明确禁用时不展示新对话入口。

既有会话向新对话填入提示词时，优先选择包含该会话的工作区。未找到归属时，只有主目录唯一匹配才能继续。若多个工作区共用该目录，请从目标工作区的新对话打开“查看工作区任务”。

阅读入口与 Hook 完成/审查行为独立。此包保留 DSH `0.2.2-rc.5`、`0.2.3-alpha.3`，增加 `0.3.0-rc.2`、`0.3.0-rc.5`、`0.4.0-alpha.1`。目标版本 `0.3.1` 和 `0.4.0` 已列入安装范围，待正式版发布后复验。
