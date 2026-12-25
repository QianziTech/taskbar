"""状态常量、frontmatter 读写与幂等状态转换。

frontmatter 是机器状态（可移植、可选、向后兼容）；正文 `状态：` 保留人工可读。
frontmatter 缺失时从正文与所在目录回退推导；任一状态写操作会为该 README 补齐 frontmatter。
"""
from __future__ import annotations

import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from .frontmatter import dumps_frontmatter, loads_frontmatter
from .paths import TaskError

# ---- 状态枚举与转换集合（与 references/lifecycle.md 保持同步） ----
STATES = (
    "active",
    "implementation_reported",
    "formal_review",
    "needs_work",
    "substantive_review_pending",
    "review_blocked",
    "accepted",
    "canceled",
    "superseded",
    "archived",
)

# 可被 finalize 归档的终态
ARCHIVEABLE = ("accepted", "canceled", "superseded")
# cancel/supersede 可接受的任意非终态来源
CANCELABLE_FROM = tuple(s for s in STATES if s not in ARCHIVEABLE and s != "archived")
REPORT_FROM = ("active", "needs_work")
FORMAL_REVIEW_FROM = ("implementation_reported", "needs_work", "formal_review")
RECORD_REVIEW_FROM = ("substantive_review_pending", "review_blocked")

COMPLEXITIES = ("simple", "complex")
REVIEW_POLICIES = ("advisory", "formal-only", "substantive-on-complex", "substantive-always")
FOLLOWUP_POLICIES = ("successor-by-default",)

DEFAULT_REVIEW_POLICY = "advisory"
DEFAULT_FOLLOWUP_POLICY = "successor-by-default"

# 正文状态 → 机器状态（旧任务回退）
BODY_TO_STATE = {
    "调研中": "active",
    "计划中": "active",
    "进行中": "active",
    "阻塞": "active",
    "已完成": "accepted",
    "审查通过，待归档判定": "accepted",
    "已取消": "canceled",
    "已替代": "superseded",
}
# 中间态写回可回读的正文词，避免全部显示“进行中”而无法区分阶段。
BODY_TO_STATE.update({
    "已报告待格式审查": "implementation_reported",  # 兼容旧任务正文
    "格式审查中": "formal_review",
    "已报告待实现审查": "implementation_reported",
    "实现审查中": "formal_review",
    "待返工": "needs_work",
    "待高级复检": "substantive_review_pending",
    "审查受阻": "review_blocked",
})
STATE_TO_BODY = {v: k for k, v in BODY_TO_STATE.items()}
STATE_TO_BODY.update({
    "implementation_reported": "已报告待实现审查",
    "formal_review": "实现审查中",
    "needs_work": "待返工",
    "substantive_review_pending": "待高级复检",
    "review_blocked": "审查受阻",
    "archived": "已完成",
})

# 正文状态行兼容多种写法：`> 状态：`、`- 状态：`、无前缀；值为人类可读描述（不强制枚举）
BODY_STATUS_RE = re.compile(r"^[ \t]*[->*]?[ \t]*状态[ \t]*[：:][ \t]*(.+?)[ \t]*$", re.MULTILINE)
FRONT_RE = re.compile(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", re.DOTALL)

# 写入 frontmatter 的受管字段及顺序；未知字段原样保留
MANAGED_KEYS = (
    "task_id",
    "state",
    "complexity",
    "review_policy",
    "followup_policy",
    "predecessors",
    "backlinks",
)


def need_substantive(complexity: str, review_policy: str) -> bool:
    # Advisory mode records/communicates that substantive review may be useful,
    # but never starts a provider or blocks finalization. Explicit policies remain
    # available for callers that intentionally require a manual substantive gate.
    if review_policy == "substantive-always":
        return True
    if review_policy == "substantive-on-complex":
        return complexity == "complex"
    return False


def effective_task_id(task_dir: Path, meta: dict | None = None) -> str:
    """Return the persisted task ID or a stable path-derived fallback.

    README frontmatter keeps ``task_id`` optional for legacy documents, but
    review/refinement receipts still need a non-null identity for schema and
    archive-integrity checks.
    """
    supplied = (meta or {}).get("task_id")
    if isinstance(supplied, str) and supplied.strip():
        return supplied.strip()
    module = task_dir.parent.parent.name
    return f"{module}-{task_dir.name}"


# ---- frontmatter IO ----
def split_frontmatter(text: str) -> tuple[dict, str]:
    """返回 (frontmatter dict, 正文)。无/坏 frontmatter 视为全正文。"""
    m = FRONT_RE.match(text)
    if not m:
        return {}, text
    data = loads_frontmatter(m.group(1))
    if not isinstance(data, dict):
        data = {}
    return data, text[m.end():]


def _ordered(meta: dict) -> dict:
    ordered = {k: meta[k] for k in MANAGED_KEYS if k in meta and meta[k] is not None}
    for k, v in meta.items():
        if k not in ordered and v is not None:
            ordered[k] = v
    return ordered


def render_frontmatter(meta: dict) -> str:
    body = dumps_frontmatter(_ordered(meta))
    return f"---\n{body}\n---\n"


def atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".docgov-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def read_readme(task_dir: Path) -> tuple[dict, str]:
    readme = task_dir / "README.md"
    if not readme.is_file():
        raise TaskError(f"任务缺少 README.md: {task_dir}")
    return split_frontmatter(readme.read_text(encoding="utf-8"))


def write_readme(task_dir: Path, meta: dict, body: str) -> None:
    previous, original = read_readme(task_dir)
    if _ordered(previous) == _ordered(meta) and original.lstrip("\n") == body.lstrip("\n"):
        return
    meta = {**meta, "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    text = render_frontmatter(meta) + "\n" + body.lstrip("\n")
    atomic_write(task_dir / "README.md", text)


def body_status(body: str) -> str | None:
    m = BODY_STATUS_RE.search(body)
    return m.group(1).strip() if m else None


def set_body_status(body: str, status: str) -> str:
    if BODY_STATUS_RE.search(body):
        return BODY_STATUS_RE.sub(lambda _m: f"> 状态：{status}", body, count=1)
    return f"> 状态：{status}\n" + body


def current_state(task_dir: Path, area: str) -> tuple[dict, str, str]:
    """返回 (frontmatter, 机器状态, 正文)。frontmatter 缺失时按正文/目录推导，不落盘。"""
    meta, body = read_readme(task_dir)
    state = meta.get("state")
    if isinstance(state, str) and state in STATES:
        return meta, state, body
    if area == "archive":
        return meta, "archived", body
    hint = body_status(body)
    if hint and hint in BODY_TO_STATE:
        return meta, BODY_TO_STATE[hint], body
    raise TaskError(
        f"任务 README 缺少可解析的状态（frontmatter 或 正文 状态：进行中/…）。"
        f"旧任务可先运行 docgov adopt --task <路径> 初始化。\n  {task_dir / 'README.md'}"
    )


def set_state(task_dir: Path, area: str, new_state: str, extra: dict | None = None) -> None:
    """幂等状态写入：由调用方保证来源集合合法；同一状态重复写入不报错。"""
    if new_state not in STATES:
        raise TaskError(f"非法状态: {new_state}")
    meta, old_state, body = current_state(task_dir, area)
    meta.update({"state": new_state})
    if old_state != new_state:
        meta["state_since"] = datetime.now(timezone.utc).date().isoformat()
    if extra:
        meta.update(extra)
    body = set_body_status(body, STATE_TO_BODY[new_state])
    write_readme(task_dir, meta, body)


def ensure_adopted(task_dir: Path, area: str, *, state: str | None = None) -> None:
    """确保任务有 frontmatter（旧任务一次性初始化，正文不改）。"""
    meta, body = read_readme(task_dir)
    if isinstance(meta.get("state"), str) and meta["state"] in STATES:
        return
    if state is not None:
        if state not in STATES or (area == "active" and state == "archived") or (area == "archive" and state != "archived"):
            raise TaskError("adopt --state 与生命周期目录不一致或状态无效")
    elif area == "archive":
        state = "archived"
    else:
        hint = body_status(body)
        state = BODY_TO_STATE.get(hint)
        if state is None:
            raise TaskError("旧任务状态无法推导；请核对未完成项后运行 adopt --state <机器状态>，不会默认猜为 active")
    if not body_status(body):
        body = set_body_status(body, STATE_TO_BODY[state])
    write_readme(task_dir, meta | {"state": state}, body)
