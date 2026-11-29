import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fromMarkdown } from 'mdast-util-from-markdown';
import {
  projectPath,
  referencePath,
  sourcePath,
  sourceLocation,
  type SourceRoot,
} from '../../paths.js';
import type { RemoteMaterial } from '../../sync-state.js';
import {
  FeishuClient,
  FeishuError,
  identifier,
  object,
  rows,
  type ObjectData,
} from './client.js';

interface Node {
  type: string;
  value?: string | undefined;
  lang?: string | null | undefined;
  url?: string | undefined;
  identifier?: string | undefined;
  alt?: string | null | undefined;
  children?: Node[] | undefined;
  position?:
    | {
        start: { offset?: number | undefined };
        end: { offset?: number | undefined };
      }
    | undefined;
}
type Asset = { type: 'image' | 'mermaid'; source: string };
type Range = { start: number; end: number };
type Edit = Range & { value: string };
const nodeText = (node: Node): string =>
  node.value ?? node.children?.map(nodeText).join('') ?? '';
const blockText = (block: ObjectData): string =>
  Object.values(block)
    .filter(
      (value) => value && typeof value === 'object' && !Array.isArray(value),
    )
    .flatMap((value) => {
      const elements = object(value).elements;
      return Array.isArray(elements)
        ? elements.map((element) =>
            String(object(object(element).text_run ?? {}).content ?? ''),
          )
        : [];
    })
    .join('');

export function adaptMarkdown(
  markdown: string,
  file: string,
  links: Map<string, string>,
) {
  const assets = new Map<string, Asset>();
  const issues: string[] = [];
  const notes: string[] = [];
  const nodes: Node[] = [];
  function visit(node: Node) {
    nodes.push(node);
    node.children?.forEach(visit);
  }
  visit(fromMarkdown(markdown));
  const definitions = new Map(
    nodes
      .filter((node) => node.type === 'definition')
      .map((node) => [node.identifier, node.url]),
  );
  const markerPrefix = `TASKBAR_${randomUUID()}_`;
  const offsets = (node: Node): Range | undefined => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    return start === undefined || end === undefined
      ? undefined
      : { start, end };
  };
  const urlOf = (node: Node): string | undefined =>
    node.url ?? definitions.get(node.identifier);
  // 素材占位符先登记：外层链接若包裹图片，占位必须随外层一起替换，
  // 否则两层编辑范围重叠，按旧偏移写入的外层替换会截断占位符并留下损坏的 Markdown。
  const assetsIn: (Edit & { node: Node; label: string })[] = [];
  for (const node of nodes) {
    const range = offsets(node);
    if (!range) continue;
    const url = urlOf(node);
    let asset: Asset | undefined;
    let label = '';
    if (node.type === 'code' && node.lang?.toLowerCase() === 'mermaid')
      asset = { type: 'mermaid', source: node.value ?? '' };
    else if ((node.type === 'image' || node.type === 'imageReference') && url) {
      asset = { type: 'image', source: url };
      label = node.alt ?? '';
    } else if (
      node.type === 'html' &&
      /<(?:img|iframe|script)\b/i.test(node.value ?? '')
    )
      notes.push(`${file}: HTML 嵌入内容未转换，已保留源码`);
    if (!asset) continue;
    const marker = `${markerPrefix}${assets.size}`;
    assets.set(marker, asset);
    assetsIn.push({
      ...range,
      value:
        asset.type === 'mermaid'
          ? `${marker}\n\n\`\`\`mermaid\n${asset.source}\n\`\`\``
          : `\n\n${marker}\n\n`,
      node,
      label,
    });
  }
  const edits: Edit[] = [];
  const absorbed = new Set<Node>();
  for (const node of nodes) {
    if (node.type !== 'link' && node.type !== 'linkReference') continue;
    const url = urlOf(node);
    const range = offsets(node);
    if (!url || !range) continue;
    const external = /^(https?:|mailto:)/i.test(url);
    const inner = assetsIn.filter(
      (asset) => asset.start >= range.start && asset.end <= range.end,
    );
    // 未包裹素材的外部链接保持原文，不做无意义的改写。
    if (external && !inner.length) continue;
    const label =
      nodeText(node).replaceAll('[', '').replaceAll(']', '').trim() ||
      inner
        .map((asset) => asset.label)
        .join(' ')
        .trim() ||
      '链接';
    let replacement: string;
    if (external) replacement = `[${label}](${url})`;
    else {
      try {
        const target = referencePath(file, url);
        const anchor = url.includes('#');
        const remote = target ? links.get(target) : undefined;
        if (!remote || anchor) {
          // 链接降级只保留可读路径说明，不改变正文提交状态。
          notes.push(
            `${file}: 链接 ${url} ${anchor ? '锚点未验证，已保留路径说明' : '未选入本轮发布范围，已保留路径说明'}`,
          );
          replacement = `${label}（引用路径：${path.win32.isAbsolute(url) ? '范围外路径' : url}）`;
        } else replacement = `[${label}](${remote})`;
      } catch {
        notes.push(`${file}: 无效引用，已保留原文`);
        replacement = label;
      }
    }
    if (!inner.length) {
      edits.push({ ...range, value: replacement });
      continue;
    }
    // 占位符是块级内容，不能留在链接文字里：先输出占位，再输出可读链接。
    for (const asset of inner) absorbed.add(asset.node);
    edits.push({
      ...range,
      value: `${inner.map((asset) => asset.value).join('')}${replacement}`,
    });
  }
  for (const asset of assetsIn)
    if (!absorbed.has(asset.node))
      edits.push({ start: asset.start, end: asset.end, value: asset.value });
  for (const edit of edits.sort((a, b) => b.start - a.start))
    markdown =
      markdown.slice(0, edit.start) + edit.value + markdown.slice(edit.end);
  return { markdown, assets, issues, notes };
}

export class Documents {
  constructor(private client: FeishuClient) {}
  async blocks(document: string) {
    return this.client.list(
      `/docx/v1/documents/${document}/blocks?page_size=500`,
    );
  }
  async remove(document: string, ids: string[]) {
    for (const id of [...ids].reverse()) {
      const info = await this.client.request(
        'GET',
        `/docx/v1/documents/${document}`,
      );
      const revision = object(info.document).revision_id;
      if (typeof revision !== 'number')
        throw new FeishuError('无法确认文档版本，停止删除旧块');
      const blocks = await this.blocks(document);
      const root = blocks.find((block) => block.block_id === document);
      const children = root?.children;
      if (!Array.isArray(children)) throw new FeishuError('文档根块缺失');
      const index = children.indexOf(id);
      if (index < 0) {
        if (blocks.some((block) => block.block_id === id))
          throw new FeishuError('受管块位置被移动，停止覆盖');
        continue;
      }
      await this.client.request(
        'DELETE',
        `/docx/v1/documents/${document}/blocks/${document}/children/batch_delete?document_revision_id=${revision}&client_token=${randomUUID()}`,
        { start_index: index, end_index: index + 1 },
        true,
      );
    }
  }
  async insert(material: RemoteMaterial, body: ObjectData, save: () => void) {
    material.pendingInsert = {
      route: `/docx/v1/documents/${material.token}/blocks/${material.token}/descendant?client_token=${randomUUID()}`,
      body,
    };
    save();
    return this.resumeInsert(material, save);
  }
  private async resumeInsert(material: RemoteMaterial, save: () => void) {
    const pending = material.pendingInsert;
    if (!pending) throw new Error('缺少待插入内容');
    const data = await this.client.request(
      'POST',
      pending.route,
      pending.body,
      true,
    );
    const relations = new Map(
      rows(data.block_id_relations).map((row) => [
        identifier(row.temporary_block_id),
        identifier(row.block_id),
      ]),
    );
    for (const id of pending.body.children_id as string[]) {
      const actual = relations.get(id);
      if (!actual)
        throw new FeishuError('文档插入响应缺少块映射，保留请求供重试');
      if (!material.pendingBlocks.includes(actual))
        material.pendingBlocks.push(actual);
    }
    delete material.pendingInsert;
    save();
    return relations;
  }
  async publish(options: {
    root: SourceRoot;
    file: string;
    identity: string;
    material: RemoteMaterial;
    links: Map<string, string>;
    selected: Set<string>;
    save: () => void;
  }) {
    const { root, file, identity, material, links, selected, save } = options;
    const issues: string[] = [];
    const attachmentIssues: string[] = [];
    const notes: string[] = [];
    if (material.replacementReady) {
      await this.remove(material.token, material.blocks);
      material.blocks = material.pendingBlocks;
      material.pendingBlocks = [];
      delete material.replacementReady;
      save();
    }
    if (material.pendingInsert) await this.resumeInsert(material, save);
    if (material.pendingBlocks.length) {
      await this.remove(material.token, material.pendingBlocks);
      material.pendingBlocks = [];
      save();
    }
    await this.recover(material, identity);
    save();
    const markdown = readFileSync(sourcePath(root, file), 'utf8');
    const adapted = adaptMarkdown(markdown, file, links);
    issues.push(...adapted.issues);
    notes.push(...adapted.notes);
    const converted = await this.client.request(
      'POST',
      '/docx/v1/documents/blocks/convert',
      { content_type: 'markdown', content: adapted.markdown.trim() || ' ' },
      true,
    );
    const blocks = rows(converted.blocks);
    const roots = converted.first_level_block_ids as string[];
    if (!Array.isArray(roots)) throw new FeishuError('转换结果缺少根块');
    for (const [ending, content] of [
      [false, identity],
      [true, `${identity} END`],
    ] as const) {
      const id = randomUUID();
      blocks.push({
        block_id: id,
        block_type: 2,
        text: { elements: [{ text_run: { content } }] },
      });
      if (ending) roots.push(id);
      else roots.unshift(id);
    }
    const assetBlocks = new Map<string, Asset>();
    for (const block of blocks) {
      if (block.table) {
        const table = object(block.table);
        delete table.merge_info;
        if (table.property) delete object(table.property).merge_info;
      }
      delete block.parent_id;
      const asset = adapted.assets.get(blockText(block));
      if (asset) {
        const id = identifier(block.block_id);
        assetBlocks.set(id, asset);
        for (const key of Object.keys(block))
          if (key !== 'block_id') delete block[key];
        block.block_type = asset.type === 'image' ? 27 : 43;
        block[asset.type === 'image' ? 'image' : 'board'] = {};
      }
    }
    if (assetBlocks.size !== adapted.assets.size)
      throw new FeishuError('图片或 Mermaid 占位块未完整转换');
    const byId = new Map(
      blocks.map((block) => [identifier(block.block_id), block]),
    );
    const collect = (id: string): ObjectData[] => {
      const block = byId.get(id);
      if (!block) throw new FeishuError('转换结果父子关系缺失');
      return [
        block,
        ...(Array.isArray(block.children)
          ? block.children.flatMap((child) => collect(identifier(child)))
          : []),
      ];
    };
    const groups: { ids: string[]; blocks: ObjectData[] }[] = [];
    for (const id of roots) {
      const subtree = collect(id);
      if (subtree.length > 1000)
        throw new FeishuError('单个块子树超过 1000 块，未发布此文件');
      let group = groups.at(-1);
      if (!group || group.blocks.length + subtree.length > 1000) {
        group = { ids: [], blocks: [] };
        groups.push(group);
      }
      group.ids.push(id);
      group.blocks.push(...subtree);
    }
    const actual = new Map<string, string>();
    for (const group of groups) {
      const relations = await this.insert(
        material,
        { index: -1, children_id: group.ids, descendants: group.blocks },
        save,
      );
      for (const [id, value] of relations) actual.set(id, value);
    }
    for (const [id, asset] of assetBlocks) {
      const blockId = identifier(actual.get(id));
      try {
        if (asset.type === 'mermaid') {
          const block = object(
            (
              await this.client.request(
                'GET',
                `/docx/v1/documents/${material.token}/blocks/${blockId}`,
              )
            ).block,
          );
          const board = identifier(object(block.board).token);
          await this.client.request(
            'POST',
            `/board/v1/whiteboards/${board}/nodes/plantuml`,
            {
              plant_uml_code: asset.source,
              syntax_type: 2,
              style_type: 1,
              diagram_type: 0,
            },
          );
          const nodes = await this.client.list(
            `/board/v1/whiteboards/${board}/nodes?page_size=100`,
            'nodes',
          );
          if (!nodes.length) throw new FeishuError('Mermaid 写入后画板为空');
        } else {
          let bytes: Uint8Array;
          let name: string;
          if (/^https?:\/\//i.test(asset.source)) {
            const response = await fetch(asset.source, {
              signal: AbortSignal.timeout(30000),
              redirect: 'error',
            });
            if (
              !response.ok ||
              !response.headers.get('content-type')?.startsWith('image/')
            )
              throw new FeishuError('网络图片不可读取');
            const buffer = await response.arrayBuffer();
            bytes = new Uint8Array(buffer);
            name =
              path.posix.basename(new URL(asset.source).pathname) || 'image';
          } else {
            // 与材料收集共用归一化：查询串和片段不是文件名的一部分，
            // 项目内绝对路径也折成相对项目根目录的写法，才能命中 selected。
            const referenced = referencePath(file, asset.source);
            const relative = referenced
              ? projectPath(root, sourceLocation(root, referenced))
              : undefined;
            if (!relative) throw new FeishuError('图片地址不是项目内文件');
            if (!selected.has(relative))
              throw new FeishuError('图片不在选定范围内');
            bytes = readFileSync(sourcePath(root, relative));
            name = path.posix.basename(relative);
          }
          if (!bytes.length || bytes.length > 20 * 1024 * 1024)
            throw new FeishuError('图片大小超出 1 字节至 20 MB 的支持范围');
          const form = new FormData();
          form.set('file_name', name);
          form.set('parent_type', 'docx_image');
          form.set('parent_node', blockId);
          form.set('size', String(bytes.length));
          form.set(
            'extra',
            JSON.stringify({ drive_route_token: material.token }),
          );
          form.set('file', new Blob([new Uint8Array(bytes)]), name);
          const token = identifier(
            (
              await this.client.request(
                'POST',
                '/drive/v1/medias/upload_all',
                form,
              )
            ).file_token,
          );
          await this.client.request(
            'PATCH',
            `/docx/v1/documents/${material.token}/blocks/${blockId}?client_token=${randomUUID()}`,
            { replace_image: { token } },
            true,
          );
          const checked = object(
            (
              await this.client.request(
                'GET',
                `/docx/v1/documents/${material.token}/blocks/${blockId}`,
              )
            ).block,
          );
          if (object(checked.image).token !== token)
            throw new FeishuError('图片块回读不匹配');
        }
      } catch (error) {
        const message = this.client.redact(
          `${file}: ${asset.type === 'mermaid' ? '图表' : '图片'}失败: ${error instanceof Error ? error.message : String(error)}`,
        );
        // 正文内嵌素材失败会让页面缺内容，仍算正文问题；
        // 未被正文引用的上下文附件由 materials.unresolved 单独记录，不在此处降级。
        issues.push(message);
      }
    }
    if (!issues.length && !attachmentIssues.length) {
      material.replacementReady = true;
      save();
      await this.remove(material.token, material.blocks);
      material.blocks = material.pendingBlocks;
      material.pendingBlocks = [];
      delete material.replacementReady;
      save();
    }
    return { issues, attachmentIssues, notes };
  }
  async recover(material: RemoteMaterial, identity: string) {
    const blocks = await this.blocks(material.token);
    const root = blocks.find((block) => block.block_id === material.token);
    const children = Array.isArray(root?.children)
      ? root.children.map(identifier)
      : [];
    if (!children.length) return;
    const begin = children.filter(
      (id) =>
        blockText(blocks.find((block) => block.block_id === id) ?? {}) ===
        identity,
    );
    const end = children.filter(
      (id) =>
        blockText(blocks.find((block) => block.block_id === id) ?? {}) ===
        `${identity} END`,
    );
    if (
      begin.length !== 1 ||
      end.length !== 1 ||
      children.indexOf(begin[0]!) >= children.indexOf(end[0]!)
    )
      throw new FeishuError('文档身份或受管内容边界不明确，停止覆盖');
    const managed = children.slice(
      children.indexOf(begin[0]!),
      children.indexOf(end[0]!) + 1,
    );
    if (
      material.blocks.length &&
      material.blocks.some((id) => children.includes(id)) &&
      JSON.stringify(material.blocks) !== JSON.stringify(managed)
    )
      throw new FeishuError('受管内容范围已有人工移动或插入，停止覆盖');
    material.blocks = managed;
  }
}
