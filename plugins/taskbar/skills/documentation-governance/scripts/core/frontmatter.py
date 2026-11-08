"""Frontmatter 的明确 YAML 子集：标量、行内列表、块级 map/list。

支持任务契约中的嵌套 relation 和列表 map；无法保真读取的语法明确报错，
不在状态写入时静默跳过字段。它不是完整 YAML 解析器（锚点/标签等不支持）。
"""
from __future__ import annotations

import json
import re

from .paths import TaskError

_PAIR = re.compile(r"^(?P<key>[A-Za-z_][A-Za-z0-9_-]*)\s*:(?:\s+(?P<value>.*)|(?P<empty>))$")
_TRUE = {"true", "yes", "on"}
_FALSE = {"false", "no", "off"}
_NONE = {"null", "~", ""}
_NUMBER = re.compile(r"^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$")


def _split_flow(text: str) -> list[str]:
    """Split inline sequence values without splitting quoted commas/nested JSON."""
    parts, start, depth, quote = [], 0, 0, None
    escaped = False
    for index, char in enumerate(text):
        if quote:
            if char == quote and not escaped:
                quote = None
            escaped = char == "\\" and not escaped and quote == '"'
        elif char in "\"'":
            quote = char
        elif char in "[{":
            depth += 1
        elif char in "]}":
            depth -= 1
        elif char == "," and depth == 0:
            parts.append(text[start:index].strip())
            start = index + 1
    if quote or depth != 0:
        raise TaskError("frontmatter 行内集合的引号或括号未闭合")
    if text[start:].strip():
        parts.append(text[start:].strip())
    return parts


def _parse_scalar(text: str):
    text = text.strip()
    if text.startswith('"'):
        try:
            return json.loads(text)
        except (ValueError, TypeError) as exc:
            raise TaskError(f"frontmatter 双引号值不是有效 JSON 字符串: {text}") from exc
    if text.startswith("'"):
        if len(text) < 2 or not text.endswith("'"):
            raise TaskError("frontmatter 单引号值未闭合")
        return text[1:-1].replace("''", "'")
    if text.startswith("["):
        if not text.endswith("]"):
            raise TaskError("frontmatter 行内列表未闭合")
        return [_parse_scalar(item) for item in _split_flow(text[1:-1])]
    if text.startswith("{"):
        try:
            value = json.loads(text)
        except ValueError as exc:
            raise TaskError("frontmatter 行内 map 请使用 JSON 格式，或改为缩进块级 map") from exc
        if not isinstance(value, dict):
            raise TaskError("frontmatter 行内 map 非法")
        return value
    if text.startswith(("&", "*", "!", "|", ">")):
        raise TaskError("frontmatter 不支持锚点、标签或多行标量；请用引用字符串或块级 map/list")
    # Unquoted YAML comments start after whitespace. Quoted # was handled above.
    text = re.split(r"\s+#", text, maxsplit=1)[0].strip()
    low = text.lower()
    if low in _TRUE:
        return True
    if low in _FALSE:
        return False
    if low in _NONE:
        return None
    if _NUMBER.fullmatch(text):
        return float(text) if any(c in text for c in ".eE") else int(text)
    return text


def _parse_block(lines: list[tuple[int, str]]):
    """Parse one consistently indented block; children are parsed recursively."""
    indent = lines[0][0]
    is_list = lines[0][1] == "-" or lines[0][1].startswith("- ")
    result = [] if is_list else {}
    index = 0
    while index < len(lines):
        level, text = lines[index]
        if level != indent:
            raise TaskError(f"frontmatter 缩进不一致: {text}")
        end = index + 1
        while end < len(lines) and lines[end][0] > indent:
            end += 1
        children = lines[index + 1:end]
        if is_list:
            if text != "-" and not text.startswith("- "):
                raise TaskError("frontmatter 同一层不能混用列表和 map")
            value = text[1:].strip()
            if _PAIR.fullmatch(value):
                value = _parse_block([(indent + 2, value), *children])
            elif not value:
                value = _parse_block(children) if children else None
            elif children:
                raise TaskError("frontmatter 标量列表项不能含缩进子块")
            else:
                value = _parse_scalar(value)
            result.append(value)
        else:
            pair = _PAIR.fullmatch(text)
            if not pair:
                raise TaskError(f"frontmatter 不支持或无效的字段: {text}")
            key, value = pair.group("key"), (pair.group("value") or "").strip()
            if key in result:
                raise TaskError(f"frontmatter 字段重复，不能安全覆盖: {key}")
            if children and value and not value.startswith("#"):
                raise TaskError(f"frontmatter 标量字段不能含缩进子块: {key}")
            result[key] = _parse_block(children) if children else _parse_scalar(value)
        index = end
    return result


def loads_frontmatter(block: str) -> dict:
    """Parse the supported subset, refusing writes through unknown structures."""
    lines = []
    for line in block.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        prefix = line[:len(line) - len(line.lstrip())]
        if "\t" in prefix:
            raise TaskError("frontmatter 缩进请使用空格，不支持制表符")
        lines.append((len(prefix), line.strip()))
    if not lines:
        return {}
    if lines[0][0] != 0:
        raise TaskError("frontmatter 顶层字段不能缩进")
    data = _parse_block(lines)
    if not isinstance(data, dict):
        raise TaskError("frontmatter 顶层必须是 map")
    return data


def _dump_scalar(value) -> str:
    if value is None:
        return "null"
    if isinstance(value, (bool, int, float)):
        return json.dumps(value, ensure_ascii=False, allow_nan=False)
    if not isinstance(value, str):
        raise TaskError(f"frontmatter 不支持的值类型: {type(value).__name__}")
    # Quote reserved values too: strings such as "false", "null" and "123"
    # must not change type when the README is written for a state transition.
    if not value or value != value.strip() or re.search(r"[:#\[\]{}&*!|>'\"%@`,\\\n\r]", value) or value.lower() in (_TRUE | _FALSE | _NONE) or _NUMBER.fullmatch(value):
        return json.dumps(value, ensure_ascii=False)
    return value


def _dump_block(value, indent: int = 0) -> list[str]:
    lines = []
    prefix = " " * indent
    items = value.items() if isinstance(value, dict) else ((None, item) for item in value)
    for key, item in items:
        if key is not None and not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_-]*", key):
            raise TaskError(f"frontmatter 不支持的字段名: {key}")
        head = f"{key}:" if key is not None else "-"
        if isinstance(item, (dict, list)) and item:
            lines.append(prefix + head)
            lines.extend(_dump_block(item, indent + 2))
        elif isinstance(item, (dict, list)):
            lines.append(prefix + head + (" {}" if isinstance(item, dict) else " []"))
        else:
            lines.append(prefix + head + " " + _dump_scalar(item))
    return lines


def dumps_frontmatter(meta: dict) -> str:
    """Serialize supported values without dropping relation/unknown field data."""
    return "\n".join(_dump_block(meta))
