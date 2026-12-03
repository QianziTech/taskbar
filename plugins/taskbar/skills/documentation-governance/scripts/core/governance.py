"""任务级"其他几个东西落盘"：审查输入包、模块 README 口径、SOP/reference 提炼收据。

- prepare-review：为实质审查生成隔离的只读输入包（聚合不复制），并记录运行收据。
- sync-module-readme：终态任务归档后，把模块 README 口径切换到当前有效入口（不引用已归档任务）。
- refine 收据：SOP/reference 提炼动作在 `reviews/refinements.json` 留痕，供归档门禁确认应提炼项已处理。
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path

from .evidence import capture
from .harnesses import HARNESS_DIRS


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- 运行收据（Session→任务路径绑定，供 Hook 使用） ----
def binding_store(docs_root: Path) -> Path:
    return docs_root / ".governance" / "bindings"


def _binding_key(session_id: str, harness: str | None = None) -> str:
    """Stable, bounded and non-reversible filename for a Harness session."""
    value = json.dumps([harness, session_id]) if harness in HARNESS_DIRS else session_id
    return hashlib.sha256(value.encode("utf-8", "replace")).hexdigest()[:32]


def _binding_records(docs_root: Path, session_id: str, harness: str | None):
    path = binding_store(docs_root) / f"{_binding_key(session_id, harness)}.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(data, dict) or data.get("session_id") != session_id:
        return
    if harness in HARNESS_DIRS and data.get("harness") != harness:
        return
    yield path, data


def migrate_bindings(docs_root: Path, harness: str) -> int:
    """Upgrade known old receipts once during installation, not on every event."""
    migrated = 0
    for source in binding_store(docs_root).glob("*.json"):
        try:
            data = json.loads(source.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict) or data.get("harness") != harness:
            continue
        session = data.get("session_id")
        if not isinstance(session, str) or not session or not data.get("task_path"):
            continue
        old_names = (f"{_binding_key(session)}.json", re.sub(r"[^A-Za-z0-9_.-]", "_", session) + ".json")
        target = source.with_name(f"{_binding_key(session, harness)}.json")
        if source != target and source.name in old_names and not target.exists():
            source.rename(target)
            migrated += 1
    return migrated


def write_binding_receipt(
    docs_root: Path,
    session_id: str,
    task_rel: str,
    harness: str,
    *,
    turn_id: str | None = None,
    execution_source: dict | None = None,
) -> Path:
    """Write one session binding receipt atomically."""
    store = binding_store(docs_root)
    store.mkdir(parents=True, exist_ok=True)
    path = store / f"{_binding_key(session_id, harness)}.json"
    payload = {
        "protocol_version": "1",
        "session_id": session_id,
        "task_path": task_rel,
        "harness": harness,
        "turn_id": turn_id,
        "bound_at": _now(),
    }
    if execution_source is not None:
        payload["execution_source"] = execution_source
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)
    return path


def update_binding_receipt(docs_root: Path, session_id: str, updates: dict,
                           harness: str | None = None) -> Path | None:
    """Atomically update fields on an existing session binding receipt.

    Hook de-duplication metadata lives in the same receipt; this helper does
    not create a second receipt type or a cwd-derived identifier.
    """
    for path, data in _binding_records(docs_root, session_id, harness):
        data.update(updates)
        tmp = path.with_name(f".{path.name}.tmp")
        try:
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(path)
            return path
        finally:
            try:
                tmp.unlink()
            except OSError:
                pass
    return None


def read_binding(docs_root: Path, session_id: str, harness: str | None = None) -> dict | None:
    for _, data in _binding_records(docs_root, session_id, harness):
        return data
    return None


def clear_binding(docs_root: Path, session_id: str, harness: str | None = None) -> None:
    for path, _ in _binding_records(docs_root, session_id, harness):
        try:
            path.unlink()
        except OSError:
            pass


# ---- prepare-review：隔离只读输入包 ----
def prepare_review(task_dir: Path, docs_root: Path, run_id: str | None = None) -> Path:
    """Persist the exact bounded input used for either review depth."""
    import uuid
    from .lifecycle import atomic_write
    package = capture(task_dir)
    # Caller-supplied run IDs never become unchecked filesystem paths.
    stamp = run_id or uuid.uuid4().hex
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", stamp) or stamp in (".", ".."):
        from .paths import TaskError
        raise TaskError("run_id 只能包含文件名安全字符")
    out = task_dir / "reviews" / "input-packages" / f"{stamp}.json"
    atomic_write(out, json.dumps(package, ensure_ascii=False, indent=2) + "\n")
    return out


# ---- 模块 README 口径同步 ----
def sync_module_readme(module_dir: Path) -> dict:
    """修正确实已迁移的本地链接；不只给失效 active 链接追加“已归档”。

    只处理模块内 active → archive 的同名目录，保留标题/锚点；同名 active
    仍存在时不改，不重写远程 URL。先确认目标文件存在，再原子写入模块索引。
    """
    import re
    from urllib.parse import quote, unquote, urlsplit

    from .lifecycle import atomic_write
    from .paths import TaskError

    readme = module_dir / "README.md"
    if not readme.is_file():
        return {"changed": False, "note": f"模块缺少 README.md: {module_dir}"}
    text = readme.read_text(encoding="utf-8")
    active_dir = (module_dir / "active").resolve()
    archive_dir = (module_dir / "archive").resolve()
    migrated = []

    def rewrite(match):
        before, raw, after = match.groups()
        angle = raw.startswith("<") and raw.endswith(">")
        target = raw[1:-1] if angle else raw
        parsed = urlsplit(target)
        if parsed.scheme or parsed.netloc or not parsed.path:
            return match.group(0)
        decoded = unquote(parsed.path)
        resolved = (readme.parent / decoded).resolve()
        if not resolved.is_relative_to(active_dir):
            return match.group(0)
        relative = resolved.relative_to(active_dir)
        if not relative.parts or (active_dir / relative.parts[0]).exists():
            return match.group(0)
        archived_task = archive_dir / relative.parts[0]
        if not archived_task.is_dir():
            return match.group(0)
        destination = archive_dir / relative
        if not destination.exists():
            raise TaskError(f"已归档任务的链接目标不存在: {destination}")
        new_path = destination.relative_to(module_dir.resolve()).as_posix()
        if decoded.startswith("./"):
            new_path = "./" + new_path
        if "%" in parsed.path:
            new_path = quote(new_path, safe="/-._~")
        suffix = ("?" + parsed.query if parsed.query else "") + ("#" + parsed.fragment if parsed.fragment else "")
        new_target = new_path + suffix
        if angle:
            new_target = "<" + new_target + ">"
        migrated.append(new_path)
        return before + new_target + after

    # Includes Markdown inline/image links and reference definitions. Matching
    # only destinations avoids changing an external URL or a filename example.
    inline = re.compile(r"(!?\[[^\]]*\]\(\s*)(<[^>]+>|[^\s)]+)([^)]*\))")
    reference = re.compile(r"(\s*\[[^\]]+\]:\s*)(<[^>]+>|\S+)(.*)")
    lines = []
    for line in text.splitlines():
        count = len(migrated)
        is_reference = reference.fullmatch(line) is not None
        rewritten = inline.sub(rewrite, line)
        rewritten = reference.sub(rewrite, rewritten)
        if len(migrated) != count and not is_reference:
            if "当前任务" in rewritten and "active/" not in rewritten:
                rewritten = rewritten.replace("当前任务", "已归档任务")
            if "已归档" not in rewritten:
                rewritten += "（已归档）"
        lines.append(rewritten)
    if migrated:
        atomic_write(readme, "\n".join(lines) + "\n")
    return {
        "changed": bool(migrated),
        "note": "已同步归档链接" if migrated else "无需改动",
        "migrated_links": migrated,
    }


# ---- SOP/reference 提炼收据 ----
def record_refinements(task_dir: Path, moved: dict, note: str | None = None) -> Path:
    """记录从任务提炼到 SOP/reference 的动作（收据），供归档时核对。

    moved: {"SOP": ["path1"], "reference": ["path2"]}
    """
    from .lifecycle import effective_task_id, read_readme

    meta, _body = read_readme(task_dir)
    record: dict = {
        "protocol_version": "1",
        "task_id": effective_task_id(task_dir, meta),
        "refined_at": _now(),
        "moved": moved,
    }
    if note:
        record["note"] = note
    path = task_dir / "reviews" / "refinements.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)
    return path


