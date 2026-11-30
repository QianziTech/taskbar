"""Workspace routing through actual Hook stdin; no TaskBar or model required."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import write_task
from core import governance
from core.harnesses import HARNESS_DIRS, hook_adapter
from core.workspace import detect_workspace, search_tasks
from hook_entry import handle_workspace_event

SCRIPT = Path(__file__).parents[1] / "scripts" / "hook_entry.py"


def project(path):
    path.mkdir(parents=True, exist_ok=True)
    (path / ".git").mkdir()
    task = write_task(path / "docs", "work", "current", frontmatter={"task_id": "TASK-1", "state": "active"})
    return task


def event(cwd, task, harness="codex"):
    data = {"event": "UserPromptSubmit", "cwd": str(cwd), "session_id": "s", "prompt": str(task)}
    if harness == "cursor":
        data.update(event="beforeSubmitPrompt", conversation_id="s", generation_id="turn", workspace_roots=[str(cwd)])
    if harness == "copilot":
        data["sessionId"] = "s"
    return data


@pytest.mark.parametrize("harness", [key for key in HARNESS_DIRS if hook_adapter(key)])
def test_project_hook_rejects_other_workspace_and_explicit_global_detects_it(tmp_path, harness):
    a, b = tmp_path / "A", tmp_path / "B"
    project(a)
    task = project(b)
    result = handle_workspace_event(event(b, task, harness), repo=str(a), harness=harness)
    assert result["reason"] == "workspace_skipped"
    assert not (a / "docs/.governance").exists()
    assert not (b / "docs/.governance").exists()
    result = handle_workspace_event(event(b, task, harness), repo=str(a), scope="global", harness=harness)
    assert result["status"] == "bound"
    assert governance.read_binding(b / "docs", "s", harness)
    assert not (a / "docs/.governance").exists()


@pytest.mark.parametrize("harness", [key for key in HARNESS_DIRS if hook_adapter(key)])
def test_id_binds_through_each_registered_hook(tmp_path, harness, monkeypatch):
    root = tmp_path / "repo"
    task = project(root)
    prompt = "继续执行任务 TASK-1，执行新增/修复部分"
    payload = event(root, prompt, harness)
    payload["event"] = next(name for name, command in hook_adapter(harness)["events"].items() if command == "bind")
    if harness == "cline":
        payload["task_path"] = "TASK-1"
        payload.pop("prompt")
    elif harness == "pi":
        payload["text"] = payload.pop("prompt")
    elif harness == "kiro":
        monkeypatch.setenv("USER_PROMPT", payload.pop("prompt"))
    elif harness == "claude-code":
        payload.update(prompt_id="turn", transcript_path="session.jsonl", permission_mode="default")
    elif harness == "devin":
        payload["prompt_id"] = "turn"
    result = handle_workspace_event(payload, repo=str(root), harness=harness)
    assert result["status"] == "bound", result
    assert "work/active/current" in result["additional_context"]
    assert governance.read_binding(root / "docs", "s", harness)["task_path"] == "work/active/current"
    assert (task / "README.md").is_file()


@pytest.mark.parametrize("prompt", [
    "base-20261107-inventory-platform-status",
    "请继续执行任务 `base-20261107-inventory-platform-status`，执行新增/修复部分",
    "Resume task base-20261107-inventory-platform-status.",
    "任务 ID：base-20261107-inventory-platform-status\n任务路径：docs/work/active/current/README.md",
    "继续执行任务 ID: base-20261107-inventory-platform-status",
    "请使用 documentation-governance 处理任务包「盘点页展示料台状态」（base-20261107-inventory-platform-status）。\n"
    "任务路径：docs/work/active/current/README.md",
])
def test_dsh_id_and_path_reach_the_same_task(tmp_path, prompt):
    root = tmp_path / "repo"
    task = write_task(root / "docs", "work", "current",
                      frontmatter={"task_id": "base-20261107-inventory-platform-status", "state": "active"})
    result = handle_workspace_event(event(root, prompt, "dsh"), repo=str(root), harness="dsh")
    assert result["status"] == "bound", result
    assert result["task"] == task.relative_to(root / "docs").as_posix()


@pytest.mark.parametrize("invalid", ["unknown", "duplicate", "other_root", "archive", "conflict", "multiple_ids", "id_list"])
def test_bad_id_does_not_leave_an_old_task_bound(tmp_path, invalid):
    root = tmp_path / "repo"
    old = project(root)
    docs = root / "docs"
    assert handle_workspace_event(event(root, old), repo=str(root), harness="codex")["status"] == "bound"

    if invalid != "unknown":
        target = write_task(docs, "other", "new", frontmatter={"task_id": "TASK-2", "state": "active"})
        if invalid in ("duplicate", "other_root"):
            other_docs = root / "notes" if invalid == "other_root" else docs
            write_task(other_docs, "second", "duplicate", frontmatter={"task_id": "TASK-2", "state": "active"})
            if invalid == "other_root":
                (root / "README.md").write_text("# Repo\n[任务中心](notes/README.md)\n", encoding="utf-8")
        elif invalid == "archive":
            archive = target.parent.parent / "archive" / target.name
            archive.parent.mkdir()
            target.rename(archive)
    prompt = "执行任务 TASK-2"
    if invalid == "conflict":
        prompt += "\n任务路径：work/active/current"
    if invalid == "multiple_ids":
        prompt += "\nTask ID: TASK-1"
    if invalid == "id_list":
        prompt += "、TASK-1"
    assert handle_workspace_event(event(root, prompt), repo=str(root), harness="codex")["status"] == "noop"
    assert governance.read_binding(docs, "s", "codex") is None


def test_id_only_resolves_in_verified_workspace_and_preserves_an_ordinary_followup(tmp_path):
    a, b = tmp_path / "A", tmp_path / "B"
    project(a)
    task_b = project(b)
    payload = event(b, "TASK-1", "dsh")
    assert handle_workspace_event(payload, repo=str(a), harness="dsh")["status"] == "noop"
    before = task_b.relative_to(b / "docs").as_posix()
    result = handle_workspace_event(payload, repo=str(a), scope="global", harness="dsh")
    assert result["task"] == before
    assert not governance.read_binding(a / "docs", "s", "dsh")
    for prompt in ("继续", "为什么 TASK-2 还在进行中？", "处理任务包「未完成的事项」"):
        result = handle_workspace_event(event(b, prompt, "dsh"), repo=str(b), harness="dsh")
        assert result["reason"] == "retained"
    (b / "AGENTS.md").write_text("---\ndocgov:\n  hooks:\n    dsh: false\n---\n", encoding="utf-8")
    assert handle_workspace_event(payload, repo=str(b), harness="dsh")["status"] == "noop"
    assert governance.read_binding(b / "docs", "s", "dsh")["task_path"] == before


@pytest.mark.parametrize("cwd", [None, "", ".", "relative"])
def test_missing_real_directory_never_falls_back_to_repo(tmp_path, cwd):
    task = project(tmp_path / "A")
    result = handle_workspace_event({**event(task.parents[3], task), "cwd": cwd}, repo=str(task.parents[3]))
    assert result["reason"] == "workspace_unknown"
    assert not (task.parents[2] / ".governance").exists()


def test_legacy_and_archive_detection_are_read_only(tmp_path):
    root = tmp_path / "repo"
    root.mkdir()
    task = write_task(root / "docs", "work", "legacy", frontmatter=None)
    readme = (task / "README.md").read_bytes()
    assert detect_workspace(root, task=task)["status"] == "supported"
    archive = root / "docs/work/archive/legacy"
    archive.parent.mkdir()
    task.rename(archive)
    assert detect_workspace(root)["status"] == "supported"
    result = handle_workspace_event(event(root, archive), repo=str(root), harness="codex")
    assert result["reason"] == "archive_path"
    assert (archive / "README.md").read_bytes() == readme
    assert not (root / "docs/.governance").exists()


def test_goal_headings_do_not_require_a_fixed_template(tmp_path):
    task = project(tmp_path / "repo")
    text = (task / "README.md").read_text(encoding="utf-8")
    for heading in ("目标与依据", "目标与范围", "任务目标", "需求与范围"):
        (task / "README.md").write_text(text.replace("## 目标", "## " + heading), encoding="utf-8")
        assert detect_workspace(task.parents[3], task=task)["status"] == "supported"


def test_exact_target_ignores_other_malformed_tasks_and_rejects_missing_target(tmp_path):
    task = project(tmp_path / "repo")
    bad = write_task(task.parents[2], "work", "a-bad")
    (bad / "README.md").write_text("---\nstate: [\n---\n# Broken", encoding="utf-8")
    assert detect_workspace(task.parents[3], task=task)["status"] == "supported"
    for candidate in (bad, task.with_name("missing")):
        assert detect_workspace(task.parents[3], task=candidate)["status"] == "uncertain"
        result = handle_workspace_event(event(task.parents[3], candidate), repo=str(task.parents[3]))
        assert result["status"] == "noop"
    assert not (task.parents[2] / ".governance").exists()


def test_plain_docs_and_skill_templates_do_not_enable_hooks(tmp_path):
    root = tmp_path / "plain"
    (root / "docs").mkdir(parents=True)
    (root / "docs/README.md").write_text("# Ordinary documentation", encoding="utf-8")
    assert detect_workspace(root)["status"] == "unsupported"
    sample = write_task(root / "templates/docs", "work", "sample")
    assert detect_workspace(root, docs_root=root / "templates/docs", task=sample)["status"] == "uncertain"
    assert not (root / "docs/.governance").exists()
    other = project(tmp_path / "other")
    result = handle_workspace_event(event(root, other), scope="global", docs_root=str(other.parents[2]))
    assert result["status"] == "noop"
    assert not (other.parents[2] / ".governance").exists()


def test_custom_root_shared_docs_worktree_and_empty_declaration(tmp_path):
    root = tmp_path / "worktree"
    root.mkdir()
    (root / ".git").write_text("gitdir: elsewhere", encoding="utf-8")
    docs = tmp_path / "shared-notes"
    docs.mkdir()
    (root / "AGENTS.md").write_text("---\ndocgov:\n  docs_root: ../shared-notes\n---\n# Rules\n", encoding="utf-8")
    assert detect_workspace(root)["status"] == "supported"
    result = handle_workspace_event(event(root, docs / "work/active/not-created"), repo=str(root))
    assert result["status"] == "noop"
    task = write_task(docs, "work", "legacy", frontmatter=None)
    assert detect_workspace(root, task=task)["docs_root"] == str(docs)
    assert handle_workspace_event(event(root, task), repo=str(root), harness="codex")["status"] == "bound"


def test_explicit_markdown_root_and_conflicting_roots(tmp_path):
    root = tmp_path / "repo"
    task = project(root)
    extra = write_task(root / "notes", "work", "extra")
    (root / "README.md").write_text("# Repo\n[任务中心](notes/README.md)\n", encoding="utf-8")
    assert detect_workspace(root)["status"] == "uncertain"
    assert detect_workspace(root, task=extra)["docs_root"] == str(root / "notes")
    assert detect_workspace(root, task=task)["docs_root"] == str(root / "docs")


def test_parent_workspace_does_not_cross_nested_repository_without_relation(tmp_path):
    root = tmp_path / "parent"
    task = project(root)
    child = root / "child"
    child.mkdir()
    (child / ".git").mkdir()
    assert detect_workspace(child)["status"] == "unsupported"
    assert detect_workspace(child, workspace_root=root, task=task)["status"] == "uncertain"
    text = (task / "README.md").read_text(encoding="utf-8")
    (task / "README.md").write_text(text.replace("state: active", "state: active\nreview_repositories:\n  - path: child\n    scope: [src]"), encoding="utf-8")
    assert detect_workspace(child, workspace_root=root, task=task)["status"] == "supported"
    text = (task / "README.md").read_text(encoding="utf-8")
    (task / "README.md").write_text(text.replace("path: child", "path: ."), encoding="utf-8")
    assert detect_workspace(child, workspace_root=root, task=task)["status"] == "uncertain"


def test_standalone_docs_repository_is_readable_from_inside(tmp_path):
    root = tmp_path / "project"
    task = project(root)
    docs = root / "docs"
    (docs / ".git").mkdir()
    assert detect_workspace(task, task=task)["docs_root"] == str(docs)
    assert detect_workspace(task, workspace_root=root, task=task)["status"] == "supported"


def test_disable_reloaded_session_blocks_response_stop_and_retained_context(tmp_path):
    root = tmp_path / "repo"
    task = project(root)
    first = event(root, task, "cursor")
    assert handle_workspace_event(first, repo=str(root), harness="cursor")["status"] == "bound"
    receipt = next(governance.binding_store(root / "docs").iterdir())
    before = receipt.read_bytes()
    readme = (task / "README.md").read_bytes()
    (root / "AGENTS.md").write_text("---\ndocgov:\n  hooks:\n    cursor: false\n---\n", encoding="utf-8")
    for payload in ({**first, "prompt": "继续"},
                    {**first, "event": "afterAgentResponse", "text": "DOCGOV_COMPLETE"},
                    {**first, "event": "stop", "status": "completed", "background_tasks": []}):
        assert handle_workspace_event(payload, scope="global", harness="cursor")["status"] == "noop"
    assert receipt.read_bytes() == before
    assert (task / "README.md").read_bytes() == readme
    assert detect_workspace(root, harness="codex")["hooks_enabled"] is True


def test_moved_binding_only_reaches_existing_stop_recovery(tmp_path, monkeypatch):
    import hook_entry
    root = tmp_path / "repo"
    task = project(root)
    assert handle_workspace_event(event(root, task), repo=str(root), harness="codex")["status"] == "bound"
    archive = root / "docs/work/archive/current"
    archive.parent.mkdir()
    task.rename(archive)
    assert handle_workspace_event({**event(root, task), "prompt": "继续"}, repo=str(root), harness="codex")["reason"] == "invalid_binding"
    calls = []
    monkeypatch.setattr(hook_entry, "_stop_result", lambda ev, docs, harness: calls.append(harness) or {"status": "noop", "reason": "existing_recovery"})
    stop = {"event": "Stop", "cwd": str(root), "session_id": "s", "last_assistant_message": "DOCGOV_COMPLETE"}
    assert handle_workspace_event(stop, repo=str(root), harness="codex")["reason"] == "existing_recovery"
    assert calls == ["codex"]


def test_cursor_roots_select_real_workspace_and_reject_ambiguity(tmp_path):
    a, b = tmp_path / "A", tmp_path / "B"
    project(a)
    task = project(b)
    payload = event(b, task, "cursor")
    payload.pop("cwd")
    assert handle_workspace_event(payload, repo=str(a), harness="cursor")["status"] == "noop"
    payload["workspace_roots"] = [str(a), str(b)]
    ambiguous = {**payload, "prompt": "docs/work/active/current"}
    assert handle_workspace_event(ambiguous, scope="global", harness="cursor")["reason"] == "workspace_unknown"
    assert handle_workspace_event(payload, scope="global", harness="cursor")["status"] == "bound"
    assert governance.read_binding(b / "docs", "s", "cursor")
    assert not (a / "docs/.governance").exists()


def test_actual_stdin_and_search_without_taskbar(tmp_path):
    root = tmp_path / "中文 project"
    task = project(root)
    data = event(root, task)
    data["prompt"] = f'执行 "{task}"'
    proc = subprocess.run([sys.executable, str(SCRIPT), "--repo", str(root), "--harness", "codex"],
                          input=json.dumps(data), cwd=tmp_path, capture_output=True, encoding="utf-8")
    assert proc.returncode == 0, proc.stderr
    assert "hookSpecificOutput" in json.loads(proc.stdout)
    result = search_tasks(root / "docs", "TASK-1")
    assert result["matches"][0]["path"] == str(task)
    for args in (["detect-workspace", "--cwd", str(root), "--task", str(task)],
                 ["search", "TASK-1", "--cwd", str(root)]):
        proc = subprocess.run([sys.executable, str(SCRIPT.with_name("docgov.py")), *args],
                              cwd=tmp_path, capture_output=True, encoding="utf-8")
        assert proc.returncode == 0, proc.stderr
        assert json.loads(proc.stdout)["status"] == "supported"


@pytest.mark.parametrize("invalid", ["missing", "broken", "outside"])
def test_explicit_invalid_target_clears_previous_binding_before_stop(tmp_path, invalid):
    root = tmp_path / "repo"
    task = project(root)
    assert handle_workspace_event(event(root, task), repo=str(root), harness="codex")["status"] == "bound"
    before = (task / "README.md").read_bytes()
    replacement = task.with_name("missing")
    if invalid == "broken":
        replacement = write_task(root / "docs", "work", "broken")
        (replacement / "README.md").write_text("# Broken", encoding="utf-8")
    elif invalid == "outside":
        replacement = project(tmp_path / "other")
    result = handle_workspace_event(event(root, replacement), repo=str(root), harness="codex")
    assert result["status"] == "noop"
    assert governance.read_binding(root / "docs", "s", "codex") is None
    stop = {"event": "Stop", "cwd": str(root), "session_id": "s", "last_assistant_message": "DOCGOV_COMPLETE"}
    assert handle_workspace_event(stop, repo=str(root), harness="codex")["reason"] == "no_binding"
    assert (task / "README.md").read_bytes() == before
    assert not (task / "reviews").exists()


@pytest.mark.parametrize("old_state", ["deleted", "broken"])
def test_short_new_target_replaces_invalid_old_binding(tmp_path, old_state):
    root = tmp_path / "repo"
    old = project(root)
    assert handle_workspace_event(event(root, old), repo=str(root), harness="codex")["status"] == "bound"
    if old_state == "deleted":
        (old / "README.md").unlink()
        old.rmdir()
    else:
        (old / "README.md").write_text("# Broken", encoding="utf-8")
    new = write_task(root / "docs", "work", "new")
    result = handle_workspace_event(event(root, "work/active/new"), repo=str(root), harness="codex")
    assert result["status"] == "bound"
    assert governance.read_binding(root / "docs", "s", "codex")["task_path"] == "work/active/new"


def test_generated_invalid_target_does_not_clear_binding(tmp_path):
    from adapters.native import CONTINUATION_PREFIX
    root = tmp_path / "repo"
    task = project(root)
    handle_workspace_event(event(root, task), repo=str(root), harness="codex")
    generated = event(root, task.with_name("missing"))
    generated["prompt"] = CONTINUATION_PREFIX + generated["prompt"]
    handle_workspace_event(generated, repo=str(root), harness="codex")
    assert governance.read_binding(root / "docs", "s", "codex")
