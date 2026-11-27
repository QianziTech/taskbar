"""归档门禁、事务化 Finalizer 与任务级文件锁。

事务语义（A5/A6）：门禁与锁内复核通过后，任务目录先以唯一临时名
从 active/ 移出，在临时目录写终态 README，再 rename 到 archive/，最后同步模块
README。任一步失败都尽力恢复 active；恢复不完整时保留副本并返回
``recovery_required``，不删除唯一副本。cancel/supersede 的终态化仍发生在
active/，但不参与归档移动的原子链。
"""
from __future__ import annotations

import errno
import json
import os
import re
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .lifecycle import (
    ARCHIVEABLE,
    atomic_write,
    current_state,
    need_substantive,
    read_readme,
    set_body_status,
    set_state,
    write_readme,
)
from .paths import TaskError

# 归档门禁只接受 pass；needs_human/error 不视为合格
GATE_VERDICT_OK = "pass"

class _ReviewError(Exception):
    pass


def _validate_review(data: dict, *, allow_legacy: bool = False) -> None:
    from .review import validate_result
    errors = validate_result(data, allow_legacy=allow_legacy)
    if errors:
        raise _ReviewError("; ".join(errors))


def _load_json(path: Path) -> dict | None:
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (json.JSONDecodeError, OSError):
        return None


def _utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


def _readme_final(task_dir: Path) -> bool:
    """README 是否已写明终态说明（归档说明/终态正文）。"""
    try:
        _meta, body = read_readme(task_dir)
    except (TaskError, OSError, UnicodeError):
        return False
    import re

    if re.search(r"(?m)^#{1,6}\s*归档说明\s*$", body):
        return True
    # Do not treat an incidental sentence such as “已完成排查” as an archive
    # marker; require a dedicated human-readable status line.
    return re.search(r"(?m)^\s*[->*]?\s*状态\s*[：:]\s*(?:已完成|已取消|已替代)\s*$", body) is not None


def _verify_bound(review: dict, task_dir: Path, kind: str, package: dict) -> list[str]:
    from .review import same_baseline, validate_evidence
    errors = []
    if review.get("task_id") != package["task_id"] or review.get("review_kind") != kind:
        errors.append(f"{kind} 审查任务/类型不匹配")
    if not same_baseline(review.get("reviewed_baseline"), package["reviewed_baseline"]):
        errors.append(f"{kind} 审查基线已变化或是旧版记录，需要重新审查")
    elif review.get("reviewer", {}).get("model") != "manual":
        errors.extend(validate_evidence(review, package))
    return errors


def _verify_refinements(task_dir: Path) -> list[str]:
    """Validate the required refinement receipt without inventing refinements."""
    path = task_dir / "reviews" / "refinements.json"
    if not path.exists():
        return []  # No separate no-op receipt is required. Actual deliverables remain acceptance criteria.
    data = _load_json(path)
    if data is None:
        return ["reviews/refinements.json 不是合法 JSON 对象"]
    try:
        meta, _body = read_readme(task_dir)
    except (TaskError, OSError, UnicodeError):
        meta = {}
    from .lifecycle import effective_task_id

    receipt_task_id = data.get("task_id")
    raw_task_id = meta.get("task_id")
    if raw_task_id is not None and (not isinstance(raw_task_id, str) or not raw_task_id.strip()):
        return ["任务 frontmatter task_id 非法"]
    expected_task_id = raw_task_id.strip() if isinstance(raw_task_id, str) else effective_task_id(task_dir, meta)
    if receipt_task_id != expected_task_id:
        suffix = "任务 frontmatter" if meta.get("task_id") else "任务路径派生 ID"
        return [f"refinements.json 的 task_id 与{suffix}不一致或缺失"]
    moved = data.get("moved")
    if not isinstance(moved, dict):
        return ["refinements.json 缺少 moved 对象（无提炼请记录空对象）"]
    problems: list[str] = []
    module_dir = task_dir.parent.parent
    docs_root = module_dir.parent.resolve()
    module_root = module_dir.resolve()
    for bucket in ("SOP", "reference"):
        values = moved.get(bucket, [])
        if not isinstance(values, list):
            problems.append(f"refinements.json moved.{bucket} 必须是数组")
            continue
        for raw in values:
            if not isinstance(raw, str) or not raw.strip():
                problems.append(f"refinements.json moved.{bucket} 含空路径")
                continue
            candidate = Path(raw)
            if candidate.is_absolute():
                trials = [candidate]
            else:
                # Accept module-relative (SOP/foo), docs-relative
                # (module/SOP/foo), and explicit docs-root-relative
                # (docs/module/SOP/foo) spellings.  All must resolve into
                # this task's module and the declared bucket.
                trials = [
                    module_root / candidate,
                    docs_root / candidate,
                    docs_root.parent / candidate,
                ]
            resolved = None
            for trial in trials:
                try:
                    trial = trial.resolve()
                    if not trial.is_relative_to(docs_root):
                        continue
                    rel_module = trial.relative_to(module_root)
                    if rel_module.parts and rel_module.parts[0].lower() == bucket.lower():
                        resolved = trial
                        break
                except (OSError, ValueError):
                    continue
            if resolved is None:
                problems.append(f"refinements.json 路径不在本模块 {bucket}/ 下: {raw}")
            elif not resolved.exists():
                problems.append(f"refinements.json 引用不存在: {raw}")
    return problems


def _doc_deliverable_problems(task_dir: Path, body: str) -> list[str]:
    """文档型交付的材料完整性；用户确认由 acceptance 或 --user-request 提供。

    A documentation package has no implementation diff to review, so the gate
    checks that the deliverable itself is complete instead of demanding a diff
    that can never exist.
    """
    problems: list[str] = []
    for section in ("## 目标", "## 依据"):
        if section not in body:
            problems.append(f"文档型任务材料不完整：README 缺少 {section}")
    if "## 当前结论" not in body and "## 归档说明" not in body:
        problems.append("文档型任务材料不完整：README 缺少 当前结论/归档说明")
    if not ((task_dir / "verification.md").is_file() or (task_dir / "decisions.md").is_file()):
        problems.append("文档型任务材料不完整：需要 verification.md 或 decisions.md 记录核对结论")
    from .formal import _check_links

    link_issues: list = []
    _check_links(task_dir, link_issues)
    broken = sorted({issue.message for issue in link_issues})
    if broken:
        problems.append("文档型任务存在无效链接：" + "; ".join(broken))
    return problems


def _archive_basis(package: dict, formal: dict | None, user_request: str | None) -> list[str]:
    """A document review alone does not authorize closing the task package."""
    if user_request is not None:
        if isinstance(user_request, str) and user_request.strip():
            return []
        return ["用户归档要求不能为空；仅可传入用户明确要求归档该任务的原话"]
    if not package.get("scope"):
        # 文档型交付没有实现 diff；材料完整性与用户确认由 gate_review 的文档分支判定。
        return []
    repositories = package.get("repositories", [])
    if repositories:
        references = {ref.partition("#L")[0] for ref in (formal or {}).get("evidence", [])}
        missing = []
        reviewed_change = False
        for repo in repositories:
            patch = package["sources"].get(repo["diff_key"], {}).get("text", "")
            if re.search(r"(?m)^@@ .* @@", patch):
                if repo["diff_key"] not in references:
                    missing.append(repo["path"])
                else:
                    reviewed_change = True
        if missing:
            return ["缺少已审查的任务实现 diff（仓库: " + ", ".join(missing) + "）；格式审查须逐项引用实际变更，保留 active"]
        if not reviewed_change:
            return ["缺少已审查的任务实现 diff；为实施仓库提供明确 base，文档或阶段验收通过不足以归档，保留 active"]
        return []
    patch = package["sources"].get("changes:diff", {}).get("text", "")
    references = (formal or {}).get("evidence", [])
    reviewed_diff = any(ref.partition("#L")[0] == "changes:diff" for ref in references)
    if package["scope"] and re.search(r"(?m)^@@ .* @@", patch) and reviewed_diff:
        return []
    return ["缺少已审查的任务实现 diff；文档或阶段验收通过不足以归档，保留 active。"
            "使用明确 review_base 提供实现变更；若用户已明确要求归档，"
            "可在 finalize --user-request 中传入用户原话，不得自行推导授权。"]


def gate_review(task_dir: Path, meta: dict, *, user_request: str | None = None) -> list[str]:
    """返回未满足的门禁原因列表（空 = 通过）。canceled/superseded 跳过审查门禁。"""
    problems: list[str] = []
    state = meta.get("state")
    if state in ("canceled", "superseded"):
        if not _readme_final(task_dir):
            problems.append("README 缺少终态说明（归档说明/状态）")
        problems.extend(_verify_refinements(task_dir))
        return problems

    from .evidence import capture
    # review_scope: [] 且未声明实现仓库 = 以文档为交付物；没有可审查的实现 diff。
    doc_only = meta.get("review_scope") == [] and not meta.get("review_repositories")
    acceptance_path = task_dir / "reviews" / "acceptance.json"
    if acceptance_path.exists():
        from .review import validate_acceptance
        acceptance = _load_json(acceptance_path)
        if acceptance is None:
            return ["reviews/acceptance.json 不是合法 JSON 对象"]
        problems.extend(validate_acceptance(acceptance))
        if not problems:
            try:
                package = capture(task_dir, acceptance_only=True)
                problems.extend(_verify_bound(acceptance, task_dir, "substantive", package))
            except (TaskError, OSError, UnicodeError) as exc:
                problems.append(f"无法核验现场验收任务材料: {exc}")
        if not problems and doc_only:
            try:
                problems.extend(_doc_deliverable_problems(task_dir, read_readme(task_dir)[1]))
            except (TaskError, OSError, UnicodeError) as exc:
                problems.append(f"无法读取文档型任务材料: {exc}")
        problems.extend(_verify_refinements(task_dir))
        return problems
    if doc_only:
        try:
            body = read_readme(task_dir)[1]
            package = capture(task_dir)
        except (TaskError, OSError, UnicodeError) as exc:
            return [f"无法读取文档型任务材料: {exc}"]
        problems.extend(_doc_deliverable_problems(task_dir, body))
        # 已有模型记录就要自洽；格式审查不是文档型的必要条件，但存在时不能是失败或过期记录。
        formal_ok = False
        formal = _load_json(task_dir / "reviews" / "formal.json")
        if formal is not None:
            try:
                _validate_review(formal, allow_legacy=True)
            except _ReviewError as exc:
                problems.append(f"格式审查记录不合法: {exc}")
            else:
                if formal.get("verdict") != GATE_VERDICT_OK:
                    problems.append(f"格式审查未通过: {formal.get('verdict')}；请返工或重审后再归档")
                else:
                    bound = _verify_bound(formal, task_dir, "formal", package)
                    problems.extend(bound)
                    formal_ok = not bound
        has_request = isinstance(user_request, str) and bool(user_request.strip())
        if user_request is not None and not has_request:
            problems.append("用户归档要求不能为空；仅可传入用户明确要求归档该任务的原话")
        if not has_request:
            problems.append(
                "文档型任务需要用户确认：先 docgov record-acceptance --task <任务> "
                "--user-confirmation \"<用户原话>\" --evidence \"<核对依据>\" 再 finalize；"
                "或用 finalize --user-request 传入用户原话")
        elif not formal_ok:
            problems.append(
                "文档型任务用 --user-request 归档仍需当前基线有效的格式审查（reviews/formal.json）；"
                "没有格式审查时请用 docgov record-acceptance 记录用户确认")
        problems.extend(_verify_refinements(task_dir))
        return problems
    try:
        package = capture(task_dir)  # One snapshot shared by both review checks.
    except (TaskError, OSError, UnicodeError) as exc:
        return [f"无法读取任务审查快照: {exc}"]
    formal = _load_json(task_dir / "reviews" / "formal.json")
    if formal is None:
        problems.append("缺少 reviews/formal.json（先运行 docgov formal-review）")
    else:
        try:
            _validate_review(formal)
        except _ReviewError as exc:
            problems.append(f"格式审查记录不合法: {exc}")
            formal = None
        else:
            if formal["verdict"] != GATE_VERDICT_OK:
                problems.append(f"格式审查未通过: {formal['verdict']}")
            else:
                problems.extend(_verify_bound(formal, task_dir, "formal", package))

    problems.extend(_archive_basis(package, formal, user_request))
    complexity = meta.get("complexity") or "simple"
    policy = meta.get("review_policy") or "advisory"
    if need_substantive(complexity, policy):
        sub = _load_json(task_dir / "reviews" / "substantive.json")
        if sub is None:
            problems.append("任务策略要求实质审查，缺少 reviews/substantive.json")
        else:
            try:
                _validate_review(sub)
            except _ReviewError as exc:
                problems.append(f"实质审查记录不合法: {exc}")
            else:
                if sub["verdict"] != GATE_VERDICT_OK:
                    problems.append(f"实质审查未通过: {sub['verdict']}")
                else:
                    problems.extend(_verify_bound(sub, task_dir, "substantive", package))
    # Re-run cheap deterministic checks immediately before moving the directory;
    # the review file alone is not a substitute for the final gate.
    try:
        from .formal import formal_checks

        current_meta, body = read_readme(task_dir)
        for issue in formal_checks(task_dir, current_meta, body):
            if issue.kind == "error":
                problems.append(f"归档前形式校验未通过: {issue.message}")
    except (TaskError, OSError, UnicodeError) as exc:
        problems.append(f"归档前形式校验失败: {exc}")
    problems.extend(_verify_refinements(task_dir))
    return problems


# ---- 任务级文件锁 ----
class TaskLock:
    """基于 O_EXCL 创建的任务级独占锁（跨进程/跨 Harness）。

    锁文件放在 **active 的兄弟目录**（`<module>/.governance/locks/<task>.lock`），
    而不是任务目录内部——这样锁不会随任务目录一起被 rename 移入 archive，
    也不干扰对任务目录本身的文件系统重命名（Windows 上对目录内开放句柄/子项
    rename 可能因锁句柄被拒）。
    锁内容包含 owner token；释放时只删除 token 仍匹配的锁。超过 TTL
    的崩溃残留先原子改名再接管，避免旧持有者误删新锁。用 with 块持锁。
    """

    def __init__(self, task_dir: Path, ttl_seconds: int = 3600):
        lock_dir = task_dir.parent.parent / ".governance" / "locks"
        self.path = lock_dir / f"{task_dir.name}.lock"
        self.ttl = ttl_seconds
        self._fd: int | None = None
        self._token = f"{os.getpid()}-{uuid.uuid4().hex}"

    def acquire(self) -> None:
        import time

        self.path.parent.mkdir(parents=True, exist_ok=True)
        deadline = time.time() + 5  # 非 stale 持锁最多等 5s
        while True:
            try:
                self._fd = os.open(
                    self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY
                )
                payload = json.dumps({
                    "pid": os.getpid(),
                    "token": self._token,
                    "created_at": _utcnow(),
                }, ensure_ascii=False).encode("utf-8")
                os.write(self._fd, payload)
                os.fsync(self._fd)
                return
            except OSError as exc:
                if self._fd is not None:
                    try:
                        os.close(self._fd)
                    except OSError:
                        pass
                    self._fd = None
                if exc.errno not in (errno.EEXIST,):
                    # If creation succeeded but writing/fsync failed, remove
                    # only the partial lock carrying our token.
                    try:
                        data = json.loads(self.path.read_text(encoding="utf-8"))
                        if data.get("token") == self._token:
                            self.path.unlink()
                    except (OSError, ValueError, TypeError, json.JSONDecodeError):
                        pass
                    raise
                if self._stale():
                    # Windows 对打开句柄的锁无法 unlink/rename；只有持有者释放后
                    # 文件才会可删。因此 stale 抢占只对"崩溃残留"（无进程句柄）有效：
                    # 尽力 unlink，成功即可接管；失败说明锁仍被真实进程持有，
                    # 视为正常互斥，继续等待。
                    stale = self.path.with_name(f".{self.path.name}.stale-{uuid.uuid4().hex}")
                    try:
                        os.replace(self.path, stale)
                        try:
                            stale.unlink()
                        except OSError:
                            pass
                        continue  # 接管成功
                    except OSError:
                        pass
                if time.time() > deadline:
                    raise TaskError(f"无法获取任务锁（可能被其他进程持有）: {self.path}")
                time.sleep(0.05)

    def _stale(self) -> bool:
        try:
            age = datetime.now(timezone.utc).timestamp() - self.path.stat().st_mtime
            if age <= max(self.ttl, 1):
                return False
            try:
                data = json.loads(self.path.read_text(encoding="utf-8"))
                pid = int(data.get("pid", 0))
            except (OSError, ValueError, TypeError, json.JSONDecodeError):
                return True
            if pid <= 0:
                return True
            try:
                os.kill(pid, 0)
            except OSError:
                return True
            return False
        except OSError:
            return False

    def release(self) -> None:
        if self._fd is not None:
            try:
                os.close(self._fd)
            except OSError:
                pass
            self._fd = None
        # Delete only our own lock. A stale takeover may have installed a new
        # owner at the same path while this process was unwinding.
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            if data.get("token") != self._token:
                return
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            return
        try:
            self.path.unlink()
        except OSError:
            pass

    def __enter__(self) -> "TaskLock":
        self.acquire()
        return self

    def __exit__(self, *exc) -> None:
        self.release()


def _archive_temp(target_dir: Path, task_name: str) -> Path:
    """Return a unique sibling directory used for a same-volume rename."""
    target_dir.parent.mkdir(parents=True, exist_ok=True)
    for _ in range(10):
        candidate = target_dir.parent / f".docgov-arch-{task_name}-{os.getpid()}-{uuid.uuid4().hex[:8]}"
        if not candidate.exists():
            return candidate
    raise TaskError(f"无法创建归档临时路径: {target_dir}")


def _restore_bytes(path: Path, data: bytes | None) -> None:
    """Restore a file atomically; ``None`` means it should not exist."""
    if data is None:
        try:
            path.unlink()
        except FileNotFoundError:
            return
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".docgov-restore-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, path)
    finally:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass


def _finalize_stamp(state: str) -> str:
    return f"## 归档说明\n\n- 归档日期：{_utcnow()[:10]}\n- 状态：{state}\n"


def _target_readme_final(archive_task: Path, state: str) -> None:
    """在归档目标目录写入终态 README（archived + 归档说明）。"""
    import re

    meta, body = read_readme(archive_task)
    human_state = {
        "accepted": "已完成",
        "canceled": "已取消",
        "superseded": "已替代",
        "archived": "已完成",
    }.get(state, "已完成")
    body = set_body_status(body, human_state)
    if re.search(r"(?m)^#{1,6}\s*归档说明\s*$", body) is None:
        body = body.rstrip() + "\n\n" + _finalize_stamp(state) + "\n"
    meta = dict(meta)
    meta.update({"state": "archived", "archived_on": _utcnow()[:10]})
    write_readme(archive_task, meta, body)


def _verify_archive_target(target: Path, module_dir: Path) -> dict:
    """Repair/verify an archive target left by an interrupted finalize."""
    try:
        meta, _body = read_readme(target)
    except Exception as exc:
        return {"status": "recovery_required", "message": f"archive 目标缺少可读 README: {exc}", "target": str(target)}
    task_id = meta.get("task_id")
    if task_id is not None and (not isinstance(task_id, str) or not task_id.strip()):
        return {
            "status": "recovery_required",
            "message": f"archive 目标 task_id 非法: {target}",
            "target": str(target),
        }
    state = meta.get("state")
    if state is not None and state not in {"archived", "accepted", "canceled", "superseded"}:
        return {
            "status": "recovery_required",
            "message": f"archive 目标状态不是可归档终态: {state}",
            "target": str(target),
        }
    from .lifecycle import effective_task_id

    expected_task_id = task_id.strip() if isinstance(task_id, str) and task_id.strip() else effective_task_id(target, meta)
    review_records: dict[str, dict | None] = {}
    for review_name in ("formal.json", "substantive.json", "acceptance.json"):
        review = _load_json(target / "reviews" / review_name)
        review_records[review_name] = review
        if review is not None and review.get("task_id") != expected_task_id:
            return {
                "status": "recovery_required",
                "message": f"archive 目标 {review_name} 的 task_id 与任务不一致或缺失",
                "target": str(target),
            }
    # A target produced from an accepted task must retain valid passing review
    # records.  Canceled/superseded tasks intentionally bypass review gates,
    # but any review files they do contain still need not be trusted as proof
    # of acceptance.  This prevents a partially copied archive from being
    # reported as already complete merely because its README looks terminal.
    bypass_review = state in {"canceled", "superseded"} or any(
        meta.get(field)
        for field in ("canceled_on", "cancel_reason", "superseded_on", "superseded_by")
    )
    acceptance_path = target / "reviews" / "acceptance.json"
    if not bypass_review and acceptance_path.exists():
        from .review import validate_acceptance
        acceptance = review_records["acceptance.json"]
        problems = validate_acceptance(acceptance) if acceptance is not None else ["现场验收记录不是合法 JSON 对象"]
        if problems:
            return {"status": "recovery_required", "message": "; ".join(problems), "target": str(target)}
    elif not bypass_review:
        formal = review_records["formal.json"]
        if formal is None:
            return {
                "status": "recovery_required",
                "message": "archive 目标缺少格式审查记录",
                "target": str(target),
            }
        try:
            _validate_review(formal, allow_legacy=state == "archived")
        except _ReviewError as exc:
            return {
                "status": "recovery_required",
                "message": f"archive 目标格式审查记录不合法: {exc}",
                "target": str(target),
            }
        if formal.get("verdict") != GATE_VERDICT_OK:
            return {
                "status": "recovery_required",
                "message": f"archive 目标格式审查未通过: {formal.get('verdict')}",
                "target": str(target),
            }
        if need_substantive(
            meta.get("complexity") or "simple",
            meta.get("review_policy") or "advisory",
        ):
            substantive = review_records["substantive.json"]
            if substantive is None:
                return {
                    "status": "recovery_required",
                    "message": "archive 目标缺少策略要求的实质审查记录",
                    "target": str(target),
                }
            try:
                _validate_review(substantive, allow_legacy=state == "archived")
            except _ReviewError as exc:
                return {
                    "status": "recovery_required",
                    "message": f"archive 目标实质审查记录不合法: {exc}",
                    "target": str(target),
                }
            if substantive.get("verdict") != GATE_VERDICT_OK:
                return {
                    "status": "recovery_required",
                    "message": f"archive 目标实质审查未通过: {substantive.get('verdict')}",
                    "target": str(target),
                }
    refinement_problems = _verify_refinements(target)
    if refinement_problems:
        return {"status": "recovery_required", "message": "归档目标提炼收据校验失败: " + "; ".join(refinement_problems), "target": str(target)}
    if state != "archived":
        problems = gate_review(target, meta)
        if problems:
            return {"status": "recovery_required", "message": "中断归档需重新验收: " + "; ".join(problems), "target": str(target)}
    try:
        if meta.get("state") != "archived" or not _readme_final(target):
            _target_readme_final(target, state or "accepted")
        readme = module_dir / "README.md"
        if not readme.is_file():
            return {"status": "recovery_required", "message": f"模块缺少 README.md: {module_dir}", "target": str(target)}
        from .governance import sync_module_readme

        sync = sync_module_readme(module_dir)
        if sync.get("note", "").startswith("模块缺少"):
            return {"status": "recovery_required", "message": sync["note"], "target": str(target)}
        refinement_problems = _verify_refinements(target)
        if refinement_problems:
            return {
                "status": "recovery_required",
                "message": "归档目标提炼收据校验失败:\n- " + "\n- ".join(refinement_problems),
                "target": str(target),
            }
    except Exception as exc:
        return {"status": "recovery_required", "message": f"归档恢复失败: {exc}", "target": str(target)}
    return {"status": "already_archived", "message": f"任务已在 archive/: {target}", "target": str(target)}


def _recover_missing_active(task_dir: Path, target: Path, archive_dir: Path, module_dir: Path) -> dict | None:
    """Recover a moved task while holding the same task lock used by finalize.

    ``None`` means another process restored ``active`` while we waited; the
    caller should continue through the normal active-path gates.
    """
    with TaskLock(task_dir):
        if task_dir.exists():
            return None
        temps = sorted(archive_dir.glob(f".docgov-arch-{task_dir.name}-*")) if archive_dir.is_dir() else []
        if target.exists():
            if temps:
                return {
                    "status": "recovery_required",
                    "message": "同时发现 archive 目标和归档临时目录，无法猜测应保留哪份副本",
                    "target": str(target),
                }
            return _verify_archive_target(target, module_dir)
        if len(temps) == 1 and temps[0].is_dir():
            # A staged directory is not a committed archive. Restore its real
            # task path and re-enter normal gates, never promote a stale pass
            # merely because the staging name looks familiar.
            try:
                task_dir.parent.mkdir(parents=True, exist_ok=True)
                temps[0].rename(task_dir)
                meta, body = read_readme(task_dir)
                if meta.get("state") == "archived":
                    state = "canceled" if meta.get("canceled_on") else "superseded" if meta.get("superseded_on") else "accepted"
                    meta["state"] = state
                    meta.pop("archived_on", None)
                    write_readme(task_dir, meta, body)
            except Exception as exc:
                return {"status": "recovery_required", "message": f"无法恢复归档临时目录: {exc}",
                        "target": str(task_dir if task_dir.exists() else temps[0])}
            return None
        if len(temps) > 1:
            return {
                "status": "recovery_required",
                "message": f"发现多个归档临时目录，无法猜测: {temps}",
            }
        return {
            "status": "recovery_required",
            "message": f"任务目录不存在且没有可恢复副本: {task_dir}",
        }


def finalize(task_dir: Path, area: str, module_dir: Path, archive_dir: Path,
             *, user_request: str | None = None) -> dict:
    """Run gates and archive one task with a narrow, recoverable rename chain."""
    if area == "archive":
        # Archive repair/verification mutates the terminal README and module
        # index, so it shares the same task lock as the active-path finalize.
        with TaskLock(task_dir):
            # A surviving transaction temporary beside an archive target is
            # an unresolved duplicate, not evidence that the target is safe
            # to accept.  Keep both copies and require explicit recovery.
            temps = sorted(task_dir.parent.glob(f".docgov-arch-{task_dir.name}-*"))
            if temps:
                return {
                    "status": "recovery_required",
                    "message": "archive 目标旁仍有归档临时目录，无法确认副本已完整收尾",
                    "target": str(task_dir),
                }
            return _verify_archive_target(task_dir, module_dir)
    target = archive_dir / task_dir.name
    temps = sorted(archive_dir.glob(f".docgov-arch-{task_dir.name}-*")) if archive_dir.is_dir() else []
    if task_dir.exists() and temps:
        return {
            "status": "recovery_required",
            "message": "同时发现 active 任务和归档临时目录，无法安全猜测副本归属",
            "target": str(temps[0]),
        }

    # A prior process may have completed the move before it crashed while
    # writing the terminal README/module README.  Repair it rather than
    # reporting a misleading conflict.
    if not task_dir.exists():
        recovered = _recover_missing_active(task_dir, target, archive_dir, module_dir)
        if recovered is not None:
            return recovered
    try:
        meta, state, _body = current_state(task_dir, area)
    except Exception as exc:
        # Another finalizer may have moved the directory between the initial
        # existence check and this read.  Re-enter the deterministic recovery
        # probe before reporting a transient race as a hard failure.
        if not task_dir.exists():
            recovered = _recover_missing_active(task_dir, target, archive_dir, module_dir)
            if recovered is not None:
                return recovered
        return {"status": "blocked", "message": f"任务状态无法读取，保留 active: {exc}"}
    if state not in ARCHIVEABLE:
        hint = ""
        if state == "substantive_review_pending" and need_substantive(
            meta.get("complexity") or "simple", meta.get("review_policy") or "advisory"
        ):
            hint = "（复杂任务需先经实质审查 record-review 通过）"
        return {
            "status": "blocked",
            "message": f"finalize 仅在状态 {ARCHIVEABLE} 可运行；当前 {state}{hint}。"
                       f"请先 docgov formal-review / record-review，或 cancel / supersede。",
        }
    if target.exists():
        # 目标已存在：来源仍存在表示冲突；来源已消失表示已归档（并发下另一进程完成）
        if not task_dir.exists():
            return {"status": "already_archived", "message": f"任务已在 archive/: {target}"}
        return {"status": "blocked", "message": f"目标归档路径已存在且任务仍存在: {target}"}

    with TaskLock(task_dir):
        if not task_dir.exists():
            if target.exists():
                return _verify_archive_target(target, module_dir)
            return {"status": "recovery_required", "message": f"任务在归档期间消失且目标不存在: {task_dir}"}
        if target.exists():
            return {"status": "blocked", "message": f"目标归档路径已存在且任务仍存在: {target}"}
        temps2 = sorted(archive_dir.glob(f".docgov-arch-{task_dir.name}-*")) if archive_dir.is_dir() else []
        if temps2:
            return {
                "status": "recovery_required",
                "message": "锁内复核发现已有归档临时目录，无法安全覆盖",
                "target": str(temps2[0]),
            }
        try:
            meta2, state2, _b2 = current_state(task_dir, area)
        except Exception:
            meta2 = meta
            state2 = state
        if state2 != state:
            return {"status": "blocked", "message": f"finalize 期间任务状态变化（{state}→{state2}），请重试"}
        problems2 = gate_review(task_dir, meta2, user_request=user_request)
        if problems2:
            return {"status": "blocked", "message": "归档门禁在锁内复核未通过:\n- " + "\n- ".join(problems2)}

        from .formal import _check_links
        prior_links = []
        _check_links(task_dir, prior_links)
        existing_broken_links = {issue.message for issue in prior_links}
        original_readme = (task_dir / "README.md").read_bytes() if (task_dir / "README.md").is_file() else None
        module_readme = module_dir / "README.md"
        original_module_readme = module_readme.read_bytes() if module_readme.is_file() else None
        tmp = _archive_temp(target, task_dir.name)
        published = False
        try:
            # 1) stage the directory; leave the only copy intact on errors.
            task_dir.rename(tmp)
            # 2) write final task README while still outside archive target.
            _target_readme_final(tmp, state)
            # 3) publish the directory atomically.
            tmp.rename(target)
            published = True
            # 4) update the module index.  If this fails, restore both files and
            # return a recoverable result rather than claiming success.
            if not module_readme.is_file():
                raise TaskError(f"模块缺少 README.md: {module_dir}")
            from .governance import sync_module_readme

            sync = sync_module_readme(module_dir)
            if sync.get("note", "").startswith("模块缺少"):
                raise TaskError(sync["note"])
            from .formal import _check_links

            link_errors = []
            _check_links(target, link_errors)
            introduced = [issue.message for issue in link_errors if issue.message not in existing_broken_links]
            if introduced:
                raise TaskError("归档后引入无效链接: " + "; ".join(introduced))
        except Exception as exc:
            rollback_errors: list[str] = []
            try:
                task_exists = task_dir.exists()
                target_exists = target.exists()
                tmp_exists = tmp.exists()
                if task_exists and (target_exists or tmp_exists):
                    rollback_errors.append(
                        "回滚时同时发现 active、archive 或临时副本，未擅自删除副本"
                    )
                elif published and target_exists and not task_exists:
                    target.rename(task_dir)
                elif target_exists and not published and not task_exists:
                    rollback_errors.append(
                        "归档目标在发布前发生冲突，保留 archive 与临时副本"
                    )
                elif tmp_exists and not task_exists:
                    tmp.rename(task_dir)
                elif not task_exists:
                    rollback_errors.append("回滚时未找到 active、archive 或临时副本")
            except Exception as rollback_exc:
                rollback_errors.append(f"任务目录回滚失败: {rollback_exc}")
            try:
                _restore_bytes(module_readme, original_module_readme)
            except Exception as rollback_exc:
                rollback_errors.append(f"模块 README 回滚失败: {rollback_exc}")
            try:
                if task_dir.exists() and original_readme is not None:
                    _restore_bytes(task_dir / "README.md", original_readme)
            except Exception as rollback_exc:
                rollback_errors.append(f"任务 README 回滚失败: {rollback_exc}")
            if rollback_errors:
                return {
                    "status": "recovery_required",
                    "message": f"归档失败且回滚不完整: {exc}; " + "; ".join(rollback_errors),
                    "target": str(target if target.exists() else tmp),
                }
            return {"status": "blocked", "message": f"归档失败，已回滚 active: {exc}"}
        finally:
            # Never remove a surviving temporary directory.  It is the last
            # recoverable copy after an interrupted process.
            pass
    return {
        "status": "archived",
        "message": f"已归档: {target}",
        "target": str(target),
    }


REOPEN_FROM = ("accepted", "review_blocked", "substantive_review_pending")


def reopen(task_dir: Path, area: str, *, to: str = "active", reason: str | None = None) -> dict:
    """把已审查/受阻任务退回实施态；撤销已有的现场验收记录。

    用于「accepted 后又发现缺口」：不改审查记录本身，靠基线变化使其失效，
    同时给 acceptance 打上撤销标记，避免旧口供被再次使用。
    """
    if area == "archive":
        return {"status": "blocked", "message": "任务已归档，不能 reopen；如需返工请新建任务包"}
    if to not in ("active", "needs_work"):
        return {"status": "error", "message": "reopen 目标只能是 active 或 needs_work"}
    if not isinstance(reason, str) or not reason.strip():
        return {"status": "error", "message": "reopen 必须记录原因：--reason \"<原话或缺口>\""}
    _meta, state, _body = current_state(task_dir, area)
    if state not in REOPEN_FROM:
        return {"status": "blocked", "message": f"当前状态 {state} 不可 reopen；仅支持 {REOPEN_FROM}"}
    acceptance_path = task_dir / "reviews" / "acceptance.json"
    if acceptance_path.is_file():
        acceptance = _load_json(acceptance_path)
        if isinstance(acceptance, dict):
            acceptance.update(revoked_on=_utcnow()[:10], revoke_reason=reason.strip())
            atomic_write(acceptance_path, json.dumps(acceptance, ensure_ascii=False, indent=2) + "\n")
    set_state(task_dir, area, to, {"reopened_on": _utcnow()[:10], "reopen_reason": reason.strip()})
    return {"status": "reopened", "message": f"任务已退回 {to}；已有现场验收记录标记撤销"}


def cancel(task_dir: Path, area: str, reason: str | None) -> dict:
    """置 canceled（终态化）；仍留在 active/，由 finalize 移入 archive。幂等。"""
    if area == "archive":
        return {"status": "noop", "message": "任务已归档，无需 cancel"}
    if not isinstance(reason, str) or not reason.strip():
        return {"status": "blocked", "message": "取消必须记录原因：--reason \"<原因>\"，终态说明不能空缺"}
    meta, state, _ = current_state(task_dir, area)
    if state == "canceled":
        return {"status": "noop", "message": "任务已是 canceled"}
    if state == "archived" or state in ("accepted", "superseded"):
        return {"status": "blocked", "message": f"状态 {state} 不可 cancel"}
    extra = {"canceled_on": _utcnow()[:10], "cancel_reason": reason}
    set_state(task_dir, area, "canceled", extra)
    return {"status": "canceled", "message": f"任务已置 canceled（可 docgov finalize 归档）: {task_dir}"}


def supersede(task_dir: Path, area: str, predecessor_rel: str | None, reason: str | None) -> dict:
    """置 superseded 并记录被替代关系；仍留在 active/，由 finalize 移入 archive。幂等。"""
    if area == "archive":
        return {"status": "noop", "message": "任务已归档，无需 supersede"}
    if not isinstance(reason, str) or not reason.strip():
        return {"status": "blocked", "message": "替代必须记录原因：--reason \"<原因>\"，终态说明不能空缺"}
    meta, state, _body = current_state(task_dir, area)
    if state == "superseded":
        return {"status": "noop", "message": "任务已是 superseded"}
    if state == "archived" or state == "canceled":
        return {"status": "blocked", "message": f"状态 {state} 不可 supersede"}
    extra = {"superseded_on": _utcnow()[:10]}
    if predecessor_rel:
        extra["superseded_by"] = predecessor_rel
    if reason:
        extra["supersede_reason"] = reason
    set_state(task_dir, area, "superseded", extra)
    return {"status": "superseded", "message": f"任务已置 superseded（可 docgov finalize 归档）: {task_dir}"}
