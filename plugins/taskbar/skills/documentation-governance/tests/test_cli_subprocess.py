"""以子进程运行真实 CLI（验证脚本独立可执行，不依赖 pytest sys.path）。"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from conftest import VERIFICATION_OK, write_task

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"


def run_cli(docs: Path, *argv: str, cwd: Path | None = None) -> tuple[int, str]:
    import os

    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "docgov.py"), "--docs-root", str(docs), *argv],
        capture_output=True, text=True, encoding="utf-8", errors="replace", env=env,
        cwd=str(cwd) if cwd else None,
    )
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def test_task_path_forms_with_absolute_docs_root(docs: Path, tmp_path: Path) -> None:
    """绝对 --docs-root 下，任务路径支持 module/active/task、docs/module/active/task 与绝对路径。"""
    from conftest import write_module

    write_module(docs, "wf")
    task = write_task(docs, "wf", "2026-09-04-路径形态")
    code, out = run_cli(docs, "inspect", "--task", str(task), cwd=tmp_path)
    assert code == 0 and "state: active" in out
    # docs/ 前缀（相对文档根父目录）
    code, out = run_cli(docs, "inspect", "--task", "docs/wf/active/2026-09-04-路径形态", cwd=tmp_path)
    assert code == 0 and "state: active" in out
    # 简写（相对文档根）
    code, out = run_cli(docs, "inspect", "--task", "wf/active/2026-09-04-路径形态", cwd=tmp_path)
    assert code == 0 and "state: active" in out


def test_cli_subprocess_smoke(docs: Path, tmp_path: Path) -> None:
    # 从任意 cwd 运行（例如仓库根），脚本自定位 core 与向上定位 docs
    task = write_task(docs, "inventory", "2026-09-04-子进程任务",
                      extra_files={"verification.md": VERIFICATION_OK})
    cwd = tmp_path / "somewhere-else"
    cwd.mkdir()
    code, out = run_cli(docs, "inspect", "--task", str(task), cwd=cwd)
    assert code == 0 and "state: active" in out

    code, out = run_cli(docs, "report-complete", "--task", str(task), cwd=cwd)
    assert code == 0 and "implementation_reported" in out

    # No configured model in a fresh process: request an inherited native agent, not a false pass.
    code, out = run_cli(docs, "formal-review", "--task", str(task), cwd=cwd)
    assert code == 0 and "native_agent_review" in out and "inherit_current" in out
    code, out = run_cli(docs, "finalize", "--task", str(task), cwd=cwd)
    assert code == 2 and task.exists()
    assert not (docs / "inventory" / "archive" / task.name).exists()
    code, out = run_cli(docs, "list", cwd=cwd)
    assert code == 0
