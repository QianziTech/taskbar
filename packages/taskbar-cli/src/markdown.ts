import { parseTime } from './shared/activity.js';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { parseDocument } from 'yaml';

interface MarkdownNode {
  type: string;
  value?: string;
  depth?: number;
  url?: string;
  identifier?: string;
  children?: MarkdownNode[];
}

const states = new Set([
  'active',
  'implementation_reported',
  'formal_review',
  'needs_work',
  'substantive_review_pending',
  'review_blocked',
  'accepted',
  'canceled',
  'superseded',
  'archived',
]);
const legacyStates: Record<string, string> = {
  调研中: 'active',
  计划中: 'active',
  进行中: 'active',
  阻塞: 'active',
  已完成: 'accepted',
  '审查通过，待归档判定': 'accepted',
  已取消: 'canceled',
  已替代: 'superseded',
};

function text(node: MarkdownNode): string {
  return node.value ?? node.children?.map(text).join('') ?? '';
}

export function parseTaskMarkdown(raw: string) {
  const input = raw.replace(/^\uFEFF/, '');
  let body = input;
  let meta: Record<string, unknown> = {};
  if (/^---[ \t]*\r?\n/.test(input)) {
    const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
      input,
    );
    if (!match) throw new Error('frontmatter 未闭合');
    const parsed = parseDocument(match[1] ?? '', { uniqueKeys: true });
    if (parsed.errors.length)
      throw new Error(
        `frontmatter: ${parsed.errors.map((e) => e.message).join('; ')}`,
      );
    const data: unknown = parsed.toJS({ maxAliasCount: 0 });
    if (data !== null && (typeof data !== 'object' || Array.isArray(data)))
      throw new Error('frontmatter 必须是对象');
    meta = (data ?? {}) as Record<string, unknown>;
    body = input.slice(match[0].length);
  }
  if (
    meta.task_id !== undefined &&
    (typeof meta.task_id !== 'string' || !meta.task_id.trim())
  )
    throw new Error('task_id 必须是非空字符串');
  const tree = fromMarkdown(body);
  const titleNode = tree.children.find(
    (node) => node.type === 'heading' && node.depth === 1,
  );
  const nextIndex = tree.children.findIndex(
    (node) =>
      node.type === 'heading' && node.depth === 2 && text(node) === '下一步',
  );
  const nextNodes: MarkdownNode[] = [];
  if (nextIndex >= 0) {
    for (const node of tree.children.slice(nextIndex + 1)) {
      if (node.type === 'heading' && node.depth <= 2) break;
      nextNodes.push(node);
    }
  }
  const bodyState =
    /^[ \t]*[->*]?[ \t]*状态[ \t]*[：:][ \t]*(.+?)[ \t]*$/m
      .exec(body)?.[1]
      ?.trim() ?? null;
  const rawState = meta.state === undefined ? bodyState : String(meta.state);
  const state =
    typeof meta.state === 'string' && states.has(meta.state)
      ? meta.state
      : meta.state === undefined && bodyState
        ? (legacyStates[bodyState] ?? null)
        : null;
  const stateSource =
    state === null
      ? ('unknown' as const)
      : meta.state === undefined
        ? ('body' as const)
        : ('frontmatter' as const);
  const warnings =
    state === null
      ? ['状态无法明确识别，显示待确认；目录位置不推导任务完成']
      : [];
  const rawPriority =
    meta.priority !== undefined
      ? meta.priority
      : /^[ \t]*[->*]?[ \t]*优先级[ \t]*[：:][ \t]*([^\r\n]*?)[ \t]*$/m.exec(
          body,
        )?.[1];
  const priority =
    typeof rawPriority === 'string' && /^P[0-3]$/.test(rawPriority)
      ? (rawPriority as 'P0' | 'P1' | 'P2' | 'P3')
      : null;
  if (rawPriority !== undefined && rawPriority !== null && priority === null)
    warnings.push('优先级应为 P0、P1、P2 或 P3，当前显示未标注');
  const rawCreated = /^[ \t]*[->*]?[ \t]*立项日期[ \t]*[：:][ \t]*(\S+)/m.exec(
    body,
  )?.[1];
  const created = parseTime(rawCreated);
  if (rawCreated && !created)
    warnings.push('立项日期无效，尝试使用任务目录日期');
  const bodyUpdated =
    /^[ \t]*[->*]?[ \t]*(?:最近更新|最后更新)[ \t]*[：:][ \t]*(\S+(?:[ \t]+\d{2}:\S+)?)/m.exec(
      body,
    )?.[1];
  const declared = parseTime(meta.updated_at);
  const update = declared ?? parseTime(bodyUpdated);
  if (!declared && (meta.updated_at !== undefined || (bodyUpdated && !update)))
    warnings.push(
      update
        ? 'updated_at 无效，使用正文更新时间'
        : '更新时间无效，使用 README 文件修改时间',
    );
  return {
    taskId: typeof meta.task_id === 'string' ? meta.task_id.trim() : undefined,
    title: titleNode ? text(titleNode) : '',
    state,
    rawState,
    stateSource,
    priority,
    createdAt: created?.value.slice(0, 10),
    executionLog: meta.execution_log,
    updatedAt: update?.value,
    updatedAtPrecision: update?.precision,
    updatedAtSource: !declared ? ('body' as const) : ('frontmatter' as const),
    nextStep: nextNodes.map(text).join('\n').trim(),
    warnings,
  };
}

export function localReferences(
  markdown: string,
): { url: string; image: boolean }[] {
  const root: MarkdownNode = fromMarkdown(markdown);
  const definitions = new Map<string, string>();
  const nodes: MarkdownNode[] = [];
  function visit(node: MarkdownNode): void {
    nodes.push(node);
    if (node.type === 'definition' && node.identifier && node.url)
      definitions.set(node.identifier, node.url);
    node.children?.forEach(visit);
  }
  visit(root);
  const links: { url: string; image: boolean }[] = [];
  for (const node of nodes) {
    const url =
      node.type === 'linkReference' || node.type === 'imageReference'
        ? definitions.get(node.identifier ?? '')
        : node.type === 'link' || node.type === 'image'
          ? node.url
          : undefined;
    if (
      url &&
      !url.startsWith('#') &&
      !/^https?:|^mailto:|^data:|^\/\//i.test(url)
    )
      links.push({
        url,
        image: node.type === 'image' || node.type === 'imageReference',
      });
  }
  return [
    ...new Map(links.map((link) => [JSON.stringify(link), link])).values(),
  ];
}

export function localLinks(markdown: string): string[] {
  return [...new Set(localReferences(markdown).map((link) => link.url))];
}
