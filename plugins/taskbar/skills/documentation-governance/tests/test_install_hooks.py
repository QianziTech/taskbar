"""install_hooks 集成测试（标准 Codex/Claude 项目配置）。"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from conftest import write_task

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))


def _demo_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "demo-repo"
    (repo / "docs" / "inventory" / "active").mkdir(parents=True)
    (repo / "docs" / "inventory" / "README.md").write_text("# inv\n", encoding="utf-8")
    return repo


def run_install(repo: Path, *args: str) -> tuple[int, str]:
    import os

    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "install_hooks.py"), "--repo", str(repo), *args],
        capture_output=True, text=True, encoding="utf-8", errors="replace", env=env,
    )
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def test_claude_code_install_uninstall_idempotent(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    code, out = run_install(repo, "--harness", "claude-code", "--apply")
    assert code == 0 and "已写入" in out
    path = repo / ".claude" / "settings.local.json"
    assert path.is_file()
    data = json.loads(path.read_text(encoding="utf-8"))
    assert set(data["hooks"]) >= {"UserPromptSubmit", "Stop"}
    for event in ("UserPromptSubmit", "Stop"):
        handlers = data["hooks"][event][0]["hooks"]
        assert len(handlers) == 1
        handler = handlers[0]
        assert handler["type"] == "command"
        command = "bind" if event == "UserPromptSubmit" else "stop"
        assert handler["args"][handler["args"].index("--command") + 1] == command
        assert handler["args"][handler["args"].index("--owner") + 1] == "documentation-governance"
        assert handler["timeout"] == 120
        assert "shell" not in handler

    # 幂等安装
    code, out = run_install(repo, "--harness", "claude-code", "--apply")
    assert code == 0 and "无变化" in out

    # 卸载并断言仅移除本工具注入的条目
    code, out = run_install(repo, "--harness", "claude-code", "--action", "uninstall", "--apply")
    assert code == 0 and "已移除" in out
    remaining = path.read_text(encoding="utf-8")
    assert "documentation-governance" not in remaining

    # Historical shorthand applies the uninstall immediately.
    code, _ = run_install(repo, "--harness", "claude-code", "--apply")
    assert code == 0
    code, out = run_install(repo, "--harness", "claude-code", "--uninstall")
    assert code == 0 and "已移除" in out
    assert "documentation-governance" not in path.read_text(encoding="utf-8")

    # 再次卸载幂等
    code, out = run_install(repo, "--harness", "claude-code", "--action", "uninstall", "--apply")
    assert code == 0 and "无需卸载" in out


def test_codex_install_uninstall(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    code, out = run_install(repo, "--harness", "codex", "--apply")
    assert code == 0 and "已写入" in out
    path = repo / ".codex" / "hooks.json"
    assert path.is_file()
    data = json.loads(path.read_text(encoding="utf-8"))
    for event in ("UserPromptSubmit", "Stop"):
        assert len(data["hooks"][event]) == 1
        assert "documentation-governance" in data["hooks"][event][0]["hooks"][0]["command"]

    code, out = run_install(repo, "--harness", "codex", "--action", "uninstall", "--apply")
    assert code == 0 and "已移除" in out
    remaining = path.read_text(encoding="utf-8")
    assert "documentation-governance" not in remaining

    # 用户自建条目不被误删
    path.write_text(json.dumps({
        "hooks": {
            "UserPromptSubmit": [{"matcher": "user-owned", "hooks": [{"type": "command", "command": "echo hi"}]}],
            "Stop": [],
        },
    }, ensure_ascii=False), encoding="utf-8")
    code, out = run_install(repo, "--harness", "codex", "--action", "uninstall", "--apply")
    assert code == 0 and "无需卸载" in out
    kept = json.loads(path.read_text(encoding="utf-8"))
    assert kept["hooks"]["UserPromptSubmit"][0]["matcher"] == "user-owned"


def test_new_codex_config_is_added_to_git_info_exclude(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    subprocess.run(["git", "init", str(repo)], check=True, capture_output=True)
    code, out = run_install(repo, "--harness", "codex", "--apply")
    assert code == 0 and "info/exclude" in out
    exclude = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--git-path", "info/exclude"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    exclude_path = Path(exclude)
    if not exclude_path.is_absolute():
        exclude_path = repo / exclude_path
    assert ".codex/hooks.json" in exclude_path.read_text(encoding="utf-8").splitlines()


def test_install_preserves_user_config(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    hooks_file = repo / ".claude" / "settings.local.json"
    hooks_file.parent.mkdir(parents=True)
    hooks_file.write_text(json.dumps({
        "hooks": {
            "UserPromptSubmit": [{"matcher": "user-entry", "hooks": [{"type": "command", "command": "echo user"}]}],
        },
    }, ensure_ascii=False), encoding="utf-8")
    code, out = run_install(repo, "--harness", "claude-code", "--apply")
    assert code == 0
    data = json.loads(hooks_file.read_text(encoding="utf-8"))
    assert any(h.get("matcher") == "user-entry" for h in data["hooks"]["UserPromptSubmit"])
    assert any(
        "documentation-governance" in h["hooks"][0].get("args", [])
        for h in data["hooks"]["UserPromptSubmit"]
    )


def test_install_only_current_harness(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    code, _out = run_install(repo, "--harness", "codex", "--apply")
    assert code == 0
    assert (repo / ".codex" / "hooks.json").is_file()
    assert not (repo / ".claude" / "settings.local.json").exists()


def test_installed_command_reads_event_from_stdin(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    write_task(repo / "docs", "inventory", "ST-stdin")
    code, _out = run_install(repo, "--harness", "codex", "--apply")
    assert code == 0
    data = json.loads((repo / ".codex" / "hooks.json").read_text(encoding="utf-8"))
    command = data["hooks"]["UserPromptSubmit"][0]["hooks"][0]["command"]
    event = json.dumps({
        "event": "UserPromptSubmit",
        "session_id": "stdin-smoke",
        "cwd": str(repo),
        "prompt": "请处理 docs/inventory/active/ST-stdin",
    }, ensure_ascii=False)
    proc = subprocess.run(
        command,
        input=event,
        cwd=repo,
        shell=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.returncode == 0
    output = json.loads(proc.stdout)
    assert output["hookSpecificOutput"]["hookEventName"] == "UserPromptSubmit"
    assert output["hookSpecificOutput"]["additionalContext"]


def test_install_preserves_sibling_handlers_and_migrates_legacy_codex(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    path = repo / ".codex" / "hooks.json"
    path.parent.mkdir(parents=True)
    old = {
        "UserPromptSubmit": [{"hooks": [
            {"type": "command", "command": "echo user"},
            {"type": "command", "command": "python hook_entry.py --command UserPromptSubmit --owner documentation-governance"},
        ]}],
        "Stop": [{"hooks": [
            {"type": "command", "command": "echo stop-user"},
            {"type": "command", "command": "python hook_entry.py --command Stop --owner documentation-governance"},
        ]}],
    }
    path.write_text(json.dumps(old), encoding="utf-8")
    code, out = run_install(repo, "--harness", "codex", "--apply")
    assert code == 0
    data = json.loads(path.read_text(encoding="utf-8"))
    assert "UserPromptSubmit" not in data and "Stop" not in data
    for event in ("UserPromptSubmit", "Stop"):
        groups = data["hooks"][event]
        handlers = [h for group in groups for h in group.get("hooks", [])]
        assert any(h.get("command") == ("echo user" if event == "UserPromptSubmit" else "echo stop-user") for h in handlers)
        assert sum("--owner documentation-governance" in h.get("command", "") for h in handlers) == 1
    # Uninstall removes only the owned handler and leaves the sibling command.
    code, _ = run_install(repo, "--harness", "codex", "--action", "uninstall", "--apply")
    assert code == 0
    data = json.loads(path.read_text(encoding="utf-8"))
    assert any(h.get("command") == "echo user" for h in data["hooks"]["UserPromptSubmit"][0]["hooks"])


def test_codex_migrates_legacy_list_command(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    path = repo / ".codex" / "hooks.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({
        "UserPromptSubmit": [{"hooks": [{
            "type": "command",
            "command": ["python", "hook_entry.py", "--command", "UserPromptSubmit", "--owner", "documentation-governance"],
        }]}],
    }), encoding="utf-8")
    code, _out = run_install(repo, "--harness", "codex", "--apply")
    assert code == 0
    data = json.loads(path.read_text(encoding="utf-8"))
    handlers = data["hooks"]["UserPromptSubmit"][0]["hooks"]
    assert sum("--command bind" in h.get("command", "") for h in handlers) == 1


def test_codex_windows_command_field_is_emitted(tmp_path: Path, monkeypatch) -> None:
    # The installer uses commandWindows on Windows while retaining command for
    # hosts that do not need a platform-specific override.
    import install_hooks

    repo = _demo_repo(tmp_path)
    monkeypatch.setattr(install_hooks.os, "name", "nt")
    data = install_hooks._hook_group("Stop", "codex", repo)
    handler = data["hooks"][0]
    assert handler["commandWindows"] == handler["command"]


def test_claude_hook_uses_exec_form(tmp_path: Path, monkeypatch) -> None:
    import install_hooks

    repo = _demo_repo(tmp_path)
    monkeypatch.setattr(install_hooks.os, "name", "nt")
    data = install_hooks._hook_group("Stop", "claude-code", repo)
    handler = data["hooks"][0]
    assert handler["command"] == sys.executable
    assert handler["args"][0].endswith("hook_entry.py")
    assert handler["args"][handler["args"].index("--command") + 1] == "stop"
    assert "shell" not in handler


def test_claude_exec_form_preserves_windows_paths_and_json(tmp_path: Path) -> None:
    repo = _demo_repo(tmp_path)
    task = write_task(repo / "docs", "inventory", "ST-backslash")
    code, _out = run_install(repo, "--harness", "claude-code", "--apply")
    assert code == 0
    data = json.loads((repo / ".claude" / "settings.local.json").read_text(encoding="utf-8"))
    handler = data["hooks"]["UserPromptSubmit"][0]["hooks"][0]
    event = json.dumps({
        "hook_event_name": "UserPromptSubmit",
        "session_id": "stdin-backslash",
        "cwd": str(repo),
        "prompt": '执行任务 docs\\inventory\\active\\ST-backslash，并保留“引号”与\n换行',
    }, ensure_ascii=False)
    proc = subprocess.run(
        [handler["command"], *handler["args"]],
        input=event,
        cwd=repo,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="strict",
    )
    assert proc.returncode == 0
    output = json.loads(proc.stdout)
    assert output["hookSpecificOutput"]["hookEventName"] == "UserPromptSubmit"
    assert "inventory/active/ST-backslash" in output["hookSpecificOutput"]["additionalContext"]


def test_install_migrates_only_current_host_old_bindings(tmp_path):
    from core import governance
    repo = _demo_repo(tmp_path)
    task = write_task(repo / "docs", "inventory", "migrate")
    store = governance.binding_store(repo / "docs")
    store.mkdir(parents=True)
    old = store / f"{governance._binding_key('old-session')}.json"
    old.write_text(json.dumps({"session_id": "old-session", "harness": "codex", "task_path": "inventory/active/migrate"}), encoding="utf-8")
    unknown = store / "unknown.json"
    unknown.write_text('{"task_path":"inventory/active/migrate"}', encoding="utf-8")
    code, _ = run_install(repo, "--harness", "claude-code", "--apply")
    assert code == 0 and old.exists()
    code, _ = run_install(repo, "--harness", "codex")
    assert code == 0 and old.exists()
    code, output = run_install(repo, "--harness", "codex", "--apply")
    assert code == 0 and "迁移" in output
    assert not old.exists() and unknown.exists()
    assert governance.read_binding(repo / "docs", "old-session", "codex")
    assert (task / "README.md").is_file()
