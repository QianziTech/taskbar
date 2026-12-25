import { isMap, parseDocument } from 'yaml';
import { parseTaskMarkdown } from './markdown.js';
import type { Task } from './types.js';

// Only the metadata block is serialized; keep the Markdown body, BOM and line endings.
export function writePriorityMetadata(
  raw: string,
  priority: Task['priority'],
  updatedAt?: string,
): string {
  const previous = parseTaskMarkdown(raw);
  if (updatedAt && previous.priority === priority) return raw;
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const input = raw.slice(bom.length);
  const newline = input.includes('\r\n') ? '\r\n' : '\n';
  const match = /^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(
    input,
  );
  const stamp = updatedAt ? 'updated_at: ' + updatedAt + newline : '';
  if (!match)
    return `${bom}---${newline}priority: ${priority ?? 'null'}${newline}${stamp}---${newline}${input}`;
  // Include the newline before the closing delimiter when parsing block scalars.
  const document = parseDocument((match[2] ?? '') + newline, {
    uniqueKeys: true,
  });
  if (document.contents !== null && !isMap(document.contents))
    throw new Error('frontmatter 必须是对象');
  document.set('priority', priority);
  if (updatedAt) document.set('updated_at', updatedAt);
  // The closing delimiter supplies one newline; other trailing lines may belong to |+ values.
  const metadata = document
    .toString()
    .replace(/\n$/, '')
    .replaceAll('\n', newline);
  return bom + match[1] + metadata + match[3] + input.slice(match[0].length);
}
