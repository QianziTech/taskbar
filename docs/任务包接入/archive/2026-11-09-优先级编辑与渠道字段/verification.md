# 验证记录

## 源码与页面

- `npm test` 构建通过；首次 2 项失败为 Windows 测试清理时 SQLite 连接尚未关闭，调整夹具关闭顺序后 `node --test packages/taskbar-cli/tests/*.test.mjs` 全部 37 项通过。
- `npm run typecheck`、`npm run lint`、`npm run format:check` 全部通过；补齐保存状态提示后重新 build 和工程检查通过。
- 新增 priority 测试覆盖 BOM/CRLF/注释/正文保留、旧包新增 frontmatter、null 清空覆盖旧正文值、非法元数据、旧 SQLite 增列与身份保留、原件/DB 一致、手工修改后刷新、预览字段、非法参数/额外路径/外域/重复身份/未选范围拒绝，以及 DB 失败后的原件保存提示与刷新恢复。
- Playwright 在临时独立项目测试真实页面：修改 P0 后列表、详情及刷新一致；清空后刷新不回落到正文 P3；延迟保存时控件禁用并显示保存中；模拟 500 保留旧列表值并显示错误，解除模拟后重试成功。最后源 priority 和 SQLite 均为 P3，正式状态仍为 active，原正文保留。测试没有改动业务任务。
- 390 × 844 页面无横向溢出（scrollWidth 375），编辑控件可用。测试使用端口 4318 和系统临时目录，非交付服务。

## Warehousing skill 更新

- 更新前对比 `.agents/skills/documentation-governance` 与 `.claude/skills/documentation-governance`：7 个待更新文件均与旧源码一致，无本地差异冲突；Claude 侧独有 `scripts/_tmp_input.json` 保留。
- 已同步 SKILL.md、review-protocol、task-document-templates、taskbar-integration、evidence.py、docgov.py 和 test_implementation_review.py；本轮补充的优先级交互说明再次同步到两端。
- 两端 `docgov.py prepare-review --help` 均包含 `--check-size`；Codex 副本的 `test_implementation_review.py` 30 项通过。副本逐文件核对一致；未安装 Hook、修改 reviewer 配置或修改其他业务代码。

## 交付

- 实现提交 `2e18e95`，commit-msg hook 正常通过；`npm pack --workspace packages/taskbar-cli` 构建 0.6.0 tarball，随后通过现有全局 npm 前缀安装。
- `taskbar --version` 和 `npm ls -g taskbar-cli-local --depth=0` 确认为 0.6.0；原回环端口 1151 已重启为新安装服务，首页 200，OpenAPI 为 0.6.0 且含 `/api/task/priority`。
- 安装后的真实页面仅对本轮 TB-PRIORITY-001 操作：P1→P2→P1，逐次核对 API，再刷新页面确认 P1 保留；原 README 恢复原值，SQLite priority=P1、state=active，读取本项目 9 项正常。该操作同时验证用户已有 DB 增列，未更改其他任务优先级。
- 两端 Warehousing skill 与维护源码的全部有效文件逐字节一致，目标独有临时文件保留；没有改 Hook、reviewer 或业务仓库。
- 飞书仅更新既有规划任务及同步预览字段，未调用飞书、建表或执行远端回写。

## 一审缺口修复

- 一审发现末尾 YAML `|+` 多行标量的尾部换行可能被截短，违反无关字段内容保留。修复解析时包含分隔符前的换行，输出仅去掉由关闭分隔符补回的最后一个换行；移除无条件 trimEnd。对应提交 `eac97d8`。
- 新增 LF/CRLF 两种任务样本，比较保存前后所有元数据值（仅 priority 改变）和原正文；目标回归 5 项通过，全部 Node 测试 38 项通过，build/typecheck/lint/format:check 通过。
- 修复后重新打包安装 0.6.0 并重启原端口。直接使用全局安装的 writePriorityMetadata 验证 `custom: |+` 仍为两个尾部换行；首页 200，OpenAPI 0.6.0。页面实现未变化，前述浏览器证据仍适用。
