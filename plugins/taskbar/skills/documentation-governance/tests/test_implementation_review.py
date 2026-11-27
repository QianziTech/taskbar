"""Task-scoped review invariants; native-agent handoff is covered separately."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import VERIFICATION_OK, write_task
from core import provider
from core.evidence import MAX_BYTES, capture
from core.formal import formal_checks, run_formal_review
from core.lifecycle import read_readme, set_state, write_readme
from core.review import current_baseline, make_result, run_substantive, same_baseline, validate_result
from core.tasks import report_complete
from core.paths import TaskError
from hook_entry import _stop_fingerprint



def assessment(package, verdict="pass", *, reference=None):
    ref = reference or next((key for key, value in package["sources"].items()
                             if key.startswith("source:") and "text" in value), "task:verification.md")
    return {"verdict": verdict,
            "criteria": [{"requirement": "原验收条件", "verdict": verdict,
                          "evidence": [ref], "reason": "可定位的源码/证据核对结果"}],
            "acceptance_gaps": [] if verdict == "pass" else ["原验收条件未得到证实"],
            "followup_candidates": []}


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), "-c", "user.name=Fixture",
                             "-c", "user.email=fixture@example.invalid", *args], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


@pytest.fixture
def code_task(docs):
    root = docs.parent
    git(root, "init", "-q")
    (root / "src").mkdir()
    (root / "src" / "feature.py").write_text("def value():\n    return 1\n", encoding="utf-8")
    (root / "unrelated.py").write_text("other = 1\n", encoding="utf-8")
    task = write_task(docs, "inventory", "2026-09-07-code",
                      frontmatter={"state": "active", "review_scope": ["src"]},
                      extra_files={"verification.md": VERIFICATION_OK})
    git(root, "add", ".")
    git(root, "commit", "-qm", "fixture")
    return task, root


def test_snapshot_contains_source_and_scoped_committed_and_untracked_changes(code_task):
    task, root = code_task
    meta, body = read_readme(task)
    meta["review_base"] = git(root, "rev-parse", "HEAD")
    write_readme(task, meta, body)
    (root / "src/feature.py").write_text("def value():\n    return 2\n", encoding="utf-8")
    git(root, "add", "src")
    git(root, "commit", "-qm", "implementation")
    (root / "src/new.py").write_text("added = True\n", encoding="utf-8")
    package = capture(task)
    assert "return 2" in package["sources"]["source:src/feature.py"]["text"]
    assert "source:src/new.py" in package["sources"]
    assert "+    return 2" in package["sources"]["changes:diff"]["text"]
    assert "+added = True" in package["sources"]["changes:diff"]["text"]
    assert "source:unrelated.py" not in package["sources"]


def test_unrelated_dirty_commit_and_whitespace_do_not_invalidate_or_block(code_task):
    from core.finalize import finalize
    task, root = code_task
    meta, body = read_readme(task)
    meta["review_base"] = git(root, "rev-parse", "HEAD")
    write_readme(task, meta, body)
    (root / "src/feature.py").write_text("def value():\n    return 2\n", encoding="utf-8")
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "pass"
    before = current_baseline(task)
    (root / "unrelated.py").write_text("other = 2   \n", encoding="utf-8")
    assert same_baseline(before, current_baseline(task))
    git(root, "add", "unrelated.py")
    git(root, "commit", "-qm", "unrelated")
    assert same_baseline(before, current_baseline(task))
    (root / "unrelated.py").write_text("other = 3   \n", encoding="utf-8")
    result = finalize(task, "active", task.parents[1], task.parents[1] / "archive")
    assert result["status"] == "archived", result


def test_related_edit_invalidates_receipt_and_stop_fingerprint(code_task):
    from core.finalize import gate_review
    task, root = code_task
    report_complete(task, "active")
    run_formal_review(task, "active")
    before = current_baseline(task)
    event = {"session_id": "test", "last_assistant_message": "DOCGOV_COMPLETE"}
    fingerprint = _stop_fingerprint(event, task)
    (root / "src/feature.py").write_text("def value():\n    return 9\n", encoding="utf-8")
    assert not same_baseline(before, current_baseline(task))
    assert fingerprint != _stop_fingerprint(event, task)
    assert any("基线" in error for error in gate_review(task, read_readme(task)[0]))


def test_directory_scope_detects_new_files(code_task):
    task, root = code_task
    before = current_baseline(task)
    (root / "src/new.py").write_text("added = 1", encoding="utf-8")
    assert not same_baseline(before, current_baseline(task))


def test_scope_missing_and_outside_paths_do_not_start_provider(code_task, reviewer_stub):
    task, _root = code_task
    meta, body = read_readme(task)
    meta.pop("review_scope")
    write_readme(task, meta, body)
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "error"
    assert not reviewer_stub
    meta, body = read_readme(task)
    meta["review_scope"] = ["../outside"]
    write_readme(task, meta, body)
    with pytest.raises(TaskError, match="具体源码"):
        capture(task)


def test_material_limit_fails_not_truncates(code_task, monkeypatch):
    task, _root = code_task
    monkeypatch.setattr("core.evidence.MAX_BYTES", 10)
    with pytest.raises(TaskError, match="上限"):
        capture(task)


def test_size_diagnostic_reports_over_limit_and_diff_without_writes(code_task, monkeypatch):
    task, root = code_task
    meta, body = read_readme(task)
    meta["review_base"] = git(root, "rev-parse", "HEAD")
    meta["review_scope"] = ["src", "src/feature.py"]
    write_readme(task, meta, body)
    (root / "src/new.py").write_text("added = True\n", encoding="utf-8")
    package = capture(task)
    before = (task / "README.md").read_bytes()
    monkeypatch.setattr("core.evidence.MAX_BYTES", 10)
    report = capture(task, size_only=True)
    assert report["status"] == "over_limit" and not report["within_limit"]
    assert report["file_count"] == len(package["sources"])
    assert "sources" not in report and "reviewed_baseline" not in report
    sizes = {item["source"]: item["bytes"] for item in report["largest_sources"]}
    assert sizes["changes:diff"] == len(package["sources"]["changes:diff"]["text"].encode("utf-8"))
    assert report["total_bytes"] == sum(sizes.values())
    assert sizes["source:src/new.py"] == (root / "src/new.py").stat().st_size
    assert (task / "README.md").read_bytes() == before
    assert not (task / "reviews").exists()
    with pytest.raises(TaskError, match="check-size"):
        capture(task)


def test_size_diagnostic_counts_file_overflow_and_keeps_scope_validation(code_task, monkeypatch):
    task, _ = code_task
    monkeypatch.setattr("core.evidence.MAX_FILES", 1)
    report = capture(task, size_only=True)
    assert not report["within_limit"] and report["file_count"] > 1
    meta, body = read_readme(task)
    meta["review_scope"] = ["../outside"]
    write_readme(task, meta, body)
    with pytest.raises(TaskError, match="具体源码"):
        capture(task, size_only=True)


def test_size_diagnostic_cli_is_read_only_and_has_overflow_exit_code(code_task):
    task, root = code_task
    command = [sys.executable, "-X", "utf8", str(Path(__file__).parents[1] / "scripts/docgov.py"),
               "--docs-root", str(root / "docs"), "prepare-review",
               "--task", str(task), "--check-size", "--json"]
    result = subprocess.run(command, capture_output=True, encoding="utf-8")
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["within_limit"]
    (root / "src/large.py").write_text("#" * (MAX_BYTES + 1), encoding="utf-8")
    before = (task / "README.md").read_bytes()
    result = subprocess.run(command, capture_output=True, encoding="utf-8")
    assert result.returncode == 1, result.stderr
    assert json.loads(result.stdout)["largest_sources"][0]["source"] == "source:src/large.py"
    assert (task / "README.md").read_bytes() == before
    assert not (task / "reviews").exists()




def test_empty_template_is_not_deterministic_acceptance(docs, monkeypatch):
    task = write_task(docs, "inventory", "2026-09-07-empty-template",
                      extra_files={"verification.md": "# 验证记录\n## 结果\n## 命令与输出摘要\n"})
    calls = []
    def cannot_verify(_task, package, kind, **kwargs):
        calls.append(package)
        return assessment(package, "needs_human"), {"harness": "test", "model": "test"}
    monkeypatch.setattr(provider, "assess", cannot_verify)
    report_complete(task, "active")
    result = run_formal_review(task, "active")
    assert calls and result["verdict"] == "needs_human"
    assert read_readme(task)[0]["state"] != "accepted"


def test_model_fail_overrides_complete_documents(code_task, monkeypatch):
    task, _root = code_task
    monkeypatch.setattr(provider, "assess", lambda t, p, k, **kwargs: (assessment(p, "fail"), {"harness": "test", "model": "test"}))
    report_complete(task, "active")
    result = run_formal_review(task, "active")
    assert result["verdict"] == "fail" and read_readme(task)[0]["state"] == "needs_work"


@pytest.mark.parametrize("reference", ["source:not-real.py", "source:src/feature.py#L999"])
def test_invalid_model_evidence_is_rejected(code_task, monkeypatch, reference):
    task, _root = code_task
    monkeypatch.setattr(provider, "assess", lambda t, p, k, **kwargs: (assessment(p, reference=reference), {"harness": "test", "model": "test"}))
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "error"


def test_document_only_citation_cannot_pass_code_task(code_task):
    task, _root = code_task
    package = capture(task)
    with pytest.raises(TaskError, match="实际源码"):
        make_result(package, "formal", assessment(package, reference="task:verification.md"), {"harness": "test", "model": "test"})


def test_edits_during_review_reject_result(code_task, monkeypatch):
    task, root = code_task
    def edit_during_review(_task, package, _kind, **kwargs):
        (root / "src/feature.py").write_text("changed = True", encoding="utf-8")
        return assessment(package), {"harness": "test", "model": "test"}
    monkeypatch.setattr(provider, "assess", edit_during_review)
    report_complete(task, "active")
    result = run_formal_review(task, "active")
    assert result["verdict"] == "error" and "过期" in result["message"]


def test_optional_checklist_and_extra_document_do_not_block(docs):
    task = write_task(docs, "inventory", "2026-09-07-optional",
                      extra_files={"verification.md": VERIFICATION_OK,
                                   "plan.md": "# 非目标\n- [ ] 以后优化\n", "notes.md": "额外说明"})
    meta, body = read_readme(task)
    assert not [i for i in formal_checks(task, meta, body) if i.kind == "error"]
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "pass"


def test_high_review_is_opt_in_and_receives_same_implementation(code_task, reviewer_stub):
    task, _root = code_task
    report_complete(task, "active")
    run_formal_review(task, "active")
    before = current_baseline(task)
    assert run_substantive(task, "active")["status"] == "blocked"
    assert len(reviewer_stub) == 1
    result = run_substantive(task, "active", approved=True)
    assert result["status"] == "recorded", result
    assert reviewer_stub[-1][2] == "substantive"
    assert "source:src/feature.py" in reviewer_stub[-1][1]["sources"]
    assert same_baseline(before, current_baseline(task))




def test_legacy_deterministic_pass_not_valid_for_new_archive():
    assert validate_result({"protocol_version": "1", "verdict": "pass"})








def test_high_review_failure_is_not_successful_cli(code_task, monkeypatch):
    from docgov import main
    task, _root = code_task
    report_complete(task, "active")
    run_formal_review(task, "active")
    monkeypatch.setattr(provider, "assess", lambda t, p, k, **kwargs: (assessment(p, "fail"), {"harness": "test", "model": "test"}))
    assert main(["--docs-root", str(task.parents[2]), "substantive-review", "--task", str(task), "--approved"]) == 2
    assert read_readme(task)[0]["state"] == "needs_work"





def test_only_referenced_assets_affect_review_snapshot(docs):
    task = write_task(docs, "inventory", "2026-09-07-asset-scope",
                      extra_files={"verification.md": VERIFICATION_OK})
    before = current_baseline(task)
    assets = task / "assets"
    assets.mkdir()
    (assets / "unrelated.txt").write_text("not reviewed", encoding="utf-8")
    assert same_baseline(before, current_baseline(task))
    evidence = assets / "receipt.txt"
    evidence.write_text("actual receipt", encoding="utf-8")
    verification = task / "verification.md"
    verification.write_text(VERIFICATION_OK + "\n[receipt](assets/receipt.txt)\n", encoding="utf-8")
    referenced = current_baseline(task)
    evidence.write_text("receipt changed", encoding="utf-8")
    assert not same_baseline(referenced, current_baseline(task))


def test_archive_only_legacy_schema_does_not_allow_empty_substantive_evidence():
    old = {"protocol_version": "1", "task_id": "old", "review_kind": "substantive", "verdict": "pass",
           "evidence": [], "acceptance_gaps": [], "followup_candidates": [],
           "reviewer": {"harness": "old", "model": "manual", "run_id": None}}
    assert validate_result(old, allow_legacy=True)
    old["evidence"] = ["recorded historical approval"]
    assert not validate_result(old, allow_legacy=True)
    assert validate_result(old)  # Historical compatibility never promotes a new active task.


def test_document_stage_pass_does_not_archive_unimplemented_task(docs):
    from core.finalize import finalize, gate_review
    task = write_task(docs, "inventory", "2026-09-24-design-only",
                      extra_files={"verification.md": "# 结果\n文档校验通过，代码尚未实施。\n"})
    meta, _ = read_readme(task)
    write_readme(task, meta, "# 接入任务\n\n> 状态：进行中\n\n## 目标\n实现数据接入。\n\n"
                            "## 依据\n用户要求完善方案。\n\n## 下一步\n等待确认后实施。\n")
    # Simulate the observed model error: a stage-only review returns pass.
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "pass"
    # Empty review scope only limits inputs; a stage-only pass cannot replace implementation evidence.
    assert any("实现 diff" in p for p in gate_review(task, read_readme(task)[0]))
    assert finalize(task, "active", task.parents[1], task.parents[1] / "archive")["status"] == "blocked"
    assert task.is_dir() and not (task.parents[1] / "archive" / task.name).exists()
    assert "> 状态：已完成" not in (task / "README.md").read_text(encoding="utf-8")


@pytest.mark.parametrize("change", ["none", "unrelated", "existing_source_only"])
def test_source_presence_and_unrelated_diff_are_not_archive_basis(code_task, change):
    from core.finalize import gate_review
    task, root = code_task
    meta, body = read_readme(task)
    if change != "existing_source_only":
        meta["review_base"] = git(root, "rev-parse", "HEAD")
    write_readme(task, meta, body)
    if change == "unrelated":
        (root / "unrelated.py").write_text("other = 2\n", encoding="utf-8")
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "pass"
    assert any("实现 diff" in p for p in gate_review(task, read_readme(task)[0]))


@pytest.mark.parametrize("change", ["tracked", "untracked", "deleted"])
def test_reviewed_implementation_diff_can_archive_through_hook(code_task, change):
    from core.governance import write_binding_receipt
    from hook_entry import handle_event
    task, root = code_task
    meta, body = read_readme(task)
    meta["review_base"] = git(root, "rev-parse", "HEAD")
    write_readme(task, meta, body)
    if change == "tracked":
        (root / "src/feature.py").write_text("def value():\n    return 2\n", encoding="utf-8")
    elif change == "untracked":
        (root / "src/new.py").write_text("added = True\n", encoding="utf-8")
    else:
        (root / "src/feature.py").unlink()
    docs = task.parents[2]
    write_binding_receipt(docs, "implementation", f"inventory/active/{task.name}", "test")
    result = handle_event({"event": "Stop", "session_id": "implementation",
                           "last_assistant_message": "DOCGOV_COMPLETE"}, docs)
    assert result["status"] == "completed", result
    assert (docs / "inventory/archive" / task.name).is_dir()


def test_unreviewed_diff_cannot_supply_archive_basis(code_task, monkeypatch):
    from core.finalize import gate_review
    task, root = code_task
    meta, body = read_readme(task)
    meta["review_base"] = git(root, "rev-parse", "HEAD")
    write_readme(task, meta, body)
    (root / "src/feature.py").write_text("def value():\n    return 2\n", encoding="utf-8")
    monkeypatch.setattr(provider, "assess", lambda t, p, k, **kwargs:
                        (assessment(p, reference="source:src/feature.py"), {"harness": "test", "model": "test"}))
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "pass"
    assert any("实现 diff" in p for p in gate_review(task, read_readme(task)[0]))


def test_user_archive_request_does_not_bypass_review(docs):
    from core.finalize import finalize
    task = write_task(docs, "inventory", "2026-09-24-explicit-archive")
    set_state(task, "active", "accepted")
    result = finalize(task, "active", task.parents[1], task.parents[1] / "archive",
                      user_request="请归档这个文档任务")
    # An explicit archive request still requires a valid current model review.
    assert result["status"] == "blocked" and "formal.json" in result["message"]
    assert task.exists()
    (task / "verification.md").write_text(VERIFICATION_OK, encoding="utf-8")
    run_formal_review(task, "active", recheck=True)
    result = finalize(task, "active", task.parents[1], task.parents[1] / "archive", user_request="  ")
    assert result["status"] == "blocked" and "不能为空" in result["message"]


def test_reopened_manual_acceptance_can_finish_with_model_review(code_task):
    from core.finalize import finalize, gate_review, reopen
    from core.review import record_acceptance

    task, root = code_task
    meta, body = read_readme(task)
    meta["review_base"] = git(root, "rev-parse", "HEAD")
    write_readme(task, meta, body)
    assert record_acceptance(task, "active", user_confirmation="原交付已整体验收",
                             evidence=["原交付现场验收记录"])["status"] == "recorded"
    assert reopen(task, "active", reason="发现原范围内遗漏，补齐后改走模型审查")["status"] == "reopened"
    revoked = (task / "reviews/acceptance.json").read_bytes()
    (root / "src/feature.py").write_text("def value():\n    return 2\n", encoding="utf-8")
    report_complete(task, "active")
    assert run_formal_review(task, "active")["verdict"] == "pass"
    assert not gate_review(task, read_readme(task)[0])
    module, archive = task.parents[1], task.parents[1] / "archive"
    assert finalize(task, "active", module, archive)["status"] == "archived"
    assert (archive / task.name / "reviews/acceptance.json").read_bytes() == revoked
    # Both retry entry points must use the new model evidence, not the revoked manual record.
    assert finalize(task, "active", module, archive)["status"] == "already_archived"
    assert finalize(archive / task.name, "archive", module, archive)["status"] == "already_archived"


@pytest.mark.parametrize("review_state,expected_problem", [
    ("missing", "formal.json"), ("fail", "未通过"), ("stale", "基线"), ("no_diff", "实现 diff"),
])
def test_revoked_acceptance_does_not_replace_model_evidence(code_task, review_state, expected_problem):
    from core.finalize import finalize, gate_review, reopen
    from core.review import record_acceptance

    task, root = code_task
    meta, body = read_readme(task)
    meta["review_base"] = git(root, "rev-parse", "HEAD")
    write_readme(task, meta, body)
    record_acceptance(task, "active", user_confirmation="原交付已整体验收", evidence=["原现场记录"])
    reopen(task, "active", reason="补齐遗漏")
    if review_state != "no_diff":
        (root / "src/feature.py").write_text("def value():\n    return 2\n", encoding="utf-8")
    if review_state == "fail":
        (task / "verification.md").unlink()  # The provider fixture returns fail without this evidence.
    if review_state != "missing":
        report_complete(task, "active")
        result = run_formal_review(task, "active")
        assert result["verdict"] == ("fail" if review_state == "fail" else "pass")
    if review_state == "stale":
        (root / "src/feature.py").write_text("def value():\n    return 3\n", encoding="utf-8")
    assert any(expected_problem in p for p in gate_review(task, read_readme(task)[0]))
    assert finalize(task, "active", task.parents[1], task.parents[1] / "archive")["status"] == "blocked"
