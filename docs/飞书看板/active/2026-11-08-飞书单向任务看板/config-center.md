# 飞书接入配置中心与目的地导入（2026-11-17 本轮）

本轮吸收用户 2026-11-17 的接入体验反馈，仍在 TB-BOARD-001 原有目标内：让"每项目一份飞书单向看板"真正可用。

## 问题

- 配置藏在任务详情 → 同步预览 → `<details>` 里，必须先选任务才能配连接，全局无处可去。
- 表单要求手抄 Base token、Table ID、根文件夹 token、正文地址前缀、两个环境变量名，以及 14 项 `fieldIds` 的 JSON。
- 凭据只能来自进程环境变量，改完要重启；页面只显示"已提供/缺少"。
- 权限缺口没有分步指引，失败信息止于一条 API 报错。

## 配置契约调整

- 全局 `integrations.feishu`：`appId`、`identity`（`app` / `user`）、`tenantDomain`、可选 `env` 变量名覆盖。凭据文件另存，不进 `config.json`。
- 项目 `destinations.feishu`：`enabled`、`appToken`、`tableId`、`folderToken`、`documentUrlBase`、`fieldIds`。由向导写入，不再手工填写。
- 本机凭据 `~/.taskbar/credentials.json`（`0600`）：`feishu.appSecret`、`feishu.user`（access/refresh token、期限、scope、openId、姓名）。环境变量存在时优先。

## 界面结构（2026-11-17 二次调整）

用户指出第一版把两类配置混在一个页面，且入口只在顶栏。按"侧栏全局配置 + 项目弹窗"重排：

| 层级 | 承载内容 | 形态 | 组件 |
| --- | --- | --- | --- |
| 全局（跨项目） | 飞书应用 App ID / Secret、运行身份、租户域名、用户授权（设备码、粘贴令牌兜底）、项目目的地总表、权限清单 | 侧栏底部「⚙ 全局配置」→ 整页视图 | `GlobalSettings.vue` |
| 项目（当前项目） | 多维表格链接、任务表、根文件夹链接、字段映射、启用开关、连接检查 | 侧栏「⚙ 项目目的地设置」→ 模态弹窗 | `ProjectDestinationDialog.vue` |

- `TaskWorkspace.vue` 维护 `view: 'tasks' | 'settings'` 与 `destinationProject`，用 `provide/inject`（`navigation.ts` 的 `openSettingsKey`、`openDestinationKey`）让侧栏、飞书状态卡、全局配置表都能唤起弹窗，无需层层传事件。
- 全局页预留追加能力：新增渠道只需在自己的 section 里加卡片，不改侧栏入口与路由。
- 任务详情「同步预览」内的飞书卡片降级为只读状态 + 两个跳转，不再承担配置。
- 弹窗再次打开已有目的地时，用 `destinationView()` 新增的 `baseUrl` / `folderUrl`（由已存 `documentUrlBase` 的 origin 反推）回填输入框，"修改"不必重新翻飞书找链接。
- 后端提示语统一指向「全局配置」页（原为"设置页"），避免用户在弹窗里找不到入口。

## 直接选择目的地（2026-11-17 三次调整）

用户反馈即便能解析链接，也不该逼人回飞书复制；既然凭据已配好，应能直接选。

- 新增只读浏览：`GET /api/settings/feishu/drive?folder=<token>` 与 CLI `taskbar feishu browse`。从根目录（`drive/explorer/v2/root_folder/meta` 取 token）逐层列出 `drive/v1/files`，只保留 `folder` 与 `bitable`；`shortcut` 指向多维表格时按 `target_token` 走，避免选中 wiki 链接后解析不了。其余类型计入 `ignored` 并在界面注明"已略过"。
- 弹窗里两个链接旁边各有一个「从账号选择」按钮：选表格回填 Base 链接，选文件夹回填文件夹链接；两者都齐了自动读取表与字段。仍保留粘贴，权限不足时不是死路。
- 权限缺口不吞错：`99991672` 会解析出所需 scope 与官方申请链接，界面显示「去开放平台开通 ↗」和「重新读取」。原因是本机实测该应用只有多维表格与云文档权限，缺 `drive:drive` / `drive:drive:readonly` / `space:document:retrieve`。
- 应用身份与用户身份都从各自根目录开始；应用只能看到被授权为协作者的资源，所以"选不到"通常意味着没加协作者，而不是接口坏了。

## 实施步骤

1. `src/credentials.ts`：本机凭据读写，原子写、`0600`、无 secret 回显。
2. `src/config.ts`：新增全局 `integrations.feishu`；项目 `identity` 降级为兼容字段。
3. `src/adapters/feishu/links.ts`：链接/裸 token 解析，识别 base、table、folder、docx、wiki 与租户域名。
4. `src/adapters/feishu/setup.ts`：表清单、字段清单、字段映射建议、创建缺失字段、建立 Base/文件夹。
5. `src/adapters/feishu/oauth.ts`：设备码授权、轮询、刷新、落盘。
6. `src/adapters/feishu/auth.ts`：身份解析与 token 获取下沉，客户端不再直接读环境变量。
7. `src/application/feishu-setup.ts`：设置读写、导入编排、连接检查、权限清单。
8. `src/api/schemas.ts`、`src/server/routes.ts`、`web/`：侧栏全局配置页与只读状态组件。
9. `src/cli.ts`：`settings`、`feishu import|login|logout`。
10. 测试、类型、静态检查与文档。

## 验收

- 全新用户从侧栏「⚙ 全局配置」出发：填 App ID/Secret（或授权登录）→ 再从「⚙ 项目目的地设置」粘贴 Base 链接 → 粘贴或新建根文件夹 → 确认字段映射，即完成配置，全程不抄 token。
- 保存后无需重启，"检查连接"反映真实结果。
- 字段映射自动生成且可改；缺失字段列出，需显式确认才创建。
- 凭据不出现在 `config.json`、HTTP 响应、日志与构建产物。
- 无 `integrations` 的旧配置仍可读取任务。
- 权限不足时指出缺哪个 scope / 哪一步，而不是只回一条 API 错误。

## 已确认事实

- 2026-11-17 本机 `lark-cli 1.0.98` 已登录用户身份；`base +table-list`、`+field-list` 可读示例 Base `O9pJbrc3taaAbts9RoEcwtc8nGh` / 表 `tblkKJDynAiTB5tm`。
- 该表 22 个字段的 `description` 保存规范键名（`title`、`priority`、`last_sync_at` 等），可作为自动映射主依据；`folder_url` 对应的"任务文件夹"描述不是键名，需要字段名兜底。
- 同一次核对中根目录 `drive files list` 缺 `space:document:retrieve` 失败，说明"账号下列表选择"不能作为唯一入口，链接导入才是主路径。

## 风险与回退

- 设备码端点按 lark-cli 1.0.98 实现取 `accounts.feishu.cn/oauth/v1/device_authorization` + `/oauth/v3/token`；若目标应用未开通用户授权或端点变更，保留"粘贴 user_access_token"入口。
- 本机凭据为明文 JSON，仅靠文件权限保护；不进备份、不进前端、不进日志。需要更强保护时后续接 Windows 凭据管理器。
- 自动导入依赖对目标 Base 的可读权限；无权限只报缺口，不猜 token。
