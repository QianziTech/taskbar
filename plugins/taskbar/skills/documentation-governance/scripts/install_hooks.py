#!/usr/bin/env python3
"""Install the documentation-governance command hooks for one workspace.

The installer deliberately writes only project-local configuration.  Hook
commands receive the platform event as JSON on stdin; no environment variable
is used as a second (and usually stale) event transport.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

OWNER = "documentation-governance"
EVENTS = ("UserPromptSubmit", "Stop")


class InstallError(Exception):
    """Configuration could not be read or safely updated."""


def _resolve_repo(repo: str | None) -> Path:
    root = Path(repo).resolve() if repo else Path.cwd().resolve()
    if not root.is_dir():
        raise InstallError(f"仓库不存在: {root}")
    return root


def _script_path() -> Path:
    return Path(__file__).resolve().with_name("hook_entry.py")


def _shell_arg(value: str) -> str:
    """Quote one argument for the shell used by command hooks."""
    if os.name == "nt":
        # list2cmdline follows the quoting rules understood by cmd.exe and
        # also works for the default Windows command runner used by hooks.
        return subprocess.list2cmdline([value])
    return shlex.quote(value)


def _command(event: str, harness: str, repo: Path) -> str:
    args = _command_argv(event, harness, repo)
    if os.name == "nt":
        return subprocess.list2cmdline(args)
    return " ".join(_shell_arg(arg) for arg in args)


def _command_argv(event: str, harness: str, repo: Path) -> list[str]:
    """Return the hook process argv without involving a shell."""
    # The platform event name is not the hook_entry command name.  Keep the
    # mapping in the installer so generated handlers always use the small,
    # stable command surface accepted by hook_entry.py.
    command = {
        "UserPromptSubmit": "bind",
        "Stop": "stop",
    }.get(event, event)
    return [
        sys.executable,
        str(_script_path()),
        "--command",
        command,
        "--harness",
        harness,
        "--repo",
        str(repo),
        "--owner",
        OWNER,
    ]


def _owned(command: object, event: str | None = None) -> bool:
    if isinstance(command, (list, tuple)):
        command = " ".join(str(token) for token in command)
    if not isinstance(command, str):
        return False
    owner_pattern = rf"(?:^|\s)--owner(?:=|\s+)[\"']?{re.escape(OWNER)}(?=[\"']?(?:\s|$))"
    if re.search(owner_pattern, command, re.IGNORECASE) is None:
        return False
    if event is None:
        return True
    aliases = [event]
    if event.lower() == "userpromptsubmit":
        aliases.append("bind")
    elif event.lower() == "stop":
        aliases.append("stop")
    event_pattern = rf"(?:^|\s)--command(?:=|\s+)[\"']?(?:{'|'.join(re.escape(alias) for alias in aliases)})(?=[\"']?(?:\s|$))"
    return re.search(event_pattern, command, re.IGNORECASE) is not None


def _legacy_command_matches(command: object, alias: str) -> bool:
    """Recognize the old JSON-array command form used before stdin hooks."""
    if isinstance(command, (list, tuple)):
        parsed = list(command)
        command_text = " ".join(str(token) for token in parsed)
    elif isinstance(command, str):
        command_text = command
        parsed = None
    else:
        return False
    if "hook_entry.py" not in command_text.lower():
        return False
    try:
        if parsed is None:
            parsed = json.loads(command_text)
        if isinstance(parsed, list):
            for token in parsed:
                token_text = str(token).lower()
                if token_text.startswith("--command=") and token_text.split("=", 1)[1] == alias.lower():
                    return True
            return any(
                str(parsed[index + 1]).lower() == alias.lower()
                for index, token in enumerate(parsed[:-1])
                if str(token).lower() in ("--command", "--command=")
            )
    except (json.JSONDecodeError, TypeError, ValueError):
        pass
    return (
        f'"--command", "{alias}"' in command_text
        or f"'--command', '{alias}'" in command_text
        or re.search(rf"--command(?:=|\s+)[\"']?{re.escape(alias)}(?=[\"']?(?:\s|$))", command_text, re.IGNORECASE)
        is not None
    )


def _is_owned_handler(handler: object, event: str, group: dict | None = None) -> bool:
    if not isinstance(handler, dict):
        return False
    command = handler.get("command")
    args = handler.get("args")
    owned_command = [command, *args] if isinstance(command, str) and isinstance(args, list) else command
    if _owned(owned_command, event):
        return True
    marker = group.get("_docgov") if isinstance(group, dict) else None
    kind = marker.get("kind") if isinstance(marker, dict) else None
    alias = "bind" if event.lower() == "userpromptsubmit" else "stop"
    event_alias = "UserPromptSubmit" if alias == "bind" else "Stop"
    return kind in {alias, event_alias} and any(
        _legacy_command_matches(owned_command, candidate) for candidate in (alias, event_alias)
    )


def _read_json(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        raise InstallError(f"无法读取配置 {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise InstallError(f"配置根节点必须是对象: {path}")
    return data


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".docgov-hooks-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.replace(tmp_name, path)
    finally:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass


def _hook_group(event: str, harness: str, repo: Path) -> dict:
    if harness == "claude-code":
        # Exec form preserves stdin JSON and bypasses PowerShell / Git Bash
        # tokenization. This matters for backslashes, quotes and newlines in
        # Windows prompts and assistant messages.
        argv = _command_argv(event, harness, repo)
        handler = {
            "type": "command",
            "command": argv[0],
            "args": argv[1:],
            "timeout": 120,
        }
        return {"hooks": [handler]}

    command = _command(event, harness, repo)
    handler = {
        "type": "command",
        "command": command,
        "timeout": 120,
    }
    if harness == "codex" and os.name == "nt":
        handler["commandWindows"] = command
    return {"hooks": [handler]}


def _event_list(data: dict, event: str) -> list[dict]:
    hooks = data.setdefault("hooks", {})
    if not isinstance(hooks, dict):
        raise InstallError("配置 hooks 必须是对象")
    current = hooks.setdefault(event, [])
    if not isinstance(current, list):
        raise InstallError(f"配置 hooks.{event} 必须是数组")
    return current


def _migrate_legacy_codex(data: dict) -> bool:
    """Move the pre-root-hooks event arrays into the official Codex shape.

    Older revisions of this skill wrote ``UserPromptSubmit`` and ``Stop`` at
    the configuration root.  Codex ignores those keys now that events belong
    below the root ``hooks`` object.  Preserve user-owned entries while
    dropping only our old command groups, then let ``_merge_event`` repair or
    add the current handlers.
    """
    changed = False
    hooks = data.get("hooks")
    if hooks is None:
        hooks = {}
        data["hooks"] = hooks
        changed = True
    elif not isinstance(hooks, dict):
        raise InstallError("配置 hooks 必须是对象")

    for event in EVENTS:
        legacy = data.get(event)
        if not isinstance(legacy, list):
            continue
        existing = hooks.setdefault(event, [])
        if not isinstance(existing, list):
            raise InstallError(f"配置 hooks.{event} 必须是数组")
        for entry in legacy:
            if not isinstance(entry, dict):
                existing.append(entry)
                continue
            handlers = entry.get("hooks")
            if isinstance(handlers, list):
                kept_handlers = [
                    handler for handler in handlers
                    if not _is_owned_handler(handler, event, entry)
                ]
                if not kept_handlers:
                    # A legacy group containing only our handler is removed.
                    changed = True
                    continue
                if len(kept_handlers) != len(handlers):
                    entry = dict(entry)
                    entry["hooks"] = kept_handlers
                    changed = True
            existing.append(entry)
        del data[event]
        changed = True
    return changed


def _merge_event(data: dict, event: str, harness: str, repo: Path) -> bool:
    entries = _event_list(data, event)
    desired = _hook_group(event, harness, repo)
    owned_found = False
    new_entries: list[dict] = []
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("hooks"), list):
            new_entries.append(entry)
            continue
        handlers = entry["hooks"]
        kept = [
            handler for handler in handlers
            if not _is_owned_handler(handler, event, entry)
        ]
        if len(kept) == len(handlers):
            new_entries.append(entry)
            continue
        # Never inherit a user's matcher/group metadata for our handler.  A
        # stale installation might have been nested in a narrowed matcher;
        # preserve all siblings but publish one fresh, unscoped group below.
        owned_found = True
        if kept:
            replacement = dict(entry)
            replacement["hooks"] = kept
            new_entries.append(replacement)

    if not owned_found:
        entries.append(desired)
        return True
    new_entries.append(desired)
    changed = entries != new_entries
    if changed:
        entries[:] = new_entries
    return changed


def _remove_owned(data: dict, event: str) -> int:
    hooks = data.get("hooks")
    if not isinstance(hooks, dict):
        return 0
    entries = hooks.get(event)
    if not isinstance(entries, list):
        return 0
    kept: list[dict] = []
    removed = 0
    for entry in entries:
        if not isinstance(entry, dict):
            kept.append(entry)
            continue
        handlers = entry.get("hooks")
        if not isinstance(handlers, list):
            kept.append(entry)
            continue
        user_handlers = [
            handler for handler in handlers
            if not _is_owned_handler(handler, event, entry)
        ]
        if len(user_handlers) == len(handlers):
            kept.append(entry)
            continue
        removed += len(handlers) - len(user_handlers)
        if user_handlers:
            replacement = dict(entry)
            replacement["hooks"] = user_handlers
            kept.append(replacement)
    hooks[event] = kept
    return removed


def _codex_exclude(repo: Path, *, created: bool) -> bool:
    """Ignore a newly-created local Codex config without touching tracked files."""
    if not created:
        return False
    try:
        tracked = subprocess.run(
            ["git", "-C", str(repo), "ls-files", "--error-unmatch", ".codex/hooks.json"],
            capture_output=True,
            text=True,
            timeout=5,
        ).returncode == 0
    except (OSError, subprocess.SubprocessError):
        tracked = False
    if tracked:
        return False
    try:
        # ``.git`` can be a file in a linked worktree; ask Git for the actual
        # per-repository exclude path instead of assuming a directory.
        info = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "--git-path", "info/exclude"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if info.returncode != 0 or not info.stdout.strip():
            return False
        exclude = Path(info.stdout.strip())
        if not exclude.is_absolute():
            exclude = (repo / exclude).resolve()
        exclude.parent.mkdir(parents=True, exist_ok=True)
        old = exclude.read_text(encoding="utf-8") if exclude.exists() else ""
        line = ".codex/hooks.json"
        if line not in {item.strip() for item in old.splitlines()}:
            prefix = "" if not old or old.endswith(("\n", "\r")) else "\n"
            exclude.write_text(old + prefix + line + "\n", encoding="utf-8")
            return True
    except OSError:
        return False
    return False


def _git_tracks(repo: Path, path: Path) -> bool:
    """Return whether Git already tracks a project-local config path."""
    try:
        relative = path.resolve().relative_to(repo.resolve()).as_posix()
        result = subprocess.run(
            ["git", "-C", str(repo), "ls-files", "--error-unmatch", relative],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return result.returncode == 0
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def _install(repo: Path, harness: str, apply: bool) -> tuple[list[str], Path]:
    if harness == "codex":
        path = repo / ".codex" / "hooks.json"
    else:
        path = repo / ".claude" / "settings.local.json"
    existed = path.exists()
    data = _read_json(path)
    changed = _migrate_legacy_codex(data) if harness == "codex" else False
    for event in EVENTS:
        if _merge_event(data, event, harness, repo):
            changed = True
    actions: list[str] = []
    if not changed:
        actions.append("已安装（无变化）")
        if harness == "codex" and existed and _git_tracks(repo, path):
            actions.append("已跟踪的 Codex 配置仅做本地合并，未设置 skip-worktree")
        return actions, path
    if not apply:
        actions.append(f"dry-run：将写入 {path}")
        return actions, path
    _write_json(path, data)
    if harness == "codex" and existed and _git_tracks(repo, path):
        actions.append("已跟踪的 Codex 配置仅做本地合并，未设置 skip-worktree")
    if harness == "codex" and _codex_exclude(repo, created=not existed):
        actions.append("已将本地 Codex Hook 配置加入 .git/info/exclude")
    actions.append(f"已写入 {path}")
    actions.append("Codex 项目 Hook 需要在 /hooks 中信任后生效" if harness == "codex" else "Claude Code 项目 Hook 需要工作区信任")
    return actions, path


def _uninstall(repo: Path, harness: str, apply: bool) -> tuple[list[str], Path]:
    path = repo / (".codex/hooks.json" if harness == "codex" else ".claude/settings.local.json")
    data = _read_json(path)
    legacy_owned = 0
    if harness == "codex":
        # Clean up the pre-root-hooks shape as well, so uninstall is safe to
        # run while upgrading an older project-local installation.
        for event in EVENTS:
            legacy = data.get(event)
            if isinstance(legacy, list):
                for entry in legacy:
                    if isinstance(entry, dict) and isinstance(entry.get("hooks"), list):
                        legacy_owned += sum(
                            _is_owned_handler(handler, event, entry)
                            for handler in entry["hooks"]
                        )
        _migrate_legacy_codex(data)
    removed = sum(_remove_owned(data, event) for event in EVENTS)
    total_removed = removed + legacy_owned
    if total_removed == 0:
        return ["没有本工具注入的条目，无需卸载"], path
    if apply:
        _write_json(path, data)
        return [f"已移除 {total_removed} 条 docgov 注入: {path}"], path
    return [f"dry-run：将移除 {total_removed} 条 docgov 注入: {path}"], path


# Backward-compatible call points for callers that used the pre-refactor
# installer functions directly.  They all delegate to the single current
# implementation and therefore keep the project-level config shape identical
# to the CLI path.
def install_codex(repo: Path, apply: bool, verbose: bool = False) -> tuple[list[str], Path]:
    return _install(repo, "codex", apply)


def uninstall_codex(repo: Path, apply: bool) -> tuple[list[str], Path]:
    return _uninstall(repo, "codex", apply)


def install_claude_code(repo: Path, apply: bool, verbose: bool = False) -> tuple[list[str], Path]:
    return _install(repo, "claude-code", apply)


def uninstall_claude_code(repo: Path, apply: bool) -> tuple[list[str], Path]:
    return _uninstall(repo, "claude-code", apply)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="安装/卸载 docgov 项目级 Hook")
    parser.add_argument("--harness", choices=("codex", "claude-code", "all"), default="all")
    parser.add_argument("--repo", default=None, help="目标工作区根（默认当前目录）")
    parser.add_argument("--action", choices=("install", "uninstall"), default="install")
    parser.add_argument(
        "--uninstall",
        action="store_true",
        help="兼容简写：直接卸载当前 Harness 的 Hook（无需另加 --apply）",
    )
    parser.add_argument("--apply", action="store_true", help="实际写入（默认 dry-run）")
    parser.add_argument("--verbose", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        for stream in (sys.stdout, sys.stderr):
            reconfigure = getattr(stream, "reconfigure", None)
            if callable(reconfigure):
                reconfigure(encoding="utf-8")
        repo = _resolve_repo(args.repo)
        harnesses = ["codex", "claude-code"] if args.harness == "all" else [args.harness]
        action = "uninstall" if args.uninstall else args.action
        # ``--uninstall`` is the historical action-style shorthand; unlike
        # ``--action uninstall`` it performs the requested removal directly.
        # ``--action uninstall`` remains dry-run unless --apply is supplied.
        apply = args.apply or args.uninstall
        exit_code = 0
        for harness in harnesses:
            try:
                if action == "install":
                    actions, path = _install(repo, harness, apply)
                else:
                    actions, path = _uninstall(repo, harness, apply)
            except (InstallError, OSError) as exc:
                exit_code = 2
                print(f"[{harness}]\n  错误: {exc}", file=sys.stderr)
                continue
            print(f"[{harness}]")
            for action in actions:
                print(f"  {action}")
            if args.verbose:
                print(f"  配置: {path}")
        return exit_code
    except InstallError as exc:
        print(f"错误: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
