# 原生 reviewer 与 Hook 适配

## 显式配置

在工作区根（`<docs-root>` 的父目录）的当前 Harness 目录配置实际可用的模型。Codex 使用 `.codex/reviewers.json`，Claude Code 使用 `.claude/reviewers.json`；其他已登记身份见下表，各文件均是 docgov 配置，不是宿主原生设置。不同 Harness 不互改模型字段。以下是 Codex 示例，模型占位值不能直接运行：

```json
{
  "formal": {
    "provider": "codex",
    "model": "YOUR_AVAILABLE_LOW_COST_MODEL",
    "timeout_seconds": 60
  },
  "substantive": {
    "provider": "codex",
    "model": "YOUR_AVAILABLE_HIGH_CAPABILITY_MODEL",
    "timeout_seconds": 180
  }
}
```

Claude Code 在 `.claude/reviewers.json` 使用相同结构，把 `provider` 改为 `claude-code`。`provider` 可省略，默认当前 Harness；显式填写时必须与所在目录一致。两个深度可分别配置，只用低成本实现审查时可省略 substantive。
不填 `model` 时继承当前端会话模型；本地配置文件一旦存在，不再从旧配置补字段。配置无效时直接报错。

手工 `formal-review`、`substantive-review` 和 `review-result` 的 `--harness` 使用当前主 Agent 所在会话的宿主标识。Hook 提示给出安装或扩展声明的实际标识。没有提示时，依据当前会话和[身份表](../hooks/README.md#harness-身份从哪里来)确认。共享 skill 路径、配置文件是否存在、模型名称和相似的工具都不能确定宿主。无法确认时先说明情况，暂缓生成或回填请求。

```text
docgov formal-review --harness <当前宿主标识> --task <任务>
docgov substantive-review --harness <当前宿主标识> --task <任务> --approved
```

| Harness 标识 | reviewer 文件 |
| --- | --- |
| codex / claude-code | `.codex/reviewers.json` / `.claude/reviewers.json` |
| pi / workbuddy / codebuddy / dsh | `.pi/reviewers.json` / `.workbuddy/reviewers.json` / `.codebuddy/reviewers.json` / `.dsh/reviewers.json` |
| gemini / cursor / copilot / qwen | `.gemini/reviewers.json` / `.cursor/reviewers.json` / `.github/copilot/reviewers.json` / `.qwen/reviewers.json` |
| opencode / cline / kiro / windsurf / devin | `.opencode/reviewers.json` / `.cline/reviewers.json` / `.kiro/reviewers.json` / `.windsurf/reviewers.json` / `.devin/reviewers.json` |

身份集中于 `scripts/core/harnesses.py`；支持手工请求不表示已验证原生 reviewer 或完整自动收尾。运行面能力与配置生成见 [Hook 表](../hooks/README.md)。Copilot CLI/Cloud、Kiro IDE/CLI 复用同产品配置和身份，运行面分开验收，不能按共用路径猜来源。

WorkBuddy 会话的手工参数是 `--harness workbuddy`，读取 `.workbuddy/reviewers.json`。即使技能从 `.workbuddy/skills` 链接到 `.agents/skills`，或插件启用项写在 `.codebuddy/settings.local.json`，会话身份仍是 `workbuddy`。缺少本端模型配置时按下述旧配置规则处理，不能借用 Codex、Claude Code 或 CodeBuddy 的配置。

旧 `<docs-root>/.governance/reviewers.json` 只读兼容：当前端本地文件不存在且旧级别明确声明相同 `provider` 时才读取；另一端的模型不会被采用。迁移时只把匹配当前端的级别复制到对应新文件，不删除旧文件或改动另一端。旧模型未声明 provider 时先迁移，不猜归属。未传 Harness 的旧调用仅在没有已登记端本地配置时兼容原路径；新调用始终显式传入。
用户选择模型，不从旧缓存猜可用性，不设统一子代理模型，不修改全局提供方/推理档位/并发。
不自动重试、换模型或退回确定性验收。
未配置 model 时可继承当前模型，但仍必须完成真实独立审查。补齐配置后使用 `formal-review --recheck` 明确重试，不自动轮询模型。

## 原生调用与隔离

`core/provider.py` 不启动第二个 CLI；Python 无法直接调用宿主工具，返回 `review_requested` 和 `dispatch`，由当前主 Agent 完成调用。

- 先核对 `dispatch.preference.harness` 与实际宿主会话。身份不符时保留原请求待审，并说明发起命令选错了身份。确认可在本端审查后，用本端标识重新生成请求。禁止改绑旧请求或另启 CLI。本端缺少原生 reviewer 时说明能力限制并保留待审。
- 读取 `dispatch.instructions` 与 `reviewer_prompt`；Codex 使用原生 `spawn_agent`，`fork_turns="none"`，只传该审查提示和输入路径。reviewer 只读，不再派发 Agent；这不是工具权限隔离，仍须遵守宿主权限约束。
- 配置了 model 时，核对本次工具暴露的模型与当前 Harness，显式使用该型号。指定模型未暴露或实际调用明确报告模型不可用时，进入下面的异步选择流程；provider 不匹配时说明配置问题，不自动换 Harness 或调用 CLI 绕过限制。只有未配置 model 时继承当前会话模型。不从旧缓存判断工具能力；没有型号信息只能说明无法核实，不能断言不支持。历史继承派发成功也不能证明指定型号已被调用。
- 等待真实 Agent 完成，由主 Agent 保存 assessment JSON，执行 `dispatch.completion_argv` 回填真实 Agent ID、Harness 与实际派发型号；继承且工具未报告型号时省略 `--model`，记录 `inherit-current`。已在运行的同一请求继续等待，不重复派发。
- `review-result` 核对请求、配置型号、材料与结果；失败不算验收通过。Python 生成请求不证明模型已调用成功。
- 待处理请求和输入分别保存为 `reviews/<级别>-<Harness>-request.json`、`reviews/<级别>-<Harness>-input.json`；各端不会覆盖彼此的待处理请求。配置变更后重新生成请求会取得新 request ID，旧结果不能改绑；已经派发的请求保留原模型，除非当前端显式重新发起。旧无 Harness 后缀请求仍可回填。最终 `formal.json` / `substantive.json` 与任务状态继续共用，不为每端建立独立验收状态。
- 会话绑定沿用原存储，键输入包含 Harness 身份；同名 session 不互相覆盖。安装器 `--apply` 将身份明确的当前端旧绑定一次迁到新文件名，运行时只读新格式。当前记录已存在时优先使用当前记录，不覆盖，也不回读旧记录；无法确认身份的旧记录保留原位，需要用户重新明确任务路径。
- `timeout_seconds` 是旧 CLI 配置兼容字段，当前原生桥接不执行该超时；等待与停止使用宿主工具能力，不能声称 Python 已终止 reviewer。

## 指定模型不可用时

读取当前会话原生派发工具实际支持的模型列表与档位，说明原型号及工具声明或原始调用错误；列表缺失时明确说明，不能虚构可选型号。普通超时或无效输出不自动认定为型号不可用。

Codex 使用 `request_user_input_async` 弹出问题对象：标题说明“原模型不可用，请选择本次审查的新模型”，选项使用实际可用型号并附简短取舍。其他端用当前宿主实际提供的提问工具或普通对话；不硬编码 Codex 工具名。默认推荐与当前审查深度相符的选项。工具不可用时普通提问，不把不存在的工具当作必须步骤。

等待期间审查保持待处理，主对话继续不依赖审查结果的实施、验证或问答；不反复询问，不把预选项、沉默或超时当成选择，也不推进依赖审查的验收/归档。
用户选定后，只更新上表当前 Harness 配置的对应级别 `model`，保留其他字段；采用旧配置时先迁移归属当前端的级别。不改另一端或旧共享配置。重新运行带 `--harness` 的审查入口生成请求，再显式派发所选型号。低成本实现审查必要时用 `--recheck`；实质审查沿用已取得的用户授权。已启动的 reviewer 不改绑型号；等待期间材料有变化时使用新的输入请求。

## 手工与自动入口

无 Hook 也能运行 `report-complete → formal-review → [可选复检] → finalize`。
`prepare-review` 可保存两级共用的真实材料快照；它本身不判定通过。
`substantive-review --approved` 是显式高级模型入口；`record-review` 是低成本实现审查后的人工/外部复检录入。用户已明确确认现场整体验收通过时用 `record-acceptance → finalize`，不依赖 reviewer 或低成本实现审查；详见审查协议。人工命令均不调用模型。

用户要求自动收尾时，一次性安装当前项目 Hook：

```text
python <skill>/scripts/install_hooks.py --harness codex --repo <项目根> --apply
python <skill>/scripts/install_hooks.py --harness claude-code --repo <项目根> --apply
```

只选当前 Harness。安装或信任失败不阻断用户原需求；不得绕过信任，也不在每次 Skill 调用时反复安装。
WorkBuddy 按 [工作区本地安装](../hooks/README.md#workbuddy-工作区本地安装) 使用宿主原生 `--scope local`。导出文件不等于安装；通过 WorkBuddy 自身 CLI 与配置目录管理插件，不把独立 CodeBuddy CLI 的用户安装视为 WorkBuddy 安装。迁移既有用户级安装需有对应授权。
Hook 只返回原生审查请求；其进程超时不限制随后由宿主执行的 reviewer。
Claude Code 的 command Hook 使用 exec form（`command` + `args`）直接启动 Python，不经 PowerShell/Git Bash 分词；否则 Windows 反斜杠路径、引号或换行可破坏 stdin JSON。Hook 标准流统一按 UTF-8 处理。

- 先按[工作区范围](../hooks/README.md#工作区范围与本地检测)检测实际 cwd、任务包和显式禁用；未识别或范围不符时跳过所有治理写入。`--repo` 只限定工作区，不能填补缺失 cwd。
- UserPromptSubmit：从当前 prompt 解析明确的任务路径或任务 ID，在已确认的文档根内唯一定位 active 任务包后绑定会话。历史、transcript、tool_input 与尚未创建的候选目录不参与绑定。
- Stop：已绑定、无后台任务、非递归且最后回复含独立行 `DOCGOV_COMPLETE` 才进入候选验收；该标记表示实现与证据就绪，首次审查由 Stop 串联发起。
- 绑定不要求每轮输出完成标记。局部文档修订或阶段完成保留 active；即使误输出标记并通过文档审查，缺少已审查实现 diff 也不能归档。用户明确要求归档时走手动 `finalize --user-request "<原话>"`，Hook 不推导或代传授权。
- 有事件 ID 时按事件去重；否则按回合/消息/同一相关材料快照去重，代码修复会触发新审查。
- TaskCompleted 仅遥测。普通 Stop 不推进。
- 低成本实现审查失败最多自动返工 3 次；相同失败不重复消费次数。其他异常告警并允许对话结束，但不归档。

Generic 事件适配器保留兼容；完整收尾编排只有 `hook_entry` 一处，不再宣传未实现的启动包装器。

各端从 `hooks/<harness>/adapter.json` 统一定位：声明安装位置、事件、启动与输出方式；扩展入口模板和 `.mjs` 在同目录。安装器与 `adapters/native.py` 共用这些定义，特殊输入解析和生命周期仍共享实现。新端薄适配与真实支持边界见 [多端 Hook](../hooks/README.md)。未公开结束条件时不填假默认值。`--protocol portable` 只覆盖必要语义，未实现完整 Agent Plugins 1.1 加载器。

## 验证边界

回归测试覆盖原生请求、CLI 回填与 Hook 传输，使用明确的测试结果夹具，不自动消耗模型额度。
模型验收能力与账号可用性必须在用户配置并授权真实调用后，使用缺陷已知的受控样例另行验证；测试替身成功不表示真实模型联调通过。
所有模型沿用同一套治理与验收要求；型号或部署未知时沿用完整共用指引，不按宿主、型号名称、参数规模或权重开放方式预判能力。出现表现差异时先核对输入是否截断、工具是否暴露及调用格式，再优先在现有步骤或参考中补充必要提示，不新增型号路由或能力探测服务；未实测的组合列为待验证。
