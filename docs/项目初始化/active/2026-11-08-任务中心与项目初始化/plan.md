# 实施计划

1. 建立 docs/README.md、模块入口与五个任务包；从 v0.4 抽取首期承诺，较早版本的后续设计保留引用。
2. 在 packages/taskbar-cli 建独立 npm 工程，固定开发依赖与锁文件；采用本机可运行的 Node.js 24，声明最低支持版本。
3. 配置编译后的 dist/cli.js 为 taskbar 入口，提供必需检查脚本，使用 Node 内置测试运行器验证实际 CLI 行为。
4. 根 .gitignore 排除运行产物与本地资料，保留 docs、源码和 package-lock；更新根入口当前状态。
5. 执行工程检查，npm pack 后安装到测试临时 prefix，从临时工作目录调用命令；确认打包文件范围。

工程命令和分发验证由本包负责；任务发现、配置、字段与材料行为由 TB-INGEST-001 负责。原设计稿和已引入 skill 不全量格式化，不创建 Hook、reviewer 配置或后续空组件。
