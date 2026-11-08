from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from urllib.parse import unquote

# 本 skill 的校验脚本自定位，不依赖部署绝对路径；默认自 cwd 向上查找最近含 docs 的仓库根
DEFAULT_DOCS_NAME = "docs"

TASK_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}-.+")
ARCHIVE_TEMP_RE = re.compile(r"^\.docgov-arch-")
LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")
STRICT_TRACKING_RE = re.compile(r"需求追踪模式\s*[：:]\s*强制")
FRONT_MATTER_RE = re.compile(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", re.DOTALL)
# 正文状态行兼容多种写法：`> 状态：`、`- 状态：`、无前缀；值为人类可读描述（不强制枚举）
BODY_STATUS_RE = re.compile(r"^\s*[->*]?\s*状态\s*[：:]\s*(.+?)\s*$", re.MULTILINE)
# 过程文件（任务内唯一允许的文件）+ 任务内允许的子目录
TASK_FILES = {
    "README.md",
    "research.md",
    "plan.md",
    "decisions.md",
    "implementation.md",
    "verification.md",
}
TASK_SUBDIRS = {"assets", "reviews"}
LIFECYCLE_DIRS = ("active", "SOP", "reference", "archive")
# 机器状态（frontmatter state）允许值
MACHINE_STATES = {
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
}
STRICT_README_SECTIONS = ("需求依据", "允许变更边界", "偏离检查")
STRICT_RESEARCH_SECTIONS = (
    "已确认业务需求",
    "已确认客观事实",
    "技术推断与未确认项",
    "与基线冲突项",
    "建议需求变更及批准状态",
    "对计划的影响",
)


def _upwards(candidate: Path, target_name: str) -> Path | None:
    for ancestor in (candidate, *candidate.parents):
        if (ancestor / target_name).is_dir():
            return ancestor
    return None


def resolve_docs_root(explicit: str | None) -> Path:
    """显式 --docs-root 优先；否则自 cwd 向上查找最近含 docs 的祖先。找不到给出可移植提示。"""
    start = Path.cwd().resolve()
    if explicit:
        root = (start / explicit if not Path(explicit).is_absolute() else Path(explicit)).resolve()
        return root
    anchor = _upwards(start, DEFAULT_DOCS_NAME)
    if anchor is None:
        raise SystemExit(
            f"未在 {start} 及其祖先目录找到 {DEFAULT_DOCS_NAME}/；"
            "请在仓库根运行或显式传入 --docs-root <路径>"
        )
    return anchor / DEFAULT_DOCS_NAME


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="校验 docs 目录结构与本地链接（可移植）")
    parser.add_argument("--docs-root", type=str, default=None,
                        help=f"文档根（默认自 cwd 向上查找最近含 {DEFAULT_DOCS_NAME}/ 的祖先）")
    parser.add_argument("--module", action="append", default=[])
    parser.add_argument("--skip-links", action="store_true")
    return parser.parse_args()


def find_modules(docs_root: Path, selected: list[str]) -> list[Path]:
    if not docs_root.is_dir():
        print(f"docs 根目录不存在: {docs_root}", file=sys.stderr)
        return []
    if selected:
        return [docs_root / name for name in selected]
    return sorted(
        path
        for path in docs_root.iterdir()
        if path.is_dir() and any((path / name).exists() for name in LIFECYCLE_DIRS)
    )


def has_section(text: str, title: str) -> bool:
    return re.search(rf"^##\s+{re.escape(title)}\s*$", text, re.MULTILINE) is not None


def parse_frontmatter(text: str) -> dict | None:
    m = FRONT_MATTER_RE.match(text)
    if not m:
        return None
    from core.frontmatter import loads_frontmatter

    try:
        data = loads_frontmatter(m.group(1))
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def validate_strict_tracking(task: Path, readme_text: str, errors: list[str]) -> None:
    readme = task / "README.md"
    for section in STRICT_README_SECTIONS:
        if not has_section(readme_text, section):
            errors.append(f"强制需求追踪任务 README 缺少 {section} 章节: {readme}")

    plan = task / "plan.md"
    if plan.is_file():
        text = plan.read_text(encoding="utf-8")
        if not has_section(text, "需求追踪矩阵"):
            errors.append(f"强制需求追踪计划缺少需求追踪矩阵: {plan}")
        required_columns = ("需求 ID", "实施步骤", "验收项", "验证证据")
        if not all(column in text for column in required_columns):
            errors.append(
                "强制需求追踪矩阵缺少列"
                f"（{'、'.join(required_columns)}）: {plan}"
            )

    research = task / "research.md"
    if research.is_file():
        text = research.read_text(encoding="utf-8")
        for section in STRICT_RESEARCH_SECTIONS:
            if not has_section(text, section):
                errors.append(f"强制需求追踪调研缺少 {section} 章节: {research}")


def validate_state(readme_text: str, errors: list[str], readme: Path) -> None:
    """状态契约校验（向后兼容旧 README）：

    - frontmatter state 出现时必须是合法机器状态（枚举）；
    - 无 frontmatter 时正文须有非空 `状态：` 行（人类可读描述，不强制枚举）。
    旧任务正文多为自由描述（如「代码实施完成，待验收」），不因此报错。
    """
    meta = parse_frontmatter(readme_text)
    machine = meta.get("state") if meta else None
    if isinstance(machine, str) and machine in MACHINE_STATES:
        return
    if machine is not None and machine not in MACHINE_STATES:
        errors.append(f"任务 README frontmatter state 非法（{machine}）: {readme}")
        return
    if meta is not None and machine is None:
        errors.append(f"任务 README 有 frontmatter 但缺少 state（运行 docgov adopt 初始化）: {readme}")
        return
    body_m = BODY_STATUS_RE.search(readme_text)
    if body_m and body_m.group(1).strip():
        return
    errors.append(f"任务 README 缺少状态（frontmatter state 或正文 状态：）: {readme}")


def validate_task_container(
    container: Path,
    errors: list[str],
    module_strict: bool = False,
) -> None:
    if not container.is_dir():
        errors.append(f"缺少目录: {container}")
        return
    for child in sorted(container.iterdir()):
        if child.name == "README.md":
            continue
        # A failed Finalizer may intentionally retain this recoverable
        # temporary directory.  It is not a user task and must not make the
        # structural validator report a false archive naming error.
        if child.is_dir() and ARCHIVE_TEMP_RE.match(child.name):
            continue
        if not child.is_dir():
            errors.append(f"任务容器只能直接包含任务目录或 README.md: {child}")
            continue
        if not TASK_DIR_RE.fullmatch(child.name):
            errors.append(f"任务目录必须为 YYYY-MM-DD-任务概要: {child}")
        readme = child / "README.md"
        if not readme.is_file():
            errors.append(f"任务目录缺少 README.md: {child}")
        else:
            text = readme.read_text(encoding="utf-8")
            validate_state(text, errors, readme)
            if "## 依据" not in text:
                errors.append(f"任务 README 缺少依据章节: {readme}")
            task_strict = STRICT_TRACKING_RE.search(text) is not None
            if task_strict or module_strict:
                validate_strict_tracking(child, text, errors)
        for item in child.iterdir():
            if item.is_file() and item.name not in TASK_FILES:
                errors.append(f"非标准任务文件名: {item}")
            elif item.is_dir() and item.name not in TASK_SUBDIRS:
                errors.append(f"任务目录只允许 {'/'.join(sorted(TASK_SUBDIRS))} 子目录: {item}")


def validate_module(module: Path, errors: list[str]) -> None:
    module_readme = module / "README.md"
    if not module_readme.is_file():
        errors.append(f"模块缺少 README.md: {module}")
        module_strict = False
    else:
        text = module_readme.read_text(encoding="utf-8")
        module_strict = STRICT_TRACKING_RE.search(text) is not None
    for name in LIFECYCLE_DIRS:
        if not (module / name).is_dir():
            errors.append(f"模块缺少 {name}/: {module}")
    validate_task_container(module / "active", errors, module_strict=module_strict)
    validate_task_container(module / "archive", errors)


def clean_link(raw: str) -> str | None:
    target = raw.strip().strip("<>").split(maxsplit=1)[0]
    if not target or target.startswith(("#", "http://", "https://", "mailto:")):
        return None
    if re.match(r"^/?[A-Za-z]:[/\\]", target):
        return None
    return unquote(target.split("#", 1)[0])


def validate_links(docs_root: Path, errors: list[str]) -> None:
    for markdown in docs_root.rglob("*.md"):
        if any(part.lower() == "reviews" for part in markdown.relative_to(docs_root).parts):
            # reviews/ 是机器审查产物目录，不参与正文链接强校验
            continue
        text = markdown.read_text(encoding="utf-8")
        for raw in LINK_RE.findall(text):
            target = clean_link(raw)
            if target is None:
                continue
            resolved = (markdown.parent / target).resolve()
            if not resolved.exists():
                errors.append(f"本地链接不存在: {markdown} -> {target}")


def main() -> int:
    args = parse_args()
    try:
        docs_root = resolve_docs_root(args.docs_root)
    except SystemExit as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if not docs_root.is_dir():
        print(f"docs 根目录不存在: {docs_root}", file=sys.stderr)
        return 2

    errors: list[str] = []
    modules = find_modules(docs_root, args.module)
    if not modules:
        errors.append("未发现带生命周期目录的文档模块")
    for module in modules:
        validate_module(module, errors)
    if not args.skip_links:
        validate_links(docs_root, errors)

    if errors:
        print("文档治理校验失败:")
        for error in errors:
            print(f"- {error}")
        return 1
    print(f"文档治理校验通过: {len(modules)} 个模块")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
