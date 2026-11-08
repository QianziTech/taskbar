"""路由、frontmatter 保真与归档索引回归，不依赖宿主/审查 Provider。"""
from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import quote

import pytest

from conftest import write_task
from core.followup import classify
from core.frontmatter import dumps_frontmatter, loads_frontmatter
from core.governance import sync_module_readme
from core.paths import TaskError


def _with_gaps(task: Path) -> None:
    reviews = task / "reviews"
    reviews.mkdir(exist_ok=True)
    (reviews / "formal.json").write_text(json.dumps({
        "verdict": "fail", "acceptance_gaps": [{"message": "库存导出缺少回归测试"}],
    }, ensure_ascii=False), encoding="utf-8")


def test_original_unfinished_work_does_not_become_new_scope(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-05-routing")
    result = classify(task, "active", "补充原计划里尚未完成的测试，不增加任何新需求")
    assert result["decision"] == "continue_current"
    assert result["scope_materials"]["README.md"][0]["content"] == "完成示例任务"


@pytest.mark.parametrize("request_text", ["另建一个无关的新需求", "新建一个后继任务"])
def test_explicit_new_task_wins_over_old_gaps(docs: Path, request_text: str) -> None:
    task = write_task(docs, "inventory", "2026-09-05-new-task", frontmatter={"state": "needs_work"})
    _with_gaps(task)
    result = classify(task, "active", request_text)
    assert result["decision"] == "create_successor_and_link"
    assert result["acceptance_gaps"] == ["库存导出缺少回归测试"]


def test_explicit_extension_wins_over_old_gaps(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-05-extension", frontmatter={"state": "needs_work"})
    _with_gaps(task)
    assert classify(task, "active", "新增导出接口", True)["decision"] == "create_successor_and_link"


@pytest.mark.parametrize("request_text", ["不增加任何新需求", "优化实现", "补充测试", "不要新建任务"])
def test_uncertain_requests_are_not_keyword_routed(docs: Path, request_text: str) -> None:
    task = write_task(docs, "inventory", "2026-09-05-uncertain")
    assert classify(task, "active", request_text)["decision"] == "needs_human"


def test_gaps_alone_do_not_classify_unrelated_request(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-05-unrelated", frontmatter={"state": "needs_work"})
    _with_gaps(task)
    assert classify(task, "active", "做一个监控仪表盘")["decision"] == "needs_human"
    assert classify(task, "active", "接着修")["decision"] == "continue_current"


def test_confirmed_scope_decision_can_override_advice(docs: Path) -> None:
    task = write_task(docs, "inventory", "2026-09-05-confirmation")
    result = classify(task, "active", "优化实现", confirmed_decision="continue_current", decision_reason="原计划明确包含本次性能指标")
    assert result["decision"] == "continue_current"
    assert result["reason"] == "原计划明确包含本次性能指标"
    with pytest.raises(TaskError, match="非法后继任务分类"):
        classify(task, "active", confirmed_decision="guess")


def test_relation_mapping_roundtrips_without_data_loss() -> None:
    original = """state: active
relation:
  type: follow_up
  predecessor: docs/inventory/archive/2026-08-20-old-task
  reason: post-delivery-optimization
predecessors: []
"""
    meta = loads_frontmatter(original)
    expected = {
        "type": "follow_up",
        "predecessor": "docs/inventory/archive/2026-08-20-old-task",
        "reason": "post-delivery-optimization",
    }
    assert meta["relation"] == expected
    assert meta["predecessors"] == []
    for _ in range(3):
        meta = loads_frontmatter(dumps_frontmatter(meta))
        assert meta["relation"] == expected
        assert meta["predecessors"] == []


def test_nested_lists_maps_and_scalar_types_roundtrip() -> None:
    meta = loads_frontmatter("""relations:
  - type: follow_up
    details:
      source: old-task
      labels: [original, 'new, scope']
  - type: related
    enabled: false
""")
    meta["empty"] = {}
    meta["typed_strings"] = ["false", "null", "123", " hello ", "line\nnext", "C:\\repo\\docs"]
    meta["values"] = [None, False, True, 3, 1.5]
    assert loads_frontmatter(dumps_frontmatter(meta)) == meta


def test_lifecycle_write_keeps_relation(docs: Path) -> None:
    from core.lifecycle import read_readme, set_state

    relation = {"type": "follow_up", "predecessor": "inventory/archive/2026-08-20-old", "reason": "new-scope"}
    task = write_task(docs, "inventory", "2026-09-05-relation", frontmatter={"state": "active", "relation": relation})
    set_state(task, "active", "implementation_reported")
    set_state(task, "active", "needs_work")
    assert read_readme(task)[0]["relation"] == relation


def test_unknown_yaml_is_not_silently_overwritten(docs: Path) -> None:
    from core.lifecycle import set_state

    task = write_task(docs, "inventory", "2026-09-05-unsupported")
    readme = task / "README.md"
    original = readme.read_text(encoding="utf-8").replace("state: active", "state: active\ncustom: &anchor value")
    readme.write_text(original, encoding="utf-8")
    with pytest.raises(TaskError, match="不支持"):
        set_state(task, "active", "implementation_reported")
    assert readme.read_text(encoding="utf-8") == original


def _archive_fixture(docs: Path, name: str = "2026-09-05-归档索引") -> tuple[Path, str]:
    module = docs / "inventory"
    target = module / "archive" / name
    target.mkdir()
    (target / "README.md").write_text("# 已归档\n", encoding="utf-8")
    (target / "verification.md").write_text("# 验证\n", encoding="utf-8")
    return module, name


def test_archive_sync_rewrites_destinations_and_preserves_title_fragment(docs: Path) -> None:
    module, name = _archive_fixture(docs)
    readme = module / "README.md"
    readme.write_text(f'# inventory\n\n- 当前任务：[库存修复](active/{name}/README.md#目标 "任务入口")\n', encoding="utf-8")
    result = sync_module_readme(module)
    text = readme.read_text(encoding="utf-8")
    assert result["changed"]
    assert f'archive/{name}/README.md#目标 "任务入口"' in text
    assert "active/" not in text
    assert "已归档任务" in text
    assert not sync_module_readme(module)["changed"]


def test_archive_sync_handles_encoded_paths_and_reference_links(docs: Path) -> None:
    module, name = _archive_fixture(docs)
    readme = module / "README.md"
    encoded = quote(name)
    readme.write_text(f'# inventory\n\n[记录][task]\n\n[task]: ./active/{encoded}/verification.md "验证"\n', encoding="utf-8")
    sync_module_readme(module)
    assert f'[task]: ./archive/{encoded}/verification.md "验证"\n' in readme.read_text(encoding="utf-8")


def test_archive_sync_leaves_external_and_still_active_paths(docs: Path) -> None:
    module, name = _archive_fixture(docs)
    current = module / "active" / name
    current.mkdir()
    readme = module / "README.md"
    original = f"# inventory\n\n[活动](active/{name}/README.md)\n[远程](https://example.test/active/{name}/README.md)\n"
    readme.write_text(original, encoding="utf-8")
    assert not sync_module_readme(module)["changed"]
    assert readme.read_text(encoding="utf-8") == original


def test_archive_sync_does_not_publish_missing_target(docs: Path) -> None:
    module, name = _archive_fixture(docs)
    readme = module / "README.md"
    original = f"# inventory\n\n[缺失](active/{name}/missing.md)\n"
    readme.write_text(original, encoding="utf-8")
    with pytest.raises(TaskError, match="链接目标不存在"):
        sync_module_readme(module)
    assert readme.read_text(encoding="utf-8") == original


