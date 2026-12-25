"""后继任务路由：返回可核对的建议，不替 Agent 判断业务范围。"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

from .lifecycle import current_state
from .paths import TaskError

TERMINAL = ("accepted", "archived", "canceled", "superseded")
DECISIONS = ("continue_current", "create_successor_and_link", "needs_human")


def _acceptance_gaps(task_dir: Path) -> list[str]:
    """读取失败审查的缺口；它们是判断材料，不是压过当前请求的指令。"""
    gaps: list[str] = []
    for kind in ("formal", "substantive"):
        path = task_dir / "reviews" / f"{kind}.json"
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        if isinstance(data, dict) and data.get("verdict") == "fail":
            for gap in data.get("acceptance_gaps", []) or []:
                message = gap.get("message") if isinstance(gap, dict) else gap
                if isinstance(message, str) and message.strip():
                    gaps.append(message.strip())
    return gaps


def _scope_materials(task_dir: Path, body: str) -> dict:
    """返回原目标和验收章节，供调用者作语义裁决；不从关键词猜测新范围。"""
    materials: dict = {}
    for name, text in (("README.md", body), ("plan.md", None)):
        if text is None:
            path = task_dir / name
            if not path.is_file():
                continue
            text = path.read_text(encoding="utf-8")
        sections = re.split(r"(?m)^(#{1,6})\s+(.+?)\s*$", text)
        selected = []
        for index in range(1, len(sections), 3):
            heading, content = sections[index + 1], sections[index + 2]
            if any(word in heading for word in ("目标", "范围", "验收", "允许变更边界")):
                selected.append({"heading": heading, "content": content.strip()})
        if selected:
            materials[name] = selected
    return materials


def _explicit_intent(request: str) -> str | None:
    """只识别明确的路由指令；“优化/补充/调整”本身没有路由含义。

    按分句识别肯定指令，避免“不增加任何新需求”被当作扩展请求。
    模糊或混合请求留给调用者结合原目标裁决。
    """
    clauses = [part.strip() for part in re.split(r"[，,。；;！!？?\n]", request) if part.strip()]
    new_task = False
    current = False
    for clause in clauses:
        clause = re.sub(r"^(?:请|麻烦|帮我|这次|本次|现在)\s*", "", clause)
        if re.match(r"^(?:不要|不必|无需|不想|不用|不增加|不新增|不创建|不另建|不扩展|不需要)", clause):
            continue
        if re.match(r"^(?:另建|另起|另外(?:创建|建立|新建)|单独(?:创建|建立|新建)|新建|创建)(?:.{0,16})(?:任务|需求)", clause):
            new_task = True
        if re.match(r"^(?:继续|接着)(?:处理|完成|修复|推进|修改)?(?:原|旧|当前)(?:任务|计划)", clause):
            current = True
        if re.match(r"^(?:补充|补齐|完成|修复|落实|继续)(?:.{0,8})(?:原计划|原任务|原目标|原验收)(?:.{0,20})(?:未完成|尚未|缺口|剩余|遗漏|没完成)", clause):
            current = True
    if new_task and current:
        return "needs_human"
    if new_task:
        return "create_successor_and_link"
    if current:
        return "continue_current"
    return None


def classify(
    task_dir: Path,
    area: str,
    request: str | None = None,
    request_implies_extension: bool = False,
    confirmed_decision: str | None = None,
    decision_reason: str | None = None,
) -> dict:
    """建议分类；显式确认优先，状态/旧缺口不能吞掉新请求。

    ``confirmed_decision`` 由已对照原目标的 Agent/用户提供，脚本只校验枚举。
    ``request_implies_extension`` 是兼容 CLI --extension 的显式新范围声明。
    无法确认业务范围时返回 needs_human，并带齐原目标、验收和缺口材料。
    """
    _meta, state, body = current_state(task_dir, area)
    hint = (request or "").strip()
    gaps = _acceptance_gaps(task_dir)
    scope = _scope_materials(task_dir, body)
    if confirmed_decision is not None:
        if confirmed_decision not in DECISIONS:
            raise TaskError(f"非法后继任务分类: {confirmed_decision}")
        candidate = confirmed_decision
        reason = decision_reason or "调用者已结合原目标、验收缺口和当前请求明确确认路由"
    elif request_implies_extension:
        candidate = "create_successor_and_link"
        reason = "调用者通过 --extension 明确确认当前请求属于新范围；旧任务缺口保留在旧任务"
    else:
        explicit = _explicit_intent(hint)
        if explicit == "create_successor_and_link":
            candidate = explicit
            reason = "当前请求明确要求另建任务/需求；旧状态与旧验收缺口不覆盖该意图"
        elif explicit == "needs_human":
            candidate = explicit
            reason = "当前请求同时包含续接原任务和新建任务，需要拆分范围或明确路由"
        elif explicit == "continue_current" and state in TERMINAL:
            candidate = "needs_human"
            reason = f"当前请求称原目标尚未完成，但任务状态为 {state}；请核对原验收结论，不自动改写历史"
        elif explicit == "continue_current":
            candidate = explicit
            reason = "当前请求明确补齐原计划/原验收未完成项，继续原任务"
        elif state in TERMINAL:
            candidate = "create_successor_and_link"
            reason = f"旧任务已终态化（{state}）；后续实施默认建立关联后继，不把取消/替代误称为目标达成"
        elif (state == "needs_work" or gaps) and re.fullmatch(r"(?:请)?(?:接着修|继续修|继续返工|修复验收缺口|补齐验收缺口)[吧啊]?", hint):
            candidate = "continue_current"
            reason = "当前请求明确接续返工，且旧任务仍有未闭环状态/验收缺口"
        elif gaps and any(gap in hint for gap in gaps):
            candidate = "continue_current"
            reason = "当前请求明确引用已记录的原验收缺口，继续原任务"
        else:
            candidate = "needs_human"
            reason = "现有状态和请求不足以证明属于原目标或新范围；请对照返回的目标/验收材料确认，不按“优化/补充”等词硬判"
    return {
        "task": str(task_dir),
        "state": state,
        "suggestion": candidate,
        "reason": reason,
        "decision": candidate,
        "scope_materials": scope,
        "acceptance_gaps": gaps,
        "request": hint,
    }


def link_successor(task_dir: Path, area: str, successor_rel: str) -> None:
    """旧任务只加反向关系/索引入口；不回写新实施计划、不修改归档正文伪装历史。"""
    from .lifecycle import read_readme, write_readme

    meta, body = read_readme(task_dir)
    backlinks = [b for b in (meta.get("backlinks") or []) if isinstance(b, str)]
    if successor_rel not in backlinks:
        backlinks.append(successor_rel)
        meta["backlinks"] = backlinks
        write_readme(task_dir, meta, body)
    if "后继任务" not in body and "## 后继任务" not in body:
        body = body.rstrip() + f"\n\n> 后继任务：{successor_rel}\n"
        write_readme(task_dir, meta, body)


def build_successor_readme(
    active_dir: Path,
    name: str,
    complexity: str = "simple",
    review_policy: str = "advisory",
    predecessor_rel: str | None = None,
    reason: str | None = None,
) -> Path:
    """创建后继任务目录与 README 骨架，返回新任务目录。旧任务加反向链接。"""
    from .lifecycle import render_frontmatter

    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}-.+", name):
        raise TaskError("后继任务名必须为 YYYY-MM-DD-任务概要")
    target = active_dir / name
    if target.exists():
        raise TaskError(f"后继任务目录已存在: {target}")
    target.mkdir(parents=True)
    meta = {
        "task_id": None,
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "state": "active",
        "complexity": complexity,
        "review_policy": review_policy,
        "followup_policy": "successor-by-default",
        "predecessors": [predecessor_rel] if predecessor_rel else [],
    }
    lines = [
        "# 任务概要",
        "",
        "> 状态：进行中",
        f"> 立项日期：{name[:10]}",
    ]
    if predecessor_rel:
        suffix = "（relation: follow_up"
        if reason:
            suffix += f"; reason: {reason}"
        suffix += "）"
        lines.append(f"> 前序任务：{predecessor_rel}{suffix}")
    lines += [
        "",
        "## 目标",
        "",
        "一句话说明要得到的业务或工程结果。",
        "",
        "## 依据",
        "",
        "## 当前结论",
        "",
        "## 下一步",
        "",
    ]
    text = "\n".join(lines)
    readme = target / "README.md"
    readme.write_text(render_frontmatter(meta) + "\n" + text.lstrip("\n") + "\n", encoding="utf-8")
    return target
