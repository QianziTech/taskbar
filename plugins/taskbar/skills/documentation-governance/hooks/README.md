# 可选项目 Hook

只有用户要求自动收尾时安装；不是每次 Skill 调用的前置动作。
先按 [适配说明](../references/harness-adapters.md) 配置实际可用 reviewer。

UserPromptSubmit 可按当前提示里的任务包路径或任务 ID 绑定会话；Stop 只在已绑定、无后台任务、非递归且最后回复有独立行 `DOCGOV_COMPLETE` 时进入候选验收。标记表示原任务实现与验证证据已就绪，首次低成本实现审查由随后的 Stop 流程发起，不要求发出标记时 diff 已经审查。
候选验收必须经过实际低成本实现审查；普通结束不推进，模型路径正常归档仍须有已审查的实现 diff。高级复检不由 Hook 自动授权。
无提炼无需额外收据；异常允许对话结束但不归档。有限返工和重复事件保护由共享核心维护。

安装器生成 120 秒 Hook 进程超时；随后原生 reviewer 的等待与停止由宿主管理，该超时不限制模型审查时长。旧配置应显式重装，不绕过宿主信任。

## 执行证据

任务绑定收据记录当前原生事件提供的会话 ID、运行 ID 和相关轮次等来源。支持注入上下文的宿主会给出 `record-execution` 的绑定参数。实际实施、验证或重要澄清发生后，由 Skill 调用该命令将摘要及依据写入任务包。`session_id` 缺失时，`run_id` 保留为运行引用。普通 Stop 沿用现有流程。

未接收 Hook 上下文时，可以使用已知的原生 ID、链接、导出或摘要手工记录。通过 [Skill 的执行日志入口](../SKILL.md#执行日志与会话续接)读取和补挂。Hook 收据中可能带有本机 transcript 路径，执行日志中的原文引用由执行者按实际访问与共享范围填写。

## 工作区范围与本地检测

所有原生入口先经过 `handle_workspace_event → core/workspace.py`，再进入原有绑定/收尾逻辑。检测只读当前工作区入口与任务 README；不调用 TaskBar、不读取数据库、不登记、不自动 adopt。TaskBar 缺失或故障不影响本地任务能力。

- 默认 `--scope workspace --repo <工作区>`。安装器将所选工作区写入命令或扩展配置；事件必须提供真实绝对 cwd。`--repo` 不再是缺 cwd 时的回退。Copilot Cloud 的 `--repo .` 是 checkout 内的配置锚点，仍必须检查事件 cwd。
- 用户明确选择跨工作区加载时，命令入口加 `--scope global`，JS 扩展配置使用 `scope: "global"`；按每个会话的实际目录检测。全局模式的自定义/共享 docs 关系来自各工作区自身声明，固定 `--docs-root` 不能把其他普通目录变成已接入项目。此选项只改变运行范围，安装器仍不写用户级配置。
- 默认 docs 只是候选；实际任务须有 module/active或archive/task 结构、可解析状态和目标。兼容无 task_id 的旧包，不要求 review_scope 或整套模板。普通 docs、skills/templates/examples 副本及 TaskBar 安装都不足以启用。
- 支持明确的文档根参数、工作区 AGENTS/README 中的文档入口链接，以及挂载/独立 docs。跨仓库使用明确的文档根声明或已配置父工作区与任务 `review_repositories` 的关系；不按相邻目录或相同 remote 猜测。
- 默认模式在当前仓库边界停止。共享父工作区内的嵌套 Git 仓库只有声明了任务实现仓库关系才可使用父工作区 Hook；独立 worktree 需要自身的明确文档关联。
- 当前提示的准确任务优先于扫描，已有绑定恢复时重新核对。缺失/损坏目标、冲突根和未知目录安静跳过；不存在的任务不写候选绑定。只有归档包可支持阅读，不能自动绑定归档任务。
- 预检测和绑定共用完整路径/短路径识别。可在当前工作区发送 `继续执行任务 TB-HOOK-001`、`任务 ID：TB-HOOK-001` 或单独发送 `TB-HOOK-001`。ID 精确匹配文档根内的 README `task_id`，只绑定唯一的 active 任务包。ID 与同时提供的路径须指向同一任务。
- 用户明确切换到无效任务时，清除本工作区当前会话的旧绑定，后续 Stop 不会推进上一个任务。插件生成的接续输入不构成切换授权。Cline SDK 使用显式 `docgov-bind <任务 ID 或路径>`。

普通已有项目无需新增配置。自定义根、尚无包但明确接入的项目，或覆盖显式全局模式时，可在现有 `AGENTS.md` 或根 `README.md` frontmatter 中声明；两文件同字段冲突时跳过：

```yaml
docgov:
  docs_root: notes             # 相对该工作区；也可明确指向共享 docs
  hooks:
    dsh: false                 # 对该端明确禁用，优先于全局模式
```

`hooks: false` 禁用该工作区所有端；未写 hooks 不表示自动安装。`docs_root` 可单独使用，空文档根仍可承接用户明确的新建请求，但 Hook 不造包。安装参数 `--docs-root` 与声明冲突时不选第一份。仅需要阅读的 `detect-workspace`/`search` 不受 Hook 禁用影响。

```text
python <skill>/scripts/docgov.py detect-workspace --cwd <绝对目录> --harness codex
python <skill>/scripts/docgov.py --docs-root <文档根> detect-workspace --cwd <目录> --task <任务>
python <skill>/scripts/docgov.py search <ID或关键词> --cwd <目录>
```

返回 `supported`、`unsupported` 或 `uncertain`，支持时另给 `hooks_enabled`。检测支持只说明材料与关系可识别，不代表已授权执行或验收。

Cursor 先从 `workspace_roots` 唯一确定目录；多根只有明确 cwd 或本轮绝对任务路径能唯一定位时才处理。OpenCode 每次用 `session.get({sessionID}).location.directory`，不使用插件实例位置。Cline 每轮注入前复核本地禁用和会话位置；OpenCode 位置不明/不再适用时移除本插件旧上下文。

旧 Pi/Cline/OpenCode 生成入口需显式重装以携带 repo；旧 DSH 覆盖需补 workspaceRoot 或显式 global。项目卸载仅移除该入口，不会同时卸载用户级入口；共存时要停用全局作用于本项目，可先使用上述 hooks 禁用声明，再按宿主方式重载/卸载。已在内存中的原生扩展仍需重载，不能凭删文件宣称当前会话已停止。

旧绑定的无 Harness 文件名不再逐次兜底读取。安装器在 `--apply` 时仅迁移身份明确的当前端记录；当前格式已有记录时不覆盖，身份不明的记录留存并要求重新指定任务。旧 Codex Hook 配置继续在安装时改写到当前结构，重装后只运行当前入口；无调用方的旧安装函数包装已移除。旧任务正文状态属于源材料格式，保留只读识别；归档后 Stop 恢复是当前流程的幂等行为，继续复用。

## 统一目录职责

已实现适配的端统一放在 `hooks/<harness>/`，以 `adapter.json` 为查找入口。该文件是 docgov 自己的安装与协议选择定义；不是宿主原生配置，也不是 Agent Plugins 标准清单。安装器和协议转换读取同一份定义，按目标格式生成宿主文件。

```text
hooks/
├── codex/adapter.json          # 命令型：配置路径、事件、启动和输出方式
├── claude-code/adapter.json
├── codebuddy/adapter.json      # 其他命令型端按同一方式组织
├── pi/
│   ├── adapter.json           # 扩展的安装位置、模板和运行入口
│   ├── entry.template         # 替换源码 URI、Python、共享脚本和目标工作区
│   └── extension.mjs          # 宿主原生事件桥接
├── cline/                     # 同样包含定义、入口模板与扩展
├── opencode/
├── workbuddy/adapter.json     # 本地插件导出定义
├── dsh/
│   ├── adapter.json           # 标明原生 bundle 入口
│   ├── package.json
│   ├── cordis.patch.yml
│   └── index.mjs
└── run-core.mjs               # JS 扩展共用的 Python 进程调用
```

命令型宿主直接启动 `scripts/hook_entry.py`；扩展型宿主先加载 `.mjs`，再调用同一 Python 入口。`scripts/install_hooks.py` 保留配置合并、旧配置迁移与卸载；`scripts/adapters/native.py` 保留输入转换和输出编码；任务生命周期仍在 `scripts/core/`。安装命令与生成配置位置保持，旧入口的范围参数升级按上节处理。

Copilot Cloud 读取 `copilot/adapter.json`，仅选择 Linux 启动方式，实际身份仍为 `copilot`。未确认的 Windsurf 旧版只有手工身份，尚无 `adapter.json`，不会被视为已实现自动适配。定义文件存在也不改变下表验收状态。

## 多端入口与验证边界（2026-11-28）

下表区分已写入的适配代码与真实产品验收。配置生成、SDK 测试和真实模型闭环不是同一结论。标记为部分接入的端仍属于 TB-HOOK-001 本期未完成范围。

| Harness 标识 / 运行面 | 安装或接入物料 | 当前处理与限制 |
| --- | --- | --- |
| `codex` | [adapter.json](codex/adapter.json) → `.codex/hooks.json` | 原 UserPromptSubmit/Stop 保持兼容；本轮回归测试，未重装到用户项目 |
| `claude-code` | [adapter.json](claude-code/adapter.json) → `.claude/settings.local.json` | 保留 command + args；跨工具导入出现其他端特征时拒绝冒用身份 |
| `pi` | `.pi/extensions/documentation-governance.ts` → [extension.mjs](pi/extension.mjs) | 1.6.0 的 input / before-settle、排队/取消/旧标记处理；真实 Loader/dispatcher 已测；边界没有其他扩展后台任务清单，因此标记只提醒，不推进验收；TUI/RPC 与 reviewer 待验 |
| `workbuddy` | `--plugin-dir` 导出插件，再由 WorkBuddy CLI 以 `--scope local` 安装 | 本机 5.11.3 的工作区本地安装及目录隔离已验证；Stop 未暴露结束原因，自动验收关闭；桌面真实事件/reviewer 待验 |
| `codebuddy` | `.codebuddy/settings.local.json` | Bash 命令、UserPromptSubmit/Stop、`continue:false` 转换；没有明确正常结束原因时仅绑定，不自动验收 |
| `dsh` | [Cordis bundle](dsh/package.json)，默认禁用 | 0.2.2-rc.5 临时 profile 加载及 pre-step 绑定已测；session/event 收当前回复，turn-stopping 检查当前轮；缺后台工作全貌时不验收 |
| `gemini` | `.gemini/settings.json` | BeforeAgent/AfterAgent、prompt_response 与 deny 接续转换；官方事件未给后台状态，实际默认仅绑定/提醒 |
| `cursor` | `.cursor/hooks.json` | beforeSubmitPrompt 绑定；afterAgentResponse 按 conversation/generation 保存一次回复，stop 消费；缺后台状态不自动验收；不向不支持的 prompt 输出注入上下文 |
| `copilot` CLI | `.github/hooks/documentation-governance.json` | camelCase 输入，exec/args；userPromptSubmitted 的命令输出被宿主忽略，绑定仍落盘；主 agentStop 缺最终文本，手工验收 |
| `copilot` Cloud | 安装器 `--harness copilot-cloud` 生成同位置 Linux 配置 | 是分发目标而非另一 Harness 身份；使用 python3 和仓库相对路径，skill 必须在 checkout 内；真实云端作业未运行 |
| `qwen` | `.qwen/settings.json` | UserPromptSubmit/Stop、最终回复、background_tasks/crons；真实信任加载、交互/非交互与 reviewer 待验 |
| `opencode` | `.opencode/plugins/documentation-governance/index.ts` → [extension.mjs](opencode/extension.mjs) | 当前 `@opencode/plugin` API 的 prompt 和 session instructions；卸载清理；未找到可安全接续的前置停止边界，自动验收未实现 |
| `cline` | `.cline/plugins/documentation-governance.mjs` → [extension.mjs](cline/extension.mjs) | SDK/Core 插件的 `/docgov-bind <任务 ID 或路径>`、beforeRun 注入与 afterRun 正常结束观察；不从历史 snapshot 猜本轮输入，不自动接续；VS Code/桌面加载待验 |
| `kiro` IDE 1.x / CLI V3 | `.kiro/hooks/documentation-governance.json` | version:v1 / hooks 数组，命令 stdout 注入；主 Stop 数据与继续契约不足，手工验收。本机 2.2.2 不适用此物料 |
| `windsurf` / Cascade 旧版 | docgov 手工命令 | 未定位目标版本，未生成未经确认的旧版配置；不能用 Devin 文档重定向宣称兼容 |
| `devin` Local / CLI | `.devin/hooks.v1.json` | 顶层事件数组、prompt_id、block；主 Stop 没有最终文本，手工验收；两运行面待验 |

Copilot CLI/Cloud 和 Kiro IDE/CLI 使用产品身份：两者分别共用配置搜索路径，不能靠文件名伪造当前运行面。同一产品的运行面分别验收，仍与其他产品隔离 reviewer、pending 请求和绑定。

## Harness 身份从哪里来

docgov 以接入入口显式传给 Python 的 `--harness` 选择会话绑定和 reviewer 配置。下表记录当前各适配器的声明位置。宿主允许注入绑定上下文时，提示会给出相同的标识和手工参数。

| 声明入口 | 宿主标识 |
| --- | --- |
| 安装器生成的宿主命令配置 | `codex`、`claude-code`、`codebuddy`、`gemini`、`cursor`、`qwen`、`devin` |
| WorkBuddy 插件导出的 Hook 命令 | `workbuddy`。接入用的 `.codebuddy/settings.local.json` 路径由宿主共用 |
| Copilot CLI/Cloud 和 Kiro IDE/CLI 的生成配置 | 分别使用 `copilot` 和 `kiro`。安装目标 `copilot-cloud` 生成的命令仍传 `--harness copilot` |
| 原生扩展或 bundle 里的 Python 启动调用 | Pi、DSH、OpenCode、Cline 分别传 `pi`、`dsh`、`opencode`、`cline` |
| 手工 CLI | 主 Agent 根据实际会话传当前端标识。旧 Windsurf/Cascade 目前只有 `windsurf` 手工入口 |

Hook 收到可识别的冲突输入会跳过绑定和推进。检查项包括事件携带的 `harness`、Cursor 的 `cursor_version`、Copilot 的 `sessionId`，以及导入旧双端 Hook 时出现的 WorkBuddy/CodeBuddy 共用的 `generation_id` 或无明确宿主的 `timestamp`。Claude Code 与 Devin 均使用 `prompt_id`，旧双端适配通过 Claude Code 的 `transcript_path` 与 `permission_mode` 共同识别其输入。普通 shell 直接运行 docgov 时没有 Hook 事件，CLI 按显式参数选配置。派发前仍须核对请求身份与实际会话。

## 生成与卸载

从 skill 的 `scripts/` 定位命令。省略 `--apply` 只预览，不写配置；`all` 仅保持 Codex + Claude Code，绝不扩为所有新端。

```text
python <skill>/scripts/install_hooks.py --harness pi --repo <项目>
python <skill>/scripts/install_hooks.py --harness pi --repo <项目> --apply
python <skill>/scripts/install_hooks.py --harness pi --repo <项目> --action uninstall --apply
python <skill>/scripts/install_hooks.py --harness workbuddy --repo <项目> --plugin-dir <本地插件目录> --apply
python <skill>/scripts/install_hooks.py --harness copilot-cloud --repo <包含skill的仓库> --apply
```

WorkBuddy 导出不启用插件，后续按下节使用原生 `local` 范围。卸载导出目录中的本工具 Hook 条目不会删除宿主安装记录。项目扩展入口引用当前 skill 的绝对位置，移动 skill 后须显式重装。Cloud 物料不含本机 Python/源码绝对路径，云端须有 Python 及完整 skill。

### WorkBuddy 工作区本地安装

Skill 保留在工作区 `.agents/skills/documentation-governance`，WorkBuddy 可沿用现有 `.workbuddy/skills/documentation-governance` 链接。Hook 插件使用原生 `local` 范围：启用项写入该工作区 `.codebuddy/settings.local.json`，宿主安装记录应为 `scope: local` 并带目标 `projectPath`。插件文件仍可放在宿主用户目录的共享缓存中，缓存位置不决定生效范围。

1. 用上面的 `--plugin-dir` 导出到 `<工作区>/.workbuddy/docgov-marketplace/plugin`，在市场根的 `.codebuddy-plugin/marketplace.json` 声明下面的插件。
2. 使用 WorkBuddy 自身随包 CLI；Windows 入口通常是 `<WorkBuddy安装目录>/resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs`，由 Node 启动。直接调用时，仅给该子进程的 `CODEBUDDY_CONFIG_DIR`、`WORKBUDDY_CONFIG_DIR` 传入桌面实际配置目录（默认 `~/.workbuddy`），避免操作独立 CodeBuddy 的 `~/.codebuddy`。沿用已设置的自定义目录，不修改系统环境变量。
3. 在目标工作区运行以下原生命令。不要省略 `--scope local`；桌面插件页的用户级开关不能替代它。市场注册与缓存可以复用，但插件启用必须只在目标工作区。

```json
{
  "name": "taskbar-local",
  "owner": {"name": "TaskBar"},
  "plugins": [
    {"name": "taskbar-documentation-governance", "source": "./plugin"}
  ]
}
```

```text
<WorkBuddy CLI> plugin marketplace add <工作区>/.workbuddy/docgov-marketplace
<WorkBuddy CLI> plugin install taskbar-documentation-governance@taskbar-local --scope local
<WorkBuddy CLI> plugin enable taskbar-documentation-governance@taskbar-local --scope local
<WorkBuddy CLI> plugin list --json
```

安装会保留既有禁用状态，因此显式执行同范围的 `enable`。确认目标工作区显示 `scope: local`、`enabled: true`，另一个未安装工作区不出现该插件；已有会话运行 `/reload-plugins` 或新建会话，并按宿主要求信任工作区。原生安装与目录隔离不等于桌面 Hook 事件或模型验收已通过。

Windows 5.11.3 的非 Git 工作区可能出现安装成功但列表缺项：安装记录写入的小写盘符路径与加载器使用的 `realpath` 大写盘符路径被区分。遇到这一已确认问题，核对实际目录后仅把该插件、该工作区的 `installed_plugins.json` 中 `projectPath` 修正为实际 `realpath`，保留其他记录，再查列表；不以添加用户级启用来绕过。

用户已要求把既有用户级安装迁到本地时，先完成本地安装与启用，再移除同一插件的用户级安装，保留缓存及其他插件数据；核对本地启用及其他工作区无插件。移除用户级安装不能代替停用已经加载它的旧会话，旧会话仍需重载或重开。

```text
<WorkBuddy CLI> plugin uninstall taskbar-documentation-governance@taskbar-local --scope user --keep-data
```

`--repo` 限定 Hook 的目标工作区，不能代替事件 cwd。即使用户级插件收到其他工作区事件，也须经过本地支持及范围检测；默认本地安装规则保持。

### DSH profile 安装

DSH 使用包管理器在明确选择的 profile 中加载 [bundle](dsh/package.json)；不由普通安装器编辑 profile：

```text
dsh plugin --profile <目标profile> add <skill>/hooks/dsh
dsh --profile <目标profile> --patch <启用覆盖文件> --dump-config
```

覆盖文件按当前 profile 格式设置 `id: taskbar-documentation-governance`、`disabled: false` 和完整 `config: {python: <解释器>, hookScript: <skill>/scripts/hook_entry.py, workspaceRoot: <目标工作区>}`；自定义根可加 `docsRoot`。默认 scope 为 workspace；显式 `scope: global` 时逐会话检测，不要求 workspaceRoot。未选择全局且缺 workspaceRoot 时配置报错，不能静默扩展范围。包本身只有 Cordis 入口，Python 核心来自所配置 skill。停止使用时通过 profile 禁用该行或 `dsh plugin --profile <目标profile> remove taskbar-docgov-dsh`；不修改其他 profile。此次只有临时测试 profile，用户 profile 未安装。

2026-11-28 已按上游 `dsh-v0.2.3-alpha.2`（`4b399c39a6`）复核：`dsh-plugin-manager` 仍声明 profile 修改影响使用它的全部会话；`hooks-codex` / `hooks-claude-code` 的 `configPath` 仍为进程级配置，按会话发现项目配置仍是源码中的 `TODO(per-session-hook-config)`。Agent preset 是另一种会话组合机制，不能把当前 Host bundle 的 profile 安装直接视为工作区安装。本轮仅更新源码仓并核对规范，既有适配的真实运行验证仍基于 0.2.2-rc.5，未升级桌面程序或修改用户 profile。

## 部分接入端的手工路径

普通结束不推进。核对整包目标、真实验证和后台工作后，在当前宿主显式运行：

```text
python <skill>/scripts/docgov.py --docs-root <docs> bind --task <任务> --session <实际session> --harness <当前端>
python <skill>/scripts/docgov.py --docs-root <docs> report-complete --task <任务>
python <skill>/scripts/docgov.py --docs-root <docs> formal-review --task <任务> --harness <当前端>
```

`review_requested` 只表示材料就绪。主 Agent 依当前端真实可用工具执行和回填；没有原生 reviewer 时保留未验收状态，也可在用户明确整体验收后按原 `record-acceptance` 路径完成。不得启动第二个 CLI 模拟 reviewer。

## Agent Plugins 1.1 方向

`hook_entry.py --protocol portable --harness <真实端> --repo <工作区>` 仅提供当前需要的 UserPromptSubmit/Stop 语义转换；跨工作区加载需显式 `--scope global`。prompt 上下文键为 `additional_context`，请求接续为 `decision: continue`；无意见和故障时 stdout 为空。进程 cwd 可能是插件根，项目按事件 cwd 核对。

1.1 Working Draft Stop 不提供最终回复，也不证明子代理/后台全部结束，故该入口不自动验收；不会把原生 last_assistant_message 冒充标准字段。没有完整 Portable 插件发现/加载实现，不升级根 plugin.json，也不宣称完整 1.1 合规。

## 协议依据

- Claude/Codex：`https://code.claude.com/docs/en/hooks`、`https://learn.chatgpt.com/docs/hooks`
- CodeBuddy/WorkBuddy：`https://www.codebuddy.cn/docs/cli/hooks`、本机 WorkBuddy 5.11.3 随包 `cli/dist/codebuddy-lite-wb.mjs` 与 builtin 插件清单。
- Pi：本机 `@earendil-works/pi-coding-agent@1.6.0` 的 `docs/extensions.md` 和 `dist/core/extensions/types.d.ts`。
- DSH：`https://github.com/deepseek-ai/deepseek-harness` 的 agent/runtime-types、session/types、working-directory 及本机 0.2.2-rc.5 Loader。
- Gemini/Cursor/Copilot/Qwen：`https://geminicli.com/docs/hooks/reference/`、`https://cursor.com/docs/hooks`、`https://docs.github.com/en/copilot/reference/hooks-reference`、`https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/`。
- OpenCode/Cline：`https://opencode.ai/docs/build/plugins/server/`、`https://docs.cline.bot/sdk/plugins.md`、Cline 官方仓库 `sdk/packages/shared/src/agent.ts` 与 `sdk/packages/core/src/services/plugin-command-api.ts`。
- Kiro/Devin：`https://kiro.dev/docs/hooks/`、`https://kiro.dev/docs/hooks/types/`、`https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks`。
- Portable：`https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.1.0.md` §7.3.5、§7.3.8。
