"""Write the task's human-readable execution log without changing lifecycle state."""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

from .finalize import TaskLock
from .governance import read_binding
from .lifecycle import atomic_write
from .paths import TaskError
from .workspace import task_info

VISIBILITY = {
    "metadata": "仅会话元数据",
    "summary": "仅有摘要",
    "selected": "可读选定轮次",
    "full": "可读完整可见导出",
}

FIELDS = {
    "at": "发生时间",
    "finished_at": "结束时间",
    "summary": "工作内容",
    "harness": "Harness",
    "device": "来源设备",
    "session_id": "原生会话 ID",
    "run_id": "运行 ID",
    "turn_id": "轮次 ID",
    "message_id": "消息 ID",
    "session_link": "会话链接",
    "source": "来源说明",
    "visibility": "原对话可读范围",
    "reference": "原文引用",
    "evidence": "成果与验证",
}
END = "<!-- /docgov-execution -->"


def _timestamp(value: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)", value):
            return parsed
    except ValueError:
        pass
    raise TaskError("执行时间应为含时区的 ISO 时间")


def _upsert(text: str, identity: tuple, fields: dict) -> str:
    key = json.dumps(identity, ensure_ascii=False).replace(">", r"\u003e")
    start = f"<!-- docgov-execution {key} -->"
    block = re.search(rf"(?m)^{re.escape(start)}\r?\n((?:(?!^<!-- docgov-execution ).)*?)^{re.escape(END)}(?=\r?$)",
                      text, flags=re.DOTALL)
    existing = {} if block is None else dict(
        re.findall(r"(?m)^- \*\*(.+?)\*\* ([^\r\n]*)", block[1])
    )
    defaults = {
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "visibility": VISIBILITY["metadata" if any(fields.get(key) for key in
                                                   ("session_id", "run_id", "session_link")) else "summary"],
    }
    # Preserve both timestamps across retries and later attachment of evidence.
    fields["at"] = existing.get(FIELDS["at"]) or fields.get("at") or defaults["at"]
    finish = existing.get(FIELDS["finished_at"]) or fields.get("finished_at")
    if finish:
        if finish == "now":
            finish = defaults["at"]
        if _timestamp(finish) < _timestamp(fields["at"]):
            raise TaskError("结束时间不能早于首次发生时间")
        fields["finished_at"] = finish
    lines = [start, "## 执行记录", ""]
    for name, label in FIELDS.items():
        if name == "finished_at" and not finish:
            continue
        value = fields.get(name)
        rendered = " ".join(str(value).splitlines()).strip() if value else ""
        if not rendered:
            rendered = existing.get(label, defaults.get(name, "未取得"))
        lines.append(f"- **{label}** {rendered}")
    newline = "\r\n" if "\r\n" in text else "\n"
    replacement = newline.join([*lines, END])
    if block:
        return text[:block.start()] + replacement + text[block.end():]
    separator = newline if text.endswith("\n") else newline * 2
    return text + separator + replacement + newline


def record(docs_root: Path, task_path: str, harness: str, summary: str, *,
           binding: str | None = None, entry: str | None = None, log_name: str | None = None,
           **fields) -> dict:
    task = task_info(docs_root, task_path)
    if task["area"] != "active" or task["state"] in ("canceled", "superseded"):
        raise TaskError("只能为仍在 active 的有效任务写入执行日志")
    summary = summary.strip()
    if not summary:
        raise TaskError("必须说明实际发生的任务工作")
    if binding:
        receipt = read_binding(docs_root, binding, harness)
        if not receipt or receipt.get("harness") != harness or receipt.get("task_path") != task["rel"]:
            raise TaskError("当前会话收据与目标任务或 Harness 不匹配；请核对来源或手工记录")
        source = receipt.get("execution_source")
        if not source:
            raise TaskError("当前收据没有执行来源字段；请使用实际来源手工记录")
        for name in ("device", "session_id", "run_id", "turn_id", "message_id", "session_link"):
            fields[name] = source.get(name) or fields.get(name)
        fields["source"] = fields.get("source") or f"{harness} 原生 Hook 事件"
    if not (fields.get("source") or "").strip():
        raise TaskError("手工记录必须说明会话 ID、链接、导出或摘要的来源")
    session, run, link = (fields.get(key) for key in ("session_id", "run_id", "session_link"))
    if entry:
        identity = ("entry", harness, entry)
    elif session or run or link:
        turn = fields.get("turn_id") or fields.get("message_id")
        if session:
            kind, identifier = "session", session
        elif run:
            kind, identifier = "run", run
        else:
            kind, identifier = "link", link
        identity = (kind, harness, identifier, turn)
    else:
        raise TaskError("没有会话、运行 ID 或链接时请指定可复用的 --entry")
    visibility = fields.get("visibility")
    if visibility in ("selected", "full") and not fields.get("reference"):
        raise TaskError("可读选定轮次或完整可见导出须提供 --reference")
    if visibility:
        fields["visibility"] = VISIBILITY[visibility]
    fields.update(harness=harness, summary=summary)
    declared = task["meta"].get("execution_log")
    if declared is not None:
        if not isinstance(declared, str) or not declared or Path(declared).is_absolute() or ".." in Path(declared).parts:
            raise TaskError("execution_log 应为包内相对路径")
        if log_name and Path(log_name) != Path(declared):
            raise TaskError("--log 与 README 的 execution_log 不一致")
        log_name = declared
    log = task["task_dir"] / (log_name or "execution-log.md")
    if not log.resolve().is_relative_to(task["task_dir"]):
        raise TaskError(f"执行日志必须位于目标任务包: {log}")
    with TaskLock(task["task_dir"]):
        # Finalize takes the same lock and may have moved the task while we waited.
        if task_info(docs_root, task_path)["state"] in ("canceled", "superseded"):
            raise TaskError("目标任务已取消或替代")
        if log.is_symlink() or (log.exists() and not log.is_file()):
            raise TaskError(f"执行日志必须是任务包中的普通文件: {log}")
        if log_name and not log.is_file():
            raise TaskError(f"--log 指定的既有执行日志不存在: {log}")
        text = log.read_bytes().decode("utf-8") if log.is_file() else "# 任务包执行日志\n"
        result = _upsert(text, identity, fields)
        if result != text:
            atomic_write(log, result)
    return {"status": "recorded", "path": str(log), "message": f"执行证据已记录: {log}"}
