"""Independent docs Git repository and sibling implementation repositories."""
import pytest

from conftest import VERIFICATION_OK, write_task
from core.evidence import capture
from core.finalize import _archive_basis, finalize
from core.lifecycle import read_readme, write_readme
from core.paths import TaskError
from core.review import make_result, same_baseline
from core.tasks import report_complete
from core.formal import apply_formal_result
from test_implementation_review import git


@pytest.fixture
def multi_task(docs):
    git(docs, "init", "-q")
    repositories = []
    for name in ("app-a", "app-b"):
        repo = docs.parent / name
        (repo / "src").mkdir(parents=True)
        (repo / "src/feature.py").write_text("value = 1\n", encoding="utf-8")
        git(repo, "init", "-q")
        git(repo, "add", ".")
        git(repo, "commit", "-qm", "initial")
        repositories.append({"path": name, "scope": ["src"], "base": git(repo, "rev-parse", "HEAD")})
        (repo / "src/feature.py").write_text("value = 2\n", encoding="utf-8")
    task = write_task(docs, "inventory", "2026-09-29-multi",
                      frontmatter={"state": "active", "review_repositories": repositories},
                      extra_files={"verification.md": VERIFICATION_OK})
    git(docs, "add", ".")
    git(docs, "commit", "-qm", "documents")
    return task, docs.parent


def result(package, refs):
    return make_result(package, "formal", {
        "verdict": "pass", "acceptance_gaps": [], "followup_candidates": [],
        "criteria": [{"requirement": "two implementations meet acceptance", "verdict": "pass",
                      "evidence": refs, "reason": "controlled fixture"}]},
        {"harness": "fixture", "model": "fixture-model", "run_id": "test"})


def test_independent_docs_collects_distinct_sources_and_bases(multi_task):
    task, workspace = multi_task
    (workspace / "app-a/src/new.py").write_text("added = True\n", encoding="utf-8")
    package = capture(task)
    for name in ("app-a", "app-b"):
        assert package["sources"][f"source:{name}/src/feature.py"]["text"] == "value = 2\n"
        assert "+value = 2" in package["sources"][f"changes:diff:{name}"]["text"]
    assert "+added = True" in package["sources"]["changes:diff:app-a"]["text"]
    assert [r["base_commit"] for r in package["repositories"]] == [
        git(workspace / name, "rev-parse", "HEAD") for name in ("app-a", "app-b")]
    before = package["reviewed_baseline"]
    (workspace / "app-a/irrelevant.py").write_text("other = 1", encoding="utf-8")
    assert same_baseline(before, capture(task)["reviewed_baseline"])
    (workspace / "app-b/src/feature.py").write_text("value = 3\n", encoding="utf-8")
    assert not same_baseline(before, capture(task)["reviewed_baseline"])


def test_multi_pass_and_archive_require_all_changed_repository_evidence(multi_task):
    task, _ = multi_task
    package = capture(task)
    with pytest.raises(TaskError, match="app-b"):
        result(package, ["changes:diff:app-a"])
    partial = result(package, ["changes:diff:app-a", "source:app-b/src/feature.py"])
    assert "app-b" in _archive_basis(package, partial, None)[0]
    complete = result(package, ["changes:diff:app-a", "changes:diff:app-b"])
    assert _archive_basis(package, complete, None) == []
    report_complete(task, "active")
    assert apply_formal_result(task, "active", complete)["verdict"] == "pass"
    outcome = finalize(task, "active", task.parents[1], task.parents[1] / "archive")
    assert outcome["status"] == "archived", outcome


def test_single_external_repository_and_read_only_dependency(multi_task):
    task, workspace = multi_task
    git(workspace / "app-b", "checkout", "--", "src/feature.py")
    meta, body = read_readme(task)
    meta["review_repositories"][1].pop("base")
    write_readme(task, meta, body)
    package = capture(task)
    formal = result(package, ["changes:diff:app-a", "source:app-b/src/feature.py"])
    assert _archive_basis(package, formal, None) == []
    meta["review_repositories"] = meta["review_repositories"][:1]
    write_readme(task, meta, body)
    assert capture(task)["scope"] == ["app-a/src"]


def test_linked_material_in_declared_repository(multi_task):
    task, workspace = multi_task
    (workspace / "app-a/evidence.txt").write_text("actual evidence", encoding="utf-8")
    verification = task / "verification.md"
    verification.write_text(VERIFICATION_OK + "\n[evidence](../../../../app-a/evidence.txt)\n", encoding="utf-8")
    assert "source:app-a/evidence.txt" in capture(task)["sources"]


@pytest.mark.parametrize("change", ["outside", "wrong-base", "mixed", "duplicate"])
def test_invalid_repository_declarations(multi_task, change):
    task, workspace = multi_task
    meta, body = read_readme(task)
    if change == "outside":
        meta["review_repositories"][0]["path"] = "../outside"
    elif change == "wrong-base":
        meta["review_repositories"][0]["base"] = git(workspace / "docs", "rev-parse", "HEAD")
    elif change == "mixed":
        meta["review_scope"] = ["src"]
    else:
        meta["review_repositories"].append(meta["review_repositories"][0])
    write_readme(task, meta, body)
    with pytest.raises(TaskError):
        capture(task)
