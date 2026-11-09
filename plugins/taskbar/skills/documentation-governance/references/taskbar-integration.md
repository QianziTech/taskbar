# TaskBar 分类与任务包联动

适用于用户要求登记/分类，或在已接入 TaskBar 的项目中创建、维护任务包。使用 TaskBar 0.2.0 已提供的 CLI；此联动由当前 Agent 在任务维护过程中执行，没有后台分类器或自动上传。

## 定位项目与分类依据

- 先读取项目约定、文档总入口与当前相关模块入口。模块是项目自定的分类：Warehousing 主要按客户定制项目组织，基础版处理客户共性问题；其他项目可以按功能、前后端或业务领域组织，不套用固定枚举。
- 使用本轮指定的 `--config`，否则默认 `~/.taskbar/config.json`。按实际任务路径匹配配置中的项目 root/docsRoot，优先最具体的已登记根；同一路径对应多个 ID 时使用用户指定的项目。项目根可以包含多个仓库，不用 Git 根替代已登记工作区。
- 只需查看相关项目的 id、root、docsRoot、moduleDefinitions、modules、tasks、taskIdMappings。配置内相对路径相对配置文件解析；文档目录不一定叫 docs。后续命令明确传 --project，使用自定义配置时持续传相同 --config。
- 以项目规则和已有模块用途决定任务归属。已有登记与文档语义冲突时指出具体差异，按本轮已确定的分类决定更新；未确定时保留现状，不凭目录名批量重分类。
- 普通任务维护只处理当前相关模块。用户要求“接入现有分类”时再按其选定范围登记；不扫描所有业务仓库寻找额外任务。

TaskBar 未安装时，继续完成文档任务并说明联动未执行；不自行安装、升级或改用其他项目源码命令。未登记项目时，只有当前请求要求接入才运行 init；从子目录接续已有任务时不可把当前子目录误注册成新项目。

## 手动配置与 Agent 调用同一入口

以下示例中的项目路径和 ID 需替换为实际目标，已有授权覆盖本次登记时直接执行：

```powershell
# 用户在所需工作区根执行；也可传入明确路径
taskbar init
taskbar init D:\Warehousing --project warehousing

# 分类目录名是 docsRoot 下的一层目录；名称默认等于目录名
taskbar modules set 基础版 --description "客户共性问题" --project warehousing --json
taskbar modules set 上海飞云 --name 上海飞云 --description "客户定制项目" --project warehousing --json
```

`init` 默认登记命令的当前目录，创建必要本机配置并发现现有任务；重复执行复用原 ID 和范围，不创建任务正文。`modules set` 创建或更新指定分类定义，不创建或移动目录；省略 name/description 时保留已有值。没有变化的分类无需重复登记。

手动编辑配置时，把下面片段合并到已有 projects 中对应的项目对象，保留其他字段：

```json
"moduleDefinitions": {
  "基础版": { "name": "基础版", "description": "客户共性问题" },
  "上海飞云": { "name": "上海飞云", "description": "客户定制项目" }
}
```

| 信息 | 作用 |
| --- | --- |
| 项目文档中的分类约定 | Agent 理解任务归属的依据，随项目维护 |
| moduleDefinitions 的键 | docsRoot 下实际模块目录名 |
| name / description | 分类展示名称和用途说明，保存在本机选定配置中 |
| modules / tasks | 既有扫描选择范围，登记分类不改变它们 |
| 任务所在目录 | `docsRoot/<模块>/active或archive/<任务>/README.md`，决定其模块归属 |

未登记分类的任务仍可见，classification 为 null，module 保留原目录。当前是按目录归属的单层分类，不是多标签或多维分类。仅有 README 中的分类文字不会自动写入本机登记；Agent 用上述命令把已经确定的分类接入 TaskBar。

## 建包与持续维护

在当前已授权的任务维护范围内，按实际动作完成配套工作，不为普通正文修订重复初始化项目：

- **已有分类中新建任务**：按渐进模板创建必要 README；TaskBar 联动的新任务写入稳定 task_id。模块登记缺失时按明确的项目分类补入；维护模块 README 和需要更新的 docs 总入口。
- **确需新模块**：沿用项目分类标准，创建当前任务所需的模块入口与任务目录，再用 modules set 登记。仅作分类登记时不生成空目录或任务占位。
- **接入旧包**：读取既有 ID、状态和正文；无 ID 时先沿用 TaskBar 的身份映射。不为登记分类调用 docgov adopt 或批量补写旧资料。
- **更改展示名称/说明**：对同一模块目录调用 modules set，保持任务路径和 ID 不变。
- **移动或重命名目录**：仅按当前已授权的整理动作执行。移动前记录原任务 ID，修正受影响的任务引用、模块与总入口；已有 task_id 保持不变。无显式 ID 且目录改名或跨模块移动时，在原项目 taskIdMappings 合并新路径到原 ID 的映射，键相对 docsRoot，例如 `新模块/active/新任务目录`。不能只改目录再重新派生 ID。跨项目迁移另行明确项目身份，不视为普通分类改名。
- **正常归档**：仍由原 docgov 流程决定；active → archive 沿用同一目录名和 ID，更新相关入口后刷新 TaskBar 索引。TaskBar 读取成功不提供归档依据，也不执行生命周期命令。

当前 CLI 没有模块删除或目录移动命令。确需移除已废弃登记时，在明确整理范围内编辑对应 moduleDefinitions 项；不删除仍在使用的分类，不连带删除任务。若任务因原 modules/tasks 选择而未被读取，说明具体范围原因，不为让列表出现而自动扩大同步范围。

## 核对结果与失败处理

完成登记/建包/移动后，用明确项目读取结果：

```powershell
taskbar list --project warehousing --json
```

核对本次任务的 projectId、taskId、module、classification、readme 和原正式状态；目录调整后确认仍为原 ID。只需要看单个任务时可加 --task。list 会刷新本机 SQLite 身份索引；只读请求直接检查配置与源文档，必要时使用 `sync --dry-run`，不把 list 当作零写入命令。

退出 0 表示本次命令成功；退出 1 检查 errors 中的单包问题，init 的项目登记可能已经保存，不反复 init 覆盖处理；退出 2 处理具体参数、配置或运行环境错误。无法完成联动时保留已完成文档并准确说明缺口，不虚报任务已分类或已同步。sync --dry-run 的材料缺口、尚未配置的目的地与分类登记是不同问题，不为分类操作扩大材料范围或触发上传。
