#!/usr/bin/env python3
"""Read task context for the DSH Hook UI without TaskBar or lifecycle writes."""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from core.paths import TaskError, contains
from core.workspace import detect_workspace, search_tasks, task_info


def read_context(request: dict, *, workspace_root=None, docs_root=None) -> dict:
    cwd = request.get("cwd")
    session = request.get("session_id")
    if not isinstance(cwd, str) or not isinstance(session, str) or not session:
        raise TaskError("需要真实会话 ID 和工作目录")
    detected = detect_workspace(cwd, workspace_root=workspace_root, docs_root=docs_root,
                                harness="dsh", session=session)
    if detected["status"] != "supported" or not detected.get("hooks_enabled", True):
        return {**detected, "tasks": [], "task": None}
    docs = Path(detected["docs_root"])
    selected = request.get("task") or (detected.get("task") or {}).get("path")
    result = {**detected, "tasks": [], "task": None}
    if selected:
        exact = detect_workspace(cwd, workspace_root=workspace_root, docs_root=docs,
                                 harness="dsh", task=selected)
        if exact["status"] != "supported":
            raise TaskError(exact["reason"])
        info = task_info(docs, selected)
        title = re.search(r"(?m)^#\s+(.+)$", info["body"])
        directory = info["task_dir"]
        files = [p for p in sorted(directory.iterdir())
                 if p.suffix.lower() == ".md" and p.is_file() and contains(directory, p)]
        file = request.get("file") or "README.md"
        if not isinstance(file, str) or (directory / file) not in files:
            raise TaskError("材料不在当前任务包的 Markdown 清单中")
        result["task"] = {
            "task_id": info["meta"].get("task_id"),
            "title": title.group(1) if title else directory.name,
            "state": info["state"], "area": info["area"],
            "path": str(directory), "readme": str(directory / "README.md"),
            "files": [p.name for p in files], "file": file,
            "text": (directory / file).read_text(encoding="utf-8-sig"),
            "bound": (detected.get("task") or {}).get("path") == str(directory),
        }
    else:
        found = search_tasks(docs, "")
        result["tasks"] = [item for item in found["matches"]
                           if "/active/" in Path(item["path"]).as_posix()]
        result["errors"] = found["errors"]
    return result


def main():
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if callable(getattr(stream, "reconfigure", None)):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace-root")
    parser.add_argument("--docs-root")
    args = parser.parse_args()
    try:
        result = read_context(json.load(sys.stdin), workspace_root=args.workspace_root, docs_root=args.docs_root)
        print(json.dumps(result, ensure_ascii=False))
    except (TaskError, OSError, ValueError, TypeError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
