"""Large review inputs and explicit field acceptance use separate completion paths."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import write_task
from core.evidence import capture
from core.finalize import finalize, gate_review
from core.lifecycle import read_readme, write_readme
from core.paths import TaskError
from core.review import record_acceptance


def test_defaults_accept_more_than_old_file_and_byte_limits(docs):
    root = docs.parent
    scope = root / "src"
    scope.mkdir()
    for index in range(130):
        (scope / f"file{index}.txt").write_text("#" * 5000, encoding="utf-8")
    task = write_task(docs, "inventory", "2026-11-17-large", frontmatter={"state": "active", "review_scope": ["src"]})
    report = capture(task, size_only=True)
    assert report["within_limit"] and report["file_count"] > 128 and report["total_bytes"] > 600_000
    assert len(capture(task)["sources"]) == report["file_count"]


def test_task_limits_apply_to_diagnostic_and_full_capture(docs):
    task = write_task(docs, "inventory", "2026-11-17-limits", frontmatter={
        "state": "active", "review_limits": {"files": 1, "bytes": 10}})
    report = capture(task, size_only=True)
    assert not report["within_limit"] and report["limits"] == {"files": 1, "bytes": 10}
    with pytest.raises(TaskError, match="上限"):
        capture(task)
    meta, body = read_readme(task)
    meta["review_limits"] = {"files": 1024, "bytes": 12_000_000}
    write_readme(task, meta, body)
    assert capture(task, size_only=True)["within_limit"]
    assert capture(task)["sources"]["task:README.md"]


def test_task_can_raise_capacity_above_default(docs):
    from core.evidence import MAX_BYTES
    task = write_task(docs, "inventory", "2026-11-17-raised", frontmatter={
        "state": "active", "review_scope": ["large.txt"]})
    (docs.parent / "large.txt").write_text("#" * (MAX_BYTES + 1), encoding="utf-8")
    with pytest.raises(TaskError, match="上限"):
        capture(task)
    meta, body = read_readme(task)
    meta["review_limits"] = {"bytes": 12_000_000}
    write_readme(task, meta, body)
    package = capture(task)
    assert len(package["sources"]["source:large.txt"]["text"]) == MAX_BYTES + 1


@pytest.mark.parametrize("limits", [[], {"bytes": True}, {"files": 0}, {"bytes": "6000000"}, {"unknown": 1}])
def test_invalid_limits_fail_clearly(docs, limits):
    task = write_task(docs, "inventory", "2026-11-17-invalid", frontmatter={"state": "active", "review_limits": limits})
    with pytest.raises(TaskError, match="review_limits"):
        capture(task, size_only=True)


def test_source_collection_prunes_dependency_directories(docs, monkeypatch):
    import os
    root = docs.parent
    source = root / "src"
    (source / "node_modules" / "package").mkdir(parents=True)
    (source / "feature.py").write_text("value = 1", encoding="utf-8")
    (source / "node_modules/package/large.txt").write_text("ignored", encoding="utf-8")
    task = write_task(docs, "inventory", "2026-11-17-prune", frontmatter={"state": "active", "review_scope": ["src"]})
    walk = os.walk
    visited = []
    def tracking_walk(*args, **kwargs):
        for entry in walk(*args, **kwargs):
            visited.append(Path(entry[0]))
            yield entry
    monkeypatch.setattr(os, "walk", tracking_walk)
    package = capture(task)
    assert "source:src/feature.py" in package["sources"]
    assert all("node_modules" not in p.parts for p in visited)


def acceptance_task(docs, state="review_blocked"):
    return write_task(docs, "inventory", "2026-11-17-field", frontmatter={
        "state": state, "complexity": "complex", "review_policy": "substantive-always",
        "review_limits": {"bytes": 1},
        "review_repositories": [{"path": "unavailable-local-repo", "scope": ["src"], "base": "abcdef0"}]},
        extra_files={"verification.md": "现场交付 v1.2，原任务所有验收项通过。"})


@pytest.mark.parametrize("state", ["active", "review_blocked"])
def test_field_acceptance_closes_without_model_repo_or_material_limit(docs, reviewer_stub, state):
    task = acceptance_task(docs, state)
    (task / "reviews").mkdir()
    failed = {"task_id": "inventory-2026-11-17-field", "verdict": "error"}
    # Derive the fixture task identity through the same task-only input.
    failed["task_id"] = capture(task, acceptance_only=True)["task_id"]
    (task / "reviews/formal.json").write_text(json.dumps(failed), encoding="utf-8")
    result = record_acceptance(task, "active", user_confirmation="现场 v1.2 已完成原任务全部验收，可以结束",
                               evidence=["测试现场 v1.2；原任务验收项全通过；验收记录 verification.md"])
    assert result["status"] == "recorded"
    assert not reviewer_stub
    record = json.loads((task / "reviews/acceptance.json").read_text(encoding="utf-8"))
    assert record["reviewer"]["model"] == "manual"
    assert not gate_review(task, read_readme(task)[0])
    assert json.loads((task / "reviews/formal.json").read_text(encoding="utf-8")) == failed
    result = finalize(task, "active", task.parents[1], task.parents[1] / "archive")
    assert result["status"] == "archived", result
    result = finalize(task, "active", task.parents[1], task.parents[1] / "archive")
    assert result["status"] == "already_archived", result


def test_acceptance_is_invalidated_by_task_changes(docs):
    task = acceptance_task(docs)
    assert record_acceptance(task, "active", user_confirmation="原任务已整体验收通过", evidence=["现场 v1.2，全部通过"])["status"] == "recorded"
    (task / "verification.md").write_text("新增范围尚未验收", encoding="utf-8")
    assert any("基线" in p for p in gate_review(task, read_readme(task)[0]))
    result = finalize(task, "active", task.parents[1], task.parents[1] / "archive")
    assert result["status"] == "blocked" and task.exists()


def test_acceptance_rejects_empty_or_forged_records_at_archive(docs):
    task = acceptance_task(docs)
    record_acceptance(task, "active", user_confirmation="原任务已整体验收通过", evidence=["现场 v1.2，全部通过"])
    path = task / "reviews/acceptance.json"
    record = json.loads(path.read_text(encoding="utf-8"))
    record["user_confirmation"] = ""
    path.write_text(json.dumps(record), encoding="utf-8")
    assert any("原话" in problem for problem in gate_review(task, read_readme(task)[0]))
    record["user_confirmation"] = "原任务已整体验收通过"
    record["reviewer"]["model"] = "pretend-model"
    path.write_text(json.dumps(record), encoding="utf-8")
    assert any("manual" in problem for problem in gate_review(task, read_readme(task)[0]))


@pytest.mark.parametrize("state", ["canceled", "superseded", "archived"])
def test_acceptance_does_not_reopen_terminal_tasks(docs, state):
    task = write_task(docs, "inventory", "2026-11-17-terminal", frontmatter={"state": state})
    result = record_acceptance(task, "active", user_confirmation="全部验收通过", evidence=["现场 v1.2"])
    assert result["status"] == "blocked"
    assert read_readme(task)[0]["state"] == state


@pytest.mark.parametrize("confirmation,evidence", [("", ["现场通过"]), ("已验收", []), ("已验收", [" "])])
@pytest.mark.parametrize("state", ["active", "review_blocked"])
def test_acceptance_requires_confirmation_and_evidence(docs, confirmation, evidence, state):
    task = acceptance_task(docs, state)
    assert record_acceptance(task, "active", user_confirmation=confirmation, evidence=evidence)["status"] == "error"
    assert read_readme(task)[0]["state"] == state
    assert not (task / "reviews/acceptance.json").exists()


@pytest.mark.parametrize("state", ["active", "review_blocked"])
def test_acceptance_cli_records_and_inspects(docs, state):
    task = acceptance_task(docs, state)
    cli = [sys.executable, "-X", "utf8", str(Path(__file__).parents[1] / "scripts/docgov.py"),
           "--docs-root", str(docs), "--json"]
    result = subprocess.run(cli + ["record-acceptance", "--task", str(task), "--user-confirmation", "现场全部验收通过",
                                   "--evidence", "客户现场 v1.2 原任务全部用例通过"], capture_output=True, encoding="utf-8")
    assert result.returncode == 0, result.stderr
    result = subprocess.run(cli + ["inspect", "--task", str(task)], capture_output=True, encoding="utf-8")
    assert result.returncode == 0, result.stderr
    record = json.loads(result.stdout)
    assert record["gate_ready"] and record["reviews"]["acceptance"]["verdict"] == "pass"
    assert record["next_action"].startswith("docgov finalize --task ")
