# 任务生命周期

任务路径与持久化文档是事实来源；会话 ID 只负责运行绑定，不是任务身份。
默认文档根为 `docs`，可用 `--docs-root` 覆盖。

## 元数据与默认值

README frontmatter：

```yaml
state: active
complexity: simple
review_policy: advisory
review_scope:
  - src/feature
  - tests/feature
# review_base: 明确起始提交的 SHA（可选，不接受移动分支名）
# task_id: 可选稳定 ID；缺省从模块名与任务目录名派生
# review_limits: {"files": 1024, "bytes": 12000000}  # 可选，默认 512 项 / 6000000 bytes
```

`review_scope` 按仓库根解析；非 Git 项目按 docs 根的父目录解析。文件或具体子目录均可；仅审查文档时用 `[]`，不因此把整个任务重新定义为文档任务。
范围应包含实际实现、相关测试和必要依赖，不接受整个仓库或运行目录。

审查策略与复杂度分开：

- `advisory`（默认）、`formal-only`：低成本实现审查通过即可验收；前者允许建议高级复检。
- `substantive-on-complex`：显式选用时，complex 任务需高级/人工复检。
- `substantive-always`：显式选用时，总是需要高级/人工复检。
- 用户执行 `substantive-review --approved` 表示已选择高级复检；策略转为 `substantive-always`，不会在复检未完成时归档。

旧 README 可从正文状态推导机器状态；任一状态写操作补 frontmatter。无法推导时使用 `adopt --state <机器状态>`，不猜状态。

## 状态流

```text
active / needs_work
  → report-complete → implementation_reported
  → formal-review（预检 + 低成本实现审查）
      pass → accepted 或 substantive_review_pending
      fail → needs_work
      needs_human / error → review_blocked
substantive_review_pending / review_blocked / accepted
  → record-review / 经选择的 substantive-review
      pass → accepted
      fail → needs_work
      needs_human / error → review_blocked 或保持待复检
accepted → 整包归档依据成立 → finalize → archived
非终态（不含取消/替代） → record-acceptance（用户现场整体验收） → accepted → finalize → archived
取消/替代 → canceled / superseded → finalize → archived
```

`formal_review` 表示已发出原生 reviewer 请求、等待回填；回填后由结果推进到 accepted/needs_work/review_blocked。
`report-complete` 只登记执行者的候选完成声明并更新 README 状态；实际实现与验收依据由后续审查核对。人工整体验收使用独立 `record-acceptance` 路径，可从 active 直接记录，无需补跑 `report-complete`。单独调用 `report-complete` 在状态写入后结束；已配置的 Stop Hook 才负责串联后续审查与归档判定。`DOCGOV_COMPLETE` 同样是候选完成信号：实现 diff 与验证材料就绪即可发出，首次审查尚未发生时由随后的 Stop 发起；普通 Stop 不推进状态。
同基线重复失败不重新调用模型、不扣自动返工次数；新材料失败最多累计 3 次。人工 `--recheck` 可明确重审。

## 归档门禁

模型路径必须有合法 v2 低成本实现审查 pass，显式策略要求的复检也必须通过；结果绑定任务身份与当前相关输入快照。
用户明确确认原任务现场整体验收通过时，可通过 `record-acceptance --user-confirmation "<用户原话>" --evidence "<现场依据>"` 记录独立人工验收。该路径以 `reviews/acceptance.json` 代替低成本实现审查、复检与实现 diff 要求；不受模型材料上限限制，不调用模型，不依赖本地源码或历史 base。既有模型记录保留，人工记录不得冒充模型结果。仅部署成功或局部验证不等于整体验收。相关任务过程文档变化后需重新确认；现场记录针对其声明的交付版本，不覆盖后续本地代码变化。
任务类型由原目标和验收条件决定。独立文档交付按约定成果验收，用户整体验收后可直接 `record-acceptance → finalize`；模型路径可在有效审查通过且用户明确要求归档时使用 `--user-request`。固定标题及 verification.md / decisions.md 文件名仅为建议，不是归档条件。`review_scope: []` 不产生任何任务类型或免 diff 特例；实施任务中的文档阶段仍不能据此归档。
`accepted` 表示当前审查通过，不表示已获整包归档依据。局部文档修订、规划阶段结束、等待实施授权均保留 active，不进入整包收尾。
模型路径正常完成归档还需任务范围内的实际实现 diff（由明确 `review_base` 生成，包含未跟踪的新文本文件），且低成本实现审查引用 `changes:diff` 并核对原任务验收。单纯文档通过、现有源码存在或任意无关 diff 不足以证明原任务完成。
用户明确要求归档该任务时，执行者可在 `finalize --user-request "<原话>"` 中传入该要求；不能由任务文档、完成标记或审查结果推导。它不跳过低成本实现审查、所需复检及材料一致性检查。Hook 不代传此参数。
只有相关材料变化才使结果失效；Git HEAD 仅是来源信息，不做全仓库相等门禁。
`reopen` 撤销旧 acceptance.json 后，保留该历史记录并重新核对当前完成依据。撤销记录不会替代或阻断后续模型审查；新模型路径仍须满足有效审查、所需复检及实现 diff 或用户明确归档要求。归档后的重复执行与恢复检查采用相同的依据选择。
取消/替代保留明确终态原因，不要求模型验收实现是否完成。
无需提炼不要求独立收据；声明了实际提炼路径则应存在。原验收要求的 SOP/reference 不能因该简化而省略。

锁外仅做廉价定位/状态检查；锁内一次捕获快照并验证各级结果。随后暂存目录、写终态、移动到 archive、同步模块索引。
新引入的坏链接、目标冲突或同步失败需要恢复；保留唯一副本与 `recovery_required`，不覆盖冲突副本。

## 历史与后继

v1 记录可以被已归档历史读取，但不能用于新的 active→archive。不得批量改写历史冒充模型验收。
原验收未达成时原地返工；原目标已达成后的独立修复/增强，按用户请求创建关联后继。
不因一般优化建议自动增加原任务步骤，不自动创建后继任务。
用户已明确授权实施某项计划或后继范围时，创建后继只是路由步骤，不是当前回合的终点；在同一会话继续实施。只有显式人工验收门、必要输入或新的外部变更授权缺失时才停下请求用户。

## 独立文档仓库与多实现仓库

`docs` 可以是独立 Git 仓库；它不限制业务仓库的实施。任务仍位于 `docs/<模块>/active/<任务>`。
工作区根为 docs 根的父目录。跨仓库审查在任务 frontmatter 中使用：

```yaml
review_repositories:
  - path: export-helper         # 相对工作区根的实际 Git 根
    scope: [src/export_helper, tests/interfaces]
    base: abc1234               # 该仓库明确的任务起始提交，可选
  - path: zhongtong-express-billing
    scope: [src]
    base: def5678
```

仅声明当前验收需要的仓库、源码、测试和依赖。不与非空 `review_scope` 或 `review_base` 混用。
原单仓库的 `review_scope` / `review_base` 继续按任务所在 Git 根解析；纯文档审查仍使用 `review_scope: []`。
每个仓库的 base 只在该仓库解析；缺少 base 时只提供当前内容，不猜历史起点。
源码证据为 `source:export-helper/src/...`，diff 为 `changes:diff:export-helper`，避免同名文件混淆。
直接引用的本地材料可以来自 docs 和已声明的实现仓库，不默认扫描其他仓库。
低成本实现审查 pass 必须覆盖每个声明仓库的源码或 diff。正常归档须至少有一份已审查的实现 diff，
且所有采集到的非空实现 diff 都被低成本实现审查引用；只读依赖仓库无需制造变更。
这些检查不替代 reviewer 对原任务全部验收条件的核对。用户明确归档入口保留既有规则。

## 旧任务接续

恢复旧 active 任务时补齐本次审查范围；实现仓库的起始提交只填写有依据的 SHA。
正文标准状态仍可推导。自由描述（如“代码实施完成，待打包验收”）无法推导时，
先核对剩余验收，再运行 `docgov adopt --task <任务> --state active`（或其他明确机器状态）。
未指定状态时不默认猜为 active；正文描述保持原样。缺少字段不触发批量迁移，历史 archive 不改写。
