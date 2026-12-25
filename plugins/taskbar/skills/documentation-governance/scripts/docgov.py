#!/usr/bin/env python3
"""docgov — documentation-governance 可移植确定性核心 CLI。

无平台依赖；不硬编码工作区路径；所有写操作前对路径做包含性校验；
重复事件幂等；任何失败都不做半完成移动。

用法见各子命令 --help。全局：
  --docs-root <path>   文档根（默认自 cwd 向上查找 docs/）
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from core import finalize as finalize_mod
from core import execution as execution_mod
from core import git_docs
from core import followup as followup_mod
from core import formal as formal_mod
from core import review as review_mod
from core import tasks as tasks_mod
from core.paths import TaskError, parse_task, resolve_docs_root
from core.harnesses import HARNESS_DIRS
from core.workspace import detect_workspace, search_tasks


def _parse_task(args) -> dict:
    return parse_task(args.docs_root, args.task)


def _emit(data: dict, json_out: bool) -> None:
    if json_out:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        msg = data.get("message")
        if msg:
            print(msg)
        for key in ("suggestion", "decision", "reason"):
            if data.get(key) is not None:
                print(f"{key}: {data[key]}")
        if data.get("dispatch"):
            print(json.dumps(data["dispatch"], ensure_ascii=False, indent=2))


def _json_from_file_or_literal(args) -> dict | None:
    if getattr(args, "json_file", None):
        try:
            return json.loads(Path(args.json_file).read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise TaskError(f"无法读取/解析审查 JSON: {exc}")
    if getattr(args, "payload", None):
        try:
            return json.loads(args.payload)
        except json.JSONDecodeError as exc:
            raise TaskError(f"无法解析 --payload: {exc}")
    return None


# ---- 子命令实现 ----
def cmd_detect_workspace(args):
    data = detect_workspace(args.cwd, workspace_root=args.workspace_root,
                            docs_root=args.docs_root, task=args.task, harness=args.harness)
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0


def cmd_git_configure(args):
    _emit(git_docs.configure(args.docs_root, args.source, args.branch, args.auto_commit, args.install_hook), args.json)
    return 0


def cmd_git_closeout(args):
    data = git_docs.closeout(args.docs_root, args.task, args.action, args.summary, args.include, args.commit,
                            automatic=args.automatic, paths=args.path)
    _emit(data, True)
    return 1 if data["status"] == "remaining_changes" else 0


def cmd_git_milestone(args):
    _emit(git_docs.milestone(args.docs_root, args.task, args.commit, args.name, args.summary), True)
    return 0


def cmd_git_check(args):
    _emit(git_docs.check_commit(args.docs_root, args.message_file), True)
    return 0


def cmd_git_start(args):
    _emit(git_docs.start(args.docs_root, args.task, args.worktree, args.task_id), True)
    return 0


def cmd_git_integrate(args):
    data = git_docs.integrate(args.docs_root, args.task, args.branch, args.include, args.confirm_sensitive)
    _emit(data, True)
    return 1 if data["status"] == "confirmation_required" else 0


def cmd_git_publish(args):
    _emit(git_docs.transfer(args.docs_root, args.remote, True), True)
    return 0


def cmd_git_update(args):
    _emit(git_docs.transfer(args.docs_root, args.remote, False), True)
    return 0


def cmd_search(args):
    data = detect_workspace(args.cwd, docs_root=args.docs_root)
    if data["status"] == "supported":
        data.update(search_tasks(Path(data["docs_root"]), args.query, module=args.module))
    else:
        data["matches"] = []
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0 if data["status"] == "supported" else 2


def cmd_inspect(args):
    t = _parse_task(args)
    data = tasks_mod.inspect(t["task_dir"], t["area"], args.docs_root)
    if not args.json:
        lines = [
            f"task: {data['task']}",
            f"state: {data['state']}" + (f" (since {data['state_since']})" if data.get("state_since") else ""),
            f"complexity: {data['complexity']}",
            f"review_policy: {data['review_policy']}",
        ]
        if data.get("predecessors"):
            lines.append(f"predecessors: {', '.join(data['predecessors'])}")
        if data.get("backlinks"):
            lines.append(f"backlinks: {', '.join(data['backlinks'])}")
        lines.append(f"gate_applicable: {data['gate_applicable']}")
        ready = data["gate_ready"]
        lines.append(f"gate_ready: {'-' if ready is None else ready}")
        if data.get("next_action"):
            lines.append(f"next_action: {data['next_action']}")
        if data["gate_applicable"]:
            for problem in data.get("gate_problems", []):
                lines.append(f"  - gate: {problem}")
        for kind, review in data.get("reviews", {}).items():
            verdict = review.get("verdict") if isinstance(review, dict) else "?"
            lines.append(f"reviews/{kind}: {verdict}")
        print("\n".join(lines))
        return 0
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0


def cmd_report_complete(args):
    t = _parse_task(args)
    data = tasks_mod.report_complete(t["task_dir"], t["area"])
    _emit(data, args.json)
    return 0 if data["status"] in ("reported", "noop") else 2


def cmd_formal_review(args):
    t = _parse_task(args)
    data = formal_mod.run_formal_review(t["task_dir"], t["area"], recheck=bool(args.recheck), automatic=False,
                                      harness=args.harness)
    _emit(data, args.json)
    return 0 if data.get("verdict") == "pass" or data.get("status") == "review_requested" else 2


def cmd_substantive_review(args):
    t = _parse_task(args)
    data = review_mod.run_substantive(t["task_dir"], t["area"], approved=args.approved, harness=args.harness)
    _emit(data, args.json)
    return 0 if data.get("verdict") == "pass" or data.get("status") == "review_requested" else 2


def cmd_review_result(args):
    from core.provider import complete_review
    t = _parse_task(args)
    assessment = _json_from_file_or_literal(args)
    data = complete_review(t["task_dir"], t["area"], args.request_id, assessment,
                           agent_id=args.agent_id, harness=args.harness, model=args.model)
    _emit(data, args.json)
    return 0 if data.get("verdict") == "pass" and data.get("status") in ("recorded", "noop") else 2


def cmd_record_review(args):
    t = _parse_task(args)
    supplied_payload = _json_from_file_or_literal(args)
    manual_current = supplied_payload is None
    payload = supplied_payload
    if payload is None:
        # 仅实质审查；--evidence 为必填的可复核依据（可多次传入）
        payload = {
            "protocol_version": "2",
            "review_kind": "substantive",
            "verdict": args.verdict,
            "acceptance_gaps": list(args.gap),
            "criteria": [{"requirement": "人工对照原任务验收", "verdict": args.verdict,
                          "evidence": list(args.evidence), "reason": "用户显式人工验收记录"}] if args.verdict != "error" else [],
            "evidence": list(args.evidence),
            "followup_candidates": [],
            "reviewer": {"harness": "docgov-cli", "model": "manual", "run_id": args.run_id},
        }
    # 固定 substantive：不允许用 record-review 从任意状态直接置 accepted 绕过 formal-review
    data = review_mod.record_review(t["task_dir"], t["area"], payload, kind_override="substantive", manual_current=manual_current)
    _emit(data, args.json)
    return 0 if data["status"] in ("recorded", "noop") else 2


def cmd_record_acceptance(args):
    t = _parse_task(args)
    data = review_mod.record_acceptance(t["task_dir"], t["area"],
                                       user_confirmation=args.user_confirmation, evidence=args.evidence)
    _emit(data, args.json)
    return 0 if data["status"] == "recorded" else 2


def cmd_classify(args):
    t = _parse_task(args)
    data = followup_mod.classify(
        t["task_dir"], t["area"],
        request=args.request,
        request_implies_extension=args.extension,
    )
    if args.create:
        # 只有分类结论为 create_successor_and_link 才允许创建后继任务
        if data["suggestion"] != "create_successor_and_link":
            data["message"] = (
                f"分类结论为 {data['suggestion']}，拒绝创建后继任务"
                f"（reason: {data['reason']}）"
            )
            _emit(data, args.json)
            return 2
        name = args.name or f"{args.today or _default_date()}-后继"
        complexity = args.complexity or "simple"
        policy = args.review_policy or "advisory"
        pred_rel = t["rel"]
        new = followup_mod.build_successor_readme(
            t["active_dir"], name,
            complexity=complexity, review_policy=policy,
            predecessor_rel=pred_rel, reason=args.request,
        )
        followup_mod.link_successor(t["task_dir"], t["area"], str(new.relative_to(args.docs_root)).replace("\\", "/"))
        data["created"] = str(new)
        data["message"] = f"已创建后继任务: {new}"
    _emit(data, args.json)
    return 0


def _default_date() -> str:
    from datetime import date

    return date.today().isoformat()


def cmd_reopen(args):
    t = _parse_task(args)
    data = finalize_mod.reopen(t["task_dir"], t["area"], to=args.to, reason=args.reason)
    _emit(data, args.json)
    return 0 if data["status"] == "reopened" else 2


def cmd_cancel(args):
    t = _parse_task(args)
    data = finalize_mod.cancel(t["task_dir"], t["area"], reason=args.reason)
    _emit(data, args.json)
    return 0 if data["status"] in ("canceled", "noop") else 2


def cmd_supersede(args):
    t = _parse_task(args)
    data = finalize_mod.supersede(t["task_dir"], t["area"], predecessor_rel=args.predecessor, reason=args.reason)
    _emit(data, args.json)
    return 0 if data["status"] in ("superseded", "noop") else 2


def cmd_finalize(args):
    # A previous process may have moved the directory before failing while
    # writing its terminal README.  Let Finalizer inspect the corresponding
    # archive/temp location and repair it instead of failing path parsing first.
    t = parse_task(args.docs_root, args.task, allow_missing=True)
    data = finalize_mod.finalize(t["task_dir"], t["area"], t["module_dir"], t["archive_dir"],
                                 user_request=args.user_request)
    _emit(data, args.json)
    return 0 if data["status"] in ("archived", "already_archived", "noop") else 2


def cmd_adopt(args):
    t = _parse_task(args)
    data = tasks_mod.adopt(t["task_dir"], t["area"], state=args.state)
    _emit(data, args.json)
    return 0


def cmd_bind(args):
    """记录一次运行收据：session/run → 任务路径绑定（Hook 与手工均可使用）。"""
    t = _parse_task(args)
    from core import governance as gov

    session_id = args.session or args.run_id or "manual"
    path = gov.write_binding_receipt(args.docs_root, session_id, t["rel"], args.harness or "docgov-cli")
    data = {"status": "bound", "message": f"已写绑定收据: {path}", "receipt": str(path)}
    _emit(data, args.json)
    return 0


def cmd_record_execution(args):
    result = execution_mod.record(
        args.docs_root, args.task, args.harness, args.summary, binding=args.binding,
        entry=args.entry, log_name=args.log, at=args.at, finished_at=args.finished_at,
        device=args.device, session_id=args.session_id,
        run_id=args.run_id, turn_id=args.turn_id, message_id=args.message_id,
        session_link=args.session_link, source=args.source, visibility=args.visibility,
        reference=args.reference, evidence="；".join(args.evidence),
    )
    _emit(result, args.json)
    return 0


def cmd_prepare_review(args):
    t = _parse_task(args)
    from core import governance as gov

    if args.check_size:
        from core.evidence import capture
        data = capture(t["task_dir"], size_only=True)
        _emit(data, args.json)
        return 0 if data["within_limit"] else 1
    out = gov.prepare_review(t["task_dir"], args.docs_root, run_id=args.run_id)
    data = {"status": "prepared", "message": f"审查输入包: {out}", "path": str(out)}
    _emit(data, args.json)
    return 0


def cmd_sync_module_readme(args):
    t = _parse_task(args)
    from core import governance as gov

    data = gov.sync_module_readme(t["module_dir"])
    _emit(data, args.json)
    return 0


def cmd_record_refinements(args):
    t = _parse_task(args)
    from core import governance as gov

    moved = {
        "SOP": list(args.sop or []),
        "reference": list(args.reference or []),
    }
    if args.none and any(moved.values()):
        raise TaskError("--none 不能与 --sop/--reference 同时使用")
    if not args.none and not any(moved.values()):
        raise TaskError("请提供 --none，或至少一个 --sop/--reference 路径")
    path = gov.record_refinements(t["task_dir"], moved, note=args.reason)
    data = {"status": "recorded", "message": f"已记录提炼收据: {path}", "receipt": str(path)}
    _emit(data, args.json)
    return 0


def cmd_list(args):
    root = resolve_docs_root(args.docs_root)
    for module in sorted(p for p in root.iterdir() if p.is_dir()):
        active = module / "active"
        for task in tasks_mod.discover_tasks(active):
            summary = tasks_mod.task_summary(task, "active", root)
            print(f"{module.name}/{active.name}/{task.name}\t{summary['state']}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="docgov",
        description="documentation-governance 可移植任务生命周期 CLI",
    )
    parser.add_argument("--docs-root", type=Path, default=None, help="文档根（默认自 cwd 向上查找 docs/）")
    parser.add_argument("--json", action="store_true", help="JSON 输出")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("detect-workspace", help="只读检测工作区及任务关系，不依赖 TaskBar")
    p.add_argument("--cwd", required=True, help="实际会话绝对工作目录")
    p.add_argument("--workspace-root", help="显式工作区边界")
    p.add_argument("--task", help="优先核对的准确任务路径")
    p.add_argument("--harness", choices=tuple(HARNESS_DIRS))
    p = sub.add_parser("search", help="在工作区任务 README 中检索，不建索引")
    p.add_argument("query")
    p.add_argument("--cwd", default=str(Path.cwd()), help="实际工作目录")
    p.add_argument("--module", help="限定单个模块")

    def add_task(p, help_text):
        p.add_argument("--task", required=True, help="docs/<module>/active|archive/<task>（绝对/相对路径均可）")
        p.set_defaults(help=help_text)

    p = sub.add_parser("git-configure", help="登记正式 docs checkout、源码仓映射及可选 Git Hook")
    p.add_argument("--source", type=Path, help="写入该源码仓的本地 Git 配置，所有 worktree 共用")
    p.add_argument("--branch", default="master")
    p.add_argument("--auto-commit", action=argparse.BooleanOptionalAction, default=None)
    p.add_argument("--install-hook", action="store_true")
    p = sub.add_parser("git-closeout", help="预览本任务 Git 范围；--commit 明确提交，不推进生命周期")
    add_task(p, "git-closeout")
    p.add_argument("--action", choices=git_docs.ACTIONS, required=True)
    p.add_argument("--summary", required=True)
    p.add_argument("--include", action="append", default=[], help="本任务相关索引或 SOP/reference 文件")
    p.add_argument("--path", action="append", help="本节点归属明确的包内文件，路径相对于文档根")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--commit", action="store_true", help="当前明确授权手工提交")
    mode.add_argument("--automatic", action="store_true", help="仅项目启用 autoCommit 时主动提交正式 docs 节点")
    p = sub.add_parser("git-milestone", help="为已确认的正式 docs 收尾提交创建本地附注标签")
    add_task(p, "git-milestone")
    p.add_argument("--commit", required=True, help="包含重大结束点材料的正式提交号")
    p.add_argument("--name", required=True, help="如 site-acceptance 或 customer-release-v1")
    p.add_argument("--summary", required=True)
    p = sub.add_parser("git-check", help="供 commit-msg Hook 校验消息与实际暂存范围")
    p.add_argument("--message-file", type=Path, required=True)
    p = sub.add_parser("git-start", help="从正式分支建立 task/<ID> 文档 worktree")
    add_task(p, "git-start")
    p.add_argument("--task-id", help="仅新任务还没有 README 时需要")
    p.add_argument("--worktree", type=Path, required=True)
    p = sub.add_parser("git-integrate", help="按任务范围合入正式 docs 分支，保留普通合并冲突")
    add_task(p, "git-integrate")
    p.add_argument("--branch", required=True)
    p.add_argument("--include", action="append", default=[])
    p.add_argument("--confirm-sensitive", action="store_true", help="任务负责人已确认状态、验收或路径变更")
    for name in ("git-publish", "git-update"):
        p = sub.add_parser(name, help="发布正式分支" if name == "git-publish" else "仅快进更新正式 checkout")
        p.add_argument("--remote", default="origin")

    p = sub.add_parser("inspect", help="读取任务状态并检查必要材料")
    add_task(p, "inspect")
    p = sub.add_parser("report-complete", help="执行器报告候选完成，仅登记状态")
    add_task(p, "report-complete")
    p = sub.add_parser("formal-review", help="运行低成本实现审查并推进状态")
    add_task(p, "formal-review")
    p.add_argument("--harness", choices=tuple(HARNESS_DIRS), help="实际宿主会话的 Harness 标识，对应本端 reviewer 配置")
    p.add_argument("--recheck", action="store_true", help="显式重审已 accepted/review_blocked 任务的新基线")
    p = sub.add_parser("substantive-review", help="经用户选择后执行高级模型只读复检")
    add_task(p, "substantive-review")
    p.add_argument("--harness", choices=tuple(HARNESS_DIRS), help="实际宿主会话的 Harness 标识，对应本端 reviewer 配置")
    p.add_argument("--approved", action="store_true", help="用户已明确选择高级复检；不自动设置")
    p = sub.add_parser("review-result", help="回填真实原生 Agent 的审查结果，不允许跳过请求/基线")
    add_task(p, "review-result")
    p.add_argument("--request-id", required=True)
    p.add_argument("--agent-id", required=True, help="原生工具返回的实际 Agent ID")
    p.add_argument("--harness", required=True, help="实际当前 Harness")
    p.add_argument("--model", default=None, help="仅实际型号已知时记录；省略表示 inherit-current 策略")
    p.add_argument("--json-file", required=True, help="Agent 实际返回的 assessment JSON")
    p = sub.add_parser("record-review", help="校验并记录实质审查结果（人工/审查 Agent/高能力模型）")
    add_task(p, "record-review")
    p.add_argument("--payload", help="内联实质审查 JSON")
    p.add_argument("--json-file", help="实质审查 JSON 文件路径")
    p.add_argument("--verdict", choices=("pass", "fail", "needs_human", "error"), default="pass")
    p.add_argument("--evidence", action="append", default=[],
                   help="pass 必需的可复核依据（可重复传入多条）")
    p.add_argument("--gap", action="append", default=[], help="fail/needs_human 的具体缺口")
    p.add_argument("--model", default=None, help="兼容旧参数；人工记录始终标记 manual，不伪装模型调用")
    p.add_argument("--run-id", default=None)
    p = sub.add_parser("record-acceptance", help="记录用户明确确认的现场整体验收，无需先通过低成本实现审查")
    add_task(p, "record-acceptance")
    p.add_argument("--user-confirmation", required=True, help="用户明确确认原任务整体验收通过的原话；不得由 Agent 自行推导")
    p.add_argument("--evidence", action="append", required=True, help="现场验收版本/环境、通过的验收项或记录位置，可重复")
    p = sub.add_parser("classify-followup", help="判断续接旧任务还是创建后继任务")
    add_task(p, "classify-followup")
    p.add_argument("--request", help="本次修复/优化请求文本")
    p.add_argument("--extension", action="store_true", help="请求明显属于优化/增强/新范围")
    p.add_argument("--create", action="store_true", help="按建议创建后继任务并关联旧任务")
    p.add_argument("--name", default=None, help="后继任务目录名 YYYY-MM-DD-概要")
    p.add_argument("--today", default=None, help="YYYY-MM-DD（测试用，默认今天）")
    p.add_argument("--complexity", choices=("simple", "complex"), default=None)
    p.add_argument("--review-policy", choices=("advisory", "formal-only", "substantive-on-complex", "substantive-always"), default=None)
    p = sub.add_parser("reopen", help="把已审查/受阻任务退回实施态，并撤销旧现场验收")
    add_task(p, "reopen")
    p.add_argument("--to", choices=("active", "needs_work"), default="active", help="退回的目标状态")
    p.add_argument("--reason", required=True, help="退回原因；不得空缺")
    p = sub.add_parser("cancel", help="标记任务已取消（终态，待归档）")
    add_task(p, "cancel")
    p.add_argument("--reason", required=True, help="取消原因；终态说明不能空缺")
    p = sub.add_parser("supersede", help="标记任务已由后继任务替代")
    add_task(p, "supersede")
    p.add_argument("--predecessor", default=None, help="后继任务相对 docs 根路径")
    p.add_argument("--reason", required=True, help="替代原因；终态说明不能空缺")
    p = sub.add_parser("finalize", help="通过归档门禁后整目录原子移入 archive/")
    add_task(p, "finalize")
    p.add_argument("--user-request", help="用户明确要求归档该任务的原话；不得由文档完成或审查通过推导")
    p = sub.add_parser("adopt", help="为旧 README 初始化 frontmatter（向后兼容）")
    add_task(p, "adopt")
    p.add_argument("--state", choices=sorted(tasks_mod.STATES), help="旧正文状态无法推导时显式指定机器状态")
    p = sub.add_parser("bind", help="记录 session/run → 任务路径绑定收据")
    add_task(p, "bind")
    p.add_argument("--session", default=None, help="会话 ID（Claude Code session_id / Codex run_id）")
    p.add_argument("--run-id", default=None)
    p.add_argument("--harness", default="docgov-cli")
    p = sub.add_parser("record-execution", help="记录实际任务工作及会话来源，不推进状态")
    add_task(p, "record-execution")
    p.add_argument("--harness", required=True, help="实际来源宿主，未知时填写 unknown")
    p.add_argument("--summary", required=True, help="实际实施、验证或需要保留的澄清")
    p.add_argument("--binding", help="当前 Hook 上下文给出的绑定标识")
    p.add_argument("--entry", help="按自选标识更新同一记录；没有会话、运行 ID 或链接时必填")
    p.add_argument("--log", help="复用任务包内另有文件名的既有执行日志")
    p.add_argument("--finished-at", help="本轮实际结束时间，指定 now 或带时区的 ISO 时间；重放保留首次收尾")
    p.add_argument("--at", help="已知实际发生时间；首次写入默认使用当前 UTC 时间")
    p.add_argument("--device")
    p.add_argument("--session-id", help="宿主提供的原生会话 ID")
    p.add_argument("--run-id", help="宿主提供的运行 ID")
    p.add_argument("--turn-id")
    p.add_argument("--message-id")
    p.add_argument("--session-link")
    p.add_argument("--source", help="手工记录时必填，说明会话、导出或摘要从哪里取得")
    p.add_argument("--visibility", choices=tuple(execution_mod.VISIBILITY))
    p.add_argument("--reference", help="原文链接或可访问的导出路径及范围")
    p.add_argument("--evidence", action="append", default=[], help="改动、验证结果或任务材料引用，可重复")
    p = sub.add_parser("prepare-review", help="生成包含实际实现的隔离审查快照")
    add_task(p, "prepare-review")
    p.add_argument("--run-id", default=None)
    p.add_argument("--check-size", action="store_true", help="只读统计材料和 diff 大小，不生成审查包或推进状态")
    p.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="以 JSON 输出诊断或输入包路径")
    p = sub.add_parser("sync-module-readme", help="归档后同步模块 README 口径")
    add_task(p, "sync-module-readme")
    p = sub.add_parser("record-refinements", help="记录 SOP/reference 提炼收据")
    add_task(p, "record-refinements")
    p.add_argument("--sop", action="append", default=[], help="提炼到 SOP 的路径（可重复）")
    p.add_argument("--reference", action="append", default=[], help="提炼到 reference 的路径（可重复）")
    p.add_argument("--none", action="store_true", help="声明本任务无需提炼")
    p.add_argument("--reason", default=None, help="无提炼或提炼说明")
    p = sub.add_parser("list", help="列出 active 任务与状态")
    return parser


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if callable(getattr(stream, "reconfigure", None)):
            stream.reconfigure(encoding="utf-8")
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command not in ("detect-workspace", "search"):
            args.docs_root = resolve_docs_root(args.docs_root)
    except TaskError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    # 子命令名与处理器名映射（hyphen → 自定义名）
    alias = {
        "classify-followup": "cmd_classify",
        "prepare-review": "cmd_prepare_review",
        "sync-module-readme": "cmd_sync_module_readme",
    }
    name = alias.get(args.command, f"cmd_{args.command.replace('-', '_')}")
    handler = getattr(sys.modules[__name__], name, None)
    if handler is None:
        print(f"docgov: 未实现子命令 {args.command}", file=sys.stderr)
        return 2
    try:
        return handler(args)
    except TaskError as exc:
        print(f"docgov: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
