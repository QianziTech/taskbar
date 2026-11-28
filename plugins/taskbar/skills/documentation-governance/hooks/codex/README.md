# Codex Hook 适配

本端入口定义在 [adapter.json](adapter.json)：配置位置、事件映射、命令启动方式和输出格式均由安装器/协议适配直接读取。

```text
adapter.json
  → scripts/install_hooks.py 生成 .codex/hooks.json
  → Codex 执行 Python scripts/hook_entry.py --harness codex
  → scripts/adapters/native.py 转换协议，scripts/core/ 处理任务
```

安装当前项目：`python <skill>/scripts/install_hooks.py --harness codex --repo <项目根> --apply`。默认 dry-run；省略 `--apply` 可先预览。

保留 Windows `commandWindows`、旧版配置迁移和卸载兼容。不需要 `.mjs` 中间进程。只有用户要求时启用，并按宿主要求信任；共同完成条件、验证边界和 reviewer 配置见 [Hook 总入口](../README.md)、[适配说明](../../references/harness-adapters.md)。
