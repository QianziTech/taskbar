# 验证记录

## 2026-11-09 本地源码验证

- `npm test`：构建成功，32 项测试通过；新增时间优先级回退、倒序/同时间稳定排序、源文件不改写和 archive 展示规则覆盖。
- `npm run typecheck`、`npm run lint`、`npm run format:check`：通过。修正 Vue 响应式对象比较后重新构建并完成类型/lint/格式和真实浏览器验证。
- Playwright 对 `127.0.0.1:4317` 的构建页面验证：95 项任务默认显示 67 项，全部状态 95 项、已归档 28 项；点击归档任务后刷新深链接，自动切到全部状态且详情恢复。
- 将 projects 响应延迟 1200 ms，观察加载遮盖及 main.inert；完成后撤销。模拟该接口 HTTP 500，错误可见、遮盖和 inert 撤销；解除模拟后刷新恢复。
- 390 × 844 窄屏无横向溢出（scrollWidth 375，innerWidth 390）；任务优先级、更新时间、合并状态和阅读详情可见。验证截图为本机临时产物，不进入产品包。
- `prepare-review --check-size --json`：当前范围未超限。API 保留正式状态和 area，Web 按位置显示归档不改变源状态。

## 提交与本机安装

- 实现提交 `fc9453e`，commit-msg hook 正常通过。
- `npm pack --workspace packages/taskbar-cli` 构建 0.5.0 tarball；`npm install -g D:/Programing/TaskBar/taskbar-cli-local-0.5.0.tgz --registry=https://registry.npmjs.org` 成功，未改 npm 全局 registry。
- `taskbar --version` 和 `npm ls -g taskbar-cli-local --depth=0` 均为 0.5.0。原进程已退出后，在原回环端口 `http://127.0.0.1:1151` 启动全局安装的服务；源码临时服务不作为交付服务。
- 本机 `/api/openapi.json` 版本为 0.5.0，首页与 `/api-docs` 返回 200。任务查询返回本项目 8 项，新建两包 priority=P1，classification 分别为任务包接入/文档治理；页面深链接显示本包详情与 P1。
- 复用原 `~/.taskbar/config.json` 和 SQLite，除本轮新模块登记外未迁移存储。无 npm 发布、远端推送或其他项目修改。

## 一审缺口修复与复测

- 首次一审指出正文 `优先级：P9` 未告警；已改为先读取正文原值再校验，提交为 `a946420`。新增测试覆盖 P9、urgent、附加文本和空值，缺失字段仍不告警。
- `npm test` 重新构建并通过全部 33 项测试；typecheck、lint、format:check 再次通过。
- 修正后的 0.5.0 tarball 已重新全局安装并在 1151 端口重启。直接调用安装目录的解析器，P9 返回 priority=null 和优先级警告；OpenAPI 仍为 0.5.0，首页 200。复核使用此版本。

## 限制

仅 README 文件时间回退不能保证 clone/复制前后一致；跨机器稳定排序应维护 updated_at 或正文最近更新。登记关系仍只在本机，本轮按用户选择不迁移存储。远端上传、飞书和定时任务不在本轮范围。
