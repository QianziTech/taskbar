# 会话取证与检索对照

## 从请求到材料返回

2026-10-15 至 2026-11-18 本次调查开始前，从本机 Codex `thread_history_1.sqlite` 的命令及返回内容、Claude Code `projects` 的主会话 JSONL 确认 119 个 Codex 主会话的 141 个轮次和 17 个 Claude Code 主会话的 17 个轮次实际加载了 `documentation-governance`。Codex 其中 27 轮来自 TaskBar，Claude 样本均来自 Warehousing。子代理和仅列出可用 skill 的记录不计。下表取用户直接提供 active/archive 下 README 路径、且有相应成功回包的子样本。

| 指标（中位数） | Codex | Claude Code |
| --- | --- | --- |
| 请求至首次返回目标 README | 7.0 秒（15 例） | 8.0 秒（5 例） |
| 上述读取命令本身 | 0.35 秒 | 0.32 秒 |
| 请求至首次可识别的业务源码片段 | 35 秒（9 例） | 43 秒（5 例） |

耗时按请求和工具返回时间戳相减，包含选择工具与核对工作树的时间。模型读懂计划的时刻无法从日志测出。可在本机按下列会话 ID 前缀复核，无需复制聊天原文。

| 会话 | 观察 | 对读取策略的影响 |
| --- | --- | --- |
| Claude `231b55ad`，alternate 导出 | 8.0 秒返回 README，11.8 秒返回计划，确认前后端 worktree 后在 43.5 秒搜到导出方法 | 保留必要的分支核对 |
| Claude `8f6d5763`，上海输送线 | 用精确 ID 从 Warehousing 根递归 `grep`，120 秒超时，146.6 秒才拿到 README。同 ID 在 `docs` 下限定 `README.md`，重放 5 次均唯一命中，中位数 46 毫秒 | 用 ID 或已知路径直达。耗时收益限于这个慢例 |
| Codex `01a1c04f`，本地看板 | 第 31.3 秒已返回 README 和完整计划，第 41.0 秒又整读计划。中间没有修改 | 同轮补读有疑问的章节 |
| Codex `01a1c540`，飞书调研 | 同轮两次执行同一条命令读取三份飞书 skill，第二次返回相同的 34,220 字符 | 可省这一份重复输入。字符数不能直接换算账单 token |
| Claude `3d6eace6`、`848abf23` | 前者把包内 Markdown 一次拼成 35.7 KB，触发临时文件回读。后者为 LED 接入定向查 `koffi/index.d.ts` 的 FFI 签名 | 先读 README 和实施计划。依赖库按问题点名，长行按字符限制返回 |

## 两个登记工作区实际使用的版本

2026-11-18 本机登记为 `warehousing`、`taskbar`。核对项目级入口、Git 路径历史和文件内容，比较提交时忽略换行差异及运行缓存。

| 位置 | `documentation-governance` 实际来源 | 影响 |
| --- | --- | --- |
| Warehousing 的 `.agents/skills`、`.claude/skills` | 两份普通目录的 43 个正式文件一致，对应 `skills-backup@fc2418f`（11-17）。Claude 目录另有 `_tmp_input.json` | 已有 docs/README 限域检索指引，默认 512 项 / 6 MB、可配 `review_limits`，支持 `record-acceptance` |
| TaskBar 登记目录的 Codex / Claude Code | 两个 Junction 都指向当前工作树 `plugins/taskbar/skills/documentation-governance`。`feat/tb-board-001` 上该目录最后变更为 `2e18e95`（11-09），42 个正式文件 | 缺上述检索与现场验收入口。默认 128 项 / 600 KB |
| TaskBar 本地 `master` | `cfebeaf`（11-17）的 43 个正式文件与 Warehousing 安装内容对应 | 有现成改动可复用。当前工作树的两个客户端不会因 master 已更新而自动取到这份 |

TaskBar 插件清单标注的 `0.1.0` 是外层插件版本。本次对照使用实际路径和提交。`skills-backup` 工作树中另有未提交的 `scripts/core/provider.py`，发布来源要明确到已选提交。

## 词法与向量检索的小样

前序调查使用当时的 TaskBar 11 个、Warehousing 92 个任务包和 12 道根据历史问题改写的中文问句。先定每题目标包，再排候选。BM25 用中文二元词，向量用本地量化 `bge-small-zh-v1.5`，混合用等权倒数排名融合。表中为目标任务出现在前三个包的题数。

| 检索材料 | BM25 | 向量 | 混合 |
| --- | ---: | ---: | ---: |
| 模块、标题和正文开头，共 220 字符 | 8/12 | 2/12 | 7/12 |
| 模块、标题和目标或需求段，共 220 字符 | **11/12** | 3/12 | 8/12 |
| README 与计划切为 4,626 段，按任务聚合 | 9/12 | 3/12 | 6/12 |

“扫完又扫，屏幕一直转圈”在正文开头方案用 BM25 排第 36，混合排第 3；改取目标段后，BM25 排第 1。全量分段的本机向量编码约 133 秒、向量约 9.5 MB、热查询中位数约 7 毫秒。这组题测的是找对包。题目由调查者改写，证据尚不能外推至未知项目、计划理解、修复正确率或整轮节省比例。

源码方面，本地精确查 `queryTasks` 定义在 `packages/taskbar-cli/src` 唯一命中，5 次中位数约 49 毫秒。该方法约 898 字符，整文件约 10,061 字符。对已知符号，定义、调用点及对应测试就是第一批输入。
