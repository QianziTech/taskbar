import path from 'node:path';
import { statSync } from 'node:fs';
import { Store } from '../../store.js';
import { sourcePath } from '../../paths.js';
import type { ProjectConfig, Task, Materials } from '../../types.js';
import type {
  SyncResult,
  FeishuTaskState,
  RemoteMaterial,
} from '../../sync-state.js';
import type { FileProgressEvent } from '../../sync-progress.js';
import { FeishuClient, FeishuError, type Json } from './client.js';
import { Records } from './records.js';
import { Drive } from './drive.js';
import { Documents } from './documents.js';
import { statusLabel, type FieldName } from './config.js';
import { stateLabel } from '../../states.js';

/**
 * 同一原因命中多个文件时只写一次，避免 sync_message 被同一条权限错误刷屏。
 * 只有重复出现才折叠，单条问题保持「文件: 原因」原样。
 */
function collapse(list: string[]): string {
  const groups = new Map<string, { file: string; count: number }>();
  const order: string[] = [];
  for (const item of list) {
    const index = item.indexOf(': ');
    const file = index < 0 ? '' : item.slice(0, index);
    const reason = index < 0 ? item : item.slice(index + 2);
    const hit = groups.get(reason);
    if (hit) hit.count += 1;
    else {
      groups.set(reason, { file, count: 1 });
      order.push(reason);
    }
  }
  return order
    .map((reason) => {
      const { file, count } = groups.get(reason)!;
      return count > 1
        ? `${count} 个文件（含 ${file}）：${reason}`
        : `${file}: ${reason}`;
    })
    .join('; ');
}

function link(value: Json): string | undefined {
  return value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.link === 'string'
    ? value.link
    : undefined;
}
export function target(client: FeishuClient): string {
  const c = client.config;
  return JSON.stringify([
    c.appToken,
    c.tableId,
    c.folderToken,
    client.appId,
    c.documentUrlBase,
  ]);
}
export interface PublishOptions {
  /** 只准备字段与文件，正文留到第二遍统一写入。 */
  prepareOnly?: boolean;
  /**
   * 批量同步按任务决定是否上传：已有飞书记录且正文已成功、或没有可用正文
   * 结果的任务跳过本轮，只补传上次未完成的正文。显式按任务同步不传此项。
   */
  incremental?: boolean;
  /** 逐文件上报，供同步进度展示；不传则完全不影响原有行为。 */
  onFiles?: (event: FileProgressEvent) => void;
}
export class FeishuPublisher {
  readonly records: Records;
  private prepared = new Map<string, () => Promise<SyncResult>>();
  private links = new Map<string, string>();
  private sharedMaterials = new Map<string, RemoteMaterial>();
  private documents: Documents;
  constructor(
    private client: FeishuClient,
    private store: Store,
  ) {
    this.records = new Records(client);
    this.documents = new Documents(client);
  }
  async initialize() {
    await this.records.schema();
  }
  /**
   * 已有飞书记录时判断本轮还要不要上传。正文已成功或没有可用正文结果的任务
   * 跳过本轮，沿用上次的分项结果与成功时间；上次未完成的正文仍走原有补传流程。
   */
  private reuse(
    task: Task,
    current: FeishuTaskState,
    previous: SyncResult | undefined,
    result: SyncResult,
  ): boolean {
    const parts = previous?.parts.body;
    const unfinished =
      parts === 'failed' ||
      parts === 'partial' ||
      previous?.status === 'running';
    if (unfinished) return true;
    // 跳过的任务不再上传文件，但已确认的远端地址仍要供其他任务的正文解析链接。
    for (const [key, material] of Object.entries(current.materials)) {
      if (!material.url) continue;
      this.links.set(
        key.startsWith('task/')
          ? `${task.relativeDirectory}/${key.slice('task/'.length)}`
          : key.slice('project/'.length),
        material.url,
      );
    }
    result.skipped = true;
    result.status = previous?.status ?? 'pending';
    result.parts = previous?.parts ?? result.parts;
    result.files = previous?.files ?? [];
    result.message =
      parts === 'success'
        ? '已有记录，已跳过；正文已成功，保留原结果'
        : '已有记录，已跳过；正文结果待确认，可按任务手动补传';
    return false;
  }
  async publish(
    project: ProjectConfig,
    task: Task,
    materials: Materials,
    options: PublishOptions = {},
  ): Promise<SyncResult> {
    const prepareOnly = options.prepareOnly ?? false;
    const incremental = options.incremental ?? false;
    const report = (event: FileProgressEvent) => options.onFiles?.(event);
    const sizeOf = (file: string): number => {
      try {
        return statSync(sourcePath(project, file)).size;
      } catch {
        return 0;
      }
    };
    const cacheKey = JSON.stringify([project.id, task.taskId]);
    const preparedRun = this.prepared.get(cacheKey);
    if (preparedRun) {
      this.prepared.delete(cacheKey);
      return preparedRun();
    }
    const previous = this.store
      .results(project.id, task.taskId)
      .find((result) => result.destination === 'feishu');
    const result: SyncResult = {
      projectId: project.id,
      taskId: task.taskId,
      destination: 'feishu',
      status: 'running',
      lastAttemptAt: new Date().toISOString(),
      lastSuccessAt: previous?.lastSuccessAt ?? null,
      version: null,
      url: previous?.url ?? null,
      message: '',
      parts: { fields: 'pending', body: 'pending', attachments: 'pending' },
      files: [],
    };
    /**
     * 批量同步本轮没有产生正文或附件结果时保留上次保存的结果：记录查找失败、
     * 身份核对等临时错误只报告本轮原因，不改写下轮是否补传的判断依据。
     */
    const commit = (value: SyncResult) =>
      this.store.saveResult(
        incremental &&
          !value.skipped &&
          previous &&
          value.parts.body === 'pending' &&
          value.parts.attachments === 'pending'
          ? previous
          : value,
      );
    commit(result);
    let state = this.store.feishu(project.id, task.taskId);
    const identityTarget = target(this.client);
    if (state && state.target !== identityTarget) {
      result.status = 'failed';
      result.message =
        '目的地或应用身份已改变，请明确重新接入；旧映射和入口已保留';
      commit(result);
      return result;
    }
    state ??= { target: identityTarget, materials: {}, creating: [] };
    const current: FeishuTaskState = state;
    const save = () => this.store.saveFeishu(project.id, task.taskId, current);
    const drive = new Drive(this.client, current, save);
    const issues: string[] = [];
    const notes: string[] = [];
    const attachmentIssues = materials.unresolved.map(
      (issue) => `${issue.path}: ${issue.reason}`,
    );
    let writingFields = true;
    const fields: Partial<Record<FieldName, Json>> = {
      title: task.title,
      module: task.module,
      classification: task.classification,
      state: task.state ?? '待确认',
      display_state: stateLabel(
        task.area === 'archive' ? 'archived' : task.state,
      ),
      priority: task.priority
        ? { P0: '紧急', P1: '高', P2: '普通', P3: '低' }[task.priority]
        : null,
      next_step: task.nextStep,
    };
    try {
      if (task.conflicts.length)
        throw new FeishuError('任务身份冲突，停止发布');
      const known = incremental
        ? await this.records.find(project.id, task.taskId)
        : undefined;
      if (known && !this.reuse(task, current, previous, result)) {
        commit(result);
        if (prepareOnly)
          this.prepared.set(cacheKey, () => Promise.resolve(result));
        return result;
      }
      const record = await this.records.ensure(
        project.id,
        task.taskId,
        fields,
        current,
        save,
        known,
      );
      await this.records.update(record, fields);
      result.parts.fields = 'success';
      writingFields = false;
      const folder = await drive.taskFolder(
        task.relativeDirectory,
        link(this.records.logical(record, 'folder_url')),
      );
      const links = this.links;
      const prepared: {
        file: string;
        key: string;
        material: RemoteMaterial;
        identity: string;
        bytes: number;
      }[] = [];
      const selectedKeys = new Set(
        materials.files.map((file) =>
          file.startsWith(`${task.relativeDirectory}/`)
            ? `task/${file.slice(task.relativeDirectory.length + 1)}`
            : `project/${file}`,
        ),
      );
      const missingPrevious = Object.keys(current.materials).filter(
        (key) => key.startsWith('task/') && !selectedKeys.has(key),
      );
      // Keep paths within the task relative to its identity so archive/rename reuses objects.
      const ordered = [...materials.files].sort(
        (a, b) =>
          Number(b === task.readme) - Number(a === task.readme) ||
          a.localeCompare(b),
      );
      for (const file of ordered) {
        const inside = file.startsWith(`${task.relativeDirectory}/`);
        const relative = inside
          ? file.slice(task.relativeDirectory.length + 1)
          : file;
        const key = inside ? `task/${relative}` : `project/${file}`;
        const identity = `TaskBar ${JSON.stringify({ project_id: project.id, ...(inside ? { task_id: task.taskId } : {}), path: key })}`;
        const bytes = sizeOf(file);
        report({
          phase: 'prepare',
          file,
          bytes,
          status: 'start',
          message: '',
        });
        try {
          const parent = await drive.directories(
            inside ? folder.token : this.client.config.folderToken,
            path.posix.dirname(relative),
          );
          let material =
            (!inside ? this.sharedMaterials.get(key) : undefined) ??
            current.materials[key];
          const markdown = /\.md$/i.test(file);
          if (!material) {
            if (inside && missingPrevious.length)
              throw new FeishuError(
                `发现原文件缺失（${missingPrevious.join(', ')}）及新路径，文件重命名关联待确认`,
              );
            if (markdown) {
              const doc = await drive.document(
                parent,
                path.posix.basename(file),
                key,
              );
              material = {
                ...doc,
                parent,
                kind: 'docx',
                blocks: [],
                pendingBlocks: [],
                status: 'pending',
                message: '',
              };
              if (doc.existing) {
                await this.documents.recover(material, identity);
                if (
                  !material.blocks.length &&
                  !current.creating.includes(`doc:${key}`)
                )
                  throw new FeishuError('同名空文档缺少身份标记，不能认领');
              }
              current.materials[key] = material;
              save();
              drive.confirmed(`doc:${key}`);
            } else {
              const existing = await drive.candidate(
                parent,
                path.posix.basename(file),
                'file',
              );
              if (existing) drive.confirmed(`file:${key}`);
              const created = await drive.create(
                `file:${key}`,
                async () =>
                  await drive.upload(
                    project,
                    file,
                    parent,
                    existing ? String(existing.token) : undefined,
                  ),
              );
              material = {
                token: String(created.token),
                url: String(created.url),
                parent,
                kind: 'file',
                blocks: [],
                pendingBlocks: [],
                status: 'success',
                message: '',
              };
              current.materials[key] = material;
              save();
              drive.confirmed(`file:${key}`);
            }
          } else if (!markdown) {
            const uploaded = await drive.upload(
              project,
              file,
              parent,
              material.token,
            );
            material.url = uploaded.url;
            material.status = 'success';
            material.message = '';
            save();
          }
          if (!inside) {
            this.sharedMaterials.set(key, material);
            current.materials[key] = material;
            save();
          }
          links.set(file, material.url);
          prepared.push({ file, key, material, identity, bytes });
          if (file === task.readme) result.url = material.url;
          report({
            phase: 'prepare',
            file,
            bytes,
            status: 'success',
            message: '',
          });
        } catch (error) {
          const message = this.client.redact(
            error instanceof Error ? error.message : String(error),
          );
          (/\.md$/i.test(file) ? issues : attachmentIssues).push(
            `${file}: ${message}`,
          );
          result.files.push({
            path: file,
            status: 'failed',
            url: null,
            message,
          });
          report({
            phase: 'prepare',
            file,
            bytes,
            status: 'failed',
            message,
          });
        }
      }
      const finish = async (): Promise<SyncResult> => {
        try {
          // Links to other selected tasks use confirmed mappings only; never enlarge material scope.
          for (const item of prepared) {
            if (item.material.kind === 'file') {
              result.files.push({
                path: item.file,
                status: 'success',
                url: item.material.url,
                message: '',
              });
              continue;
            }
            try {
              report({
                phase: 'body',
                file: item.file,
                bytes: item.bytes,
                status: 'start',
                message: '',
              });
              const published = await this.documents.publish({
                root: project,
                file: item.file,
                identity: item.identity,
                material: item.material,
                links,
                selected: new Set(materials.files),
                save,
              });
              issues.push(...published.issues);
              attachmentIssues.push(...published.attachmentIssues);
              notes.push(...published.notes);
              item.material.status =
                published.issues.length || published.attachmentIssues.length
                  ? 'partial'
                  : 'success';
              item.material.message = [
                ...published.issues,
                ...published.attachmentIssues,
                ...published.notes,
              ].join('; ');
            } catch (error) {
              item.material.status = 'failed';
              item.material.message = this.client.redact(
                error instanceof Error ? error.message : String(error),
              );
              issues.push(`${item.file}: ${item.material.message}`);
            }
            save();
            report({
              phase: 'body',
              file: item.file,
              bytes: item.bytes,
              status: item.material.status === 'failed' ? 'failed' : 'success',
              message: item.material.message,
            });
            result.files.push({
              path: item.file,
              status: item.material.status,
              url: item.material.url,
              message: item.material.message,
            });
          }
          result.parts.body = issues.length ? 'partial' : 'success';
          result.parts.attachments = attachmentIssues.length
            ? 'partial'
            : 'success';
          // 线上主要需求是能读计划正文：正文可读即视为提交成功；
          // 上下文附件由分项状态和文案单独暴露，不把整条记录降级。
          const successful = !issues.length;
          const finished = new Date().toISOString();
          const backup = this.store
            .results(project.id, task.taskId)
            .find((item) => item.destination === 'git');
          const summary: string[] = [];
          if (issues.length) summary.push(collapse(issues));
          if (attachmentIssues.length)
            summary.push(
              `${attachmentIssues.length} 项附件未随飞书交付（完整上下文以原件或 Git 为准）：${collapse(attachmentIssues)}`,
            );
          if (!summary.length)
            summary.push(
              '字段、正文、图表和必要附件已发布；查看者权限仍需实际验收',
            );
          if (notes.length)
            summary.push(`${notes.length} 处引用降级为路径说明`);
          result.message = summary.join('；');
          writingFields = true;
          await this.records.update(record, {
            ...fields,
            folder_url: { text: '任务文件夹', link: folder.url },
            document_url: result.url
              ? { text: 'README', link: result.url }
              : null,
            backup_url: backup?.url
              ? { text: 'Git 备份', link: backup.url }
              : null,
            backup_commit: backup?.version ?? null,
            backup_status: statusLabel(backup?.status ?? 'not_configured'),
            fields_status: statusLabel('success'),
            body_status: statusLabel(result.parts.body),
            attachments_status: statusLabel(result.parts.attachments),
            last_sync_at: successful
              ? Date.parse(finished)
              : previous?.lastSuccessAt
                ? Date.parse(previous.lastSuccessAt)
                : null,
            sync_message: result.message,
          });
          result.status = successful ? 'success' : 'partial';
          if (successful) result.lastSuccessAt = finished;
        } catch (error) {
          result.status = Object.values(result.parts).includes('success')
            ? 'partial'
            : 'failed';
          if (writingFields) result.parts.fields = 'failed';
          result.message = this.client.redact(
            error instanceof Error ? error.message : String(error),
          );
        }
        save();
        commit(result);
        return result;
      };
      if (prepareOnly) {
        this.prepared.set(cacheKey, finish);
        return result;
      }
      return finish();
    } catch (error) {
      result.status = Object.values(result.parts).includes('success')
        ? 'partial'
        : 'failed';
      if (writingFields) result.parts.fields = 'failed';
      result.message = this.client.redact(
        error instanceof Error ? error.message : String(error),
      );
    }
    save();
    commit(result);
    if (prepareOnly) this.prepared.set(cacheKey, () => Promise.resolve(result));
    return result;
  }
}
