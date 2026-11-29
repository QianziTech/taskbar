from pathlib import Path
import json
import subprocess
import sys

import pytest

from conftest import write_task
from core.governance import read_binding, write_binding_receipt
from core.paths import TaskError
from dsh_context import read_context


def project(tmp_path):
    root = tmp_path / "项目"
    root.mkdir()
    (root / ".git").mkdir()
    task = write_task(root / "docs", "模块", "current", frontmatter={"task_id": "T-1", "state": "active"})
    return root, task


def test_reader_lists_and_previews_without_binding_or_task_mutation(tmp_path):
    root, task = project(tmp_path)
    request = {"cwd": str(root), "session_id": "session"}
    source = (task / "README.md").read_bytes()
    listed = read_context(request, workspace_root=root)
    assert listed["tasks"][0]["task_id"] == "T-1"
    assert listed["task"] is None
    preview = read_context({**request, "task": str(task)}, workspace_root=root)
    assert preview["task"]["bound"] is False
    assert preview["task"]["task_id"] == "T-1"
    assert (task / "README.md").read_bytes() == source
    assert not (root / "docs/.governance").exists()


def test_reader_uses_native_dsh_binding_and_recovers_its_archived_location(tmp_path):
    root, task = project(tmp_path)
    docs = root / "docs"
    write_binding_receipt(docs, "session", "模块/active/current", "dsh")
    request = {"cwd": str(root), "session_id": "session"}
    assert read_context(request)["task"]["bound"] is True
    archived = docs / "模块/archive/current"
    archived.parent.mkdir()
    task.rename(archived)
    result = read_context(request)
    assert result["task"]["area"] == "archive"
    assert result["task"]["path"] == str(archived)
    assert read_binding(docs, "session", "dsh")["task_path"] == "模块/active/current"


def test_reader_respects_workspace_disable_and_material_boundary(tmp_path):
    root, task = project(tmp_path)
    other = tmp_path / "other"
    other.mkdir()
    request = {"cwd": str(root), "session_id": "session", "task": str(task)}
    assert read_context(request, workspace_root=other)["status"] != "supported"
    with pytest.raises(TaskError):
        read_context({**request, "file": "../../../../secret.md"})
    with pytest.raises(TaskError):
        read_context({**request, "task": str(other)})
    (root / "AGENTS.md").write_text("---\ndocgov:\n  hooks:\n    dsh: false\n---\n", encoding="utf-8")
    assert read_context(request)["task"] is None
    assert read_context(request)["tasks"] == []


def test_reader_process_decodes_utf8_chinese_stdin(tmp_path):
    root, _ = project(tmp_path)
    script = Path(__file__).parents[1] / "scripts/dsh_context.py"
    result = subprocess.run([sys.executable, str(script), "--workspace-root", str(root)],
                            input=json.dumps({"cwd": str(root), "session_id": "s"}, ensure_ascii=False).encode("utf-8"),
                            capture_output=True, check=True)
    assert json.loads(result.stdout.decode("utf-8"))["tasks"][0]["task_id"] == "T-1"
