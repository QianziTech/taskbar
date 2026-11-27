"""pytest 共享夹具：把 scripts 加入 sys.path 并构造临时 docs 树。"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

SKILL_DIR = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = SKILL_DIR / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))


def readme_body(status: str = "进行中", goal: str = "完成示例任务") -> str:
    return (
        f"# 任务概要\n\n"
        f"> 状态：{status}\n\n"
        f"## 目标\n\n{goal}\n\n"
        f"## 依据\n\n- 依据：本夹具手工构造（不含可复核命令/输出/提交等记录）\n\n"
        f"## 当前结论\n\n- 已确认：示例结论（真实验证材料由各用例自行提供）\n\n"
        f"## 下一步\n\n- 完成最后一步\n"
    )


_NO_FRONT = object()


def write_task(
    docs: Path,
    module: str,
    name: str,
    *,
    body_status: str = "进行中",
    frontmatter: dict | None = _NO_FRONT,
    extra_files: dict[str, str] | None = None,
) -> Path:
    """在 docs/<module>/active/<name> 下创建任务 README。

    frontmatter: 传 dict 使用之；传 None 表示无 frontmatter（旧任务）；缺省使用默认 active。
    """
    task = docs / module / "active" / name
    task.mkdir(parents=True, exist_ok=True)
    body = readme_body(body_status)
    if frontmatter is _NO_FRONT:
        frontmatter = {"state": "active", "complexity": "simple",
                       "review_policy": "substantive-on-complex"}
    text = body
    if frontmatter:
        frontmatter = dict(frontmatter)
        frontmatter.setdefault("review_scope", [])  # Default review input; the task goal remains independent.
        from core.lifecycle import render_frontmatter

        text = render_frontmatter(frontmatter) + "\n" + body
    (task / "README.md").write_text(text, encoding="utf-8")
    for fname, content in (extra_files or {}).items():
        (task / fname).write_text(content, encoding="utf-8")
    return task


def write_module(docs: Path, module: str) -> None:
    m = docs / module
    for area in ("active", "SOP", "reference", "archive"):
        (m / area).mkdir(parents=True, exist_ok=True)
    (m / "README.md").write_text(f"# {module}\n\n当前摘要。\n", encoding="utf-8")


def make_docs(tmp_path: Path) -> Path:
    docs = tmp_path / "docs"
    write_module(docs, "inventory")
    write_module(docs, "wf")
    return docs


VERIFICATION_OK = """# 验证记录

## 结果
全部通过（3/3 用例）。

## 命令与输出摘要
python -m pytest tests/test_x.py -q -> 3 passed

## 代码与提交依据
repo@abc1234: src/feature.py

## 页面/运行/批准证据
运行收据 run-001.json；验收人 Q。

## 未完成项与残余风险
无。
"""


@pytest.fixture
def docs(tmp_path: Path) -> Path:
    return make_docs(tmp_path)


@pytest.fixture(autouse=True)
def reviewer_stub(monkeypatch):
    """Lifecycle tests use an explicit provider stub, never a production fallback.

    Missing verification returns a scripted fail; this is NOT a semantic model
    benchmark. Native runner transport/invalid outputs are tested separately.
    """
    calls = []
    def assess(task_dir, package, kind, *, harness=None):
        calls.append((task_dir, package, kind))
        has_evidence = "task:verification.md" in package["sources"]
        verdict = "pass" if has_evidence else "fail"
        reference = (next((k for k, v in package["sources"].items()
                           if k.startswith("source:") and "text" in v), "task:verification.md")
                     if has_evidence else "task:README.md")
        if has_evidence and package["sources"].get("changes:diff", {}).get("text", "").strip():
            reference = "changes:diff"
        return {
            "verdict": verdict,
            "criteria": [{"requirement": "fixture acceptance", "verdict": verdict,
                          "evidence": [reference], "reason": "scripted provider outcome"}],
            "acceptance_gaps": [] if has_evidence else ["fixture 缺少验证依据"],
            "followup_candidates": [],
        }, {"harness": "test-provider", "model": "fixture-model"}
    monkeypatch.setattr("core.provider.assess", assess)
    return calls
