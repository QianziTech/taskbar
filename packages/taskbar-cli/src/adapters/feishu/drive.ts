import path from 'node:path';
import { readFileSync } from 'node:fs';
import { sourcePath, type SourceRoot } from '../../paths.js';
import type { FeishuTaskState } from '../../sync-state.js';
import {
  FeishuClient,
  FeishuError,
  identifier,
  object,
  rows,
  type ObjectData,
} from './client.js';

export class Drive {
  constructor(
    readonly client: FeishuClient,
    private state: FeishuTaskState,
    private save: () => void,
  ) {}
  async children(parent: string) {
    return this.client.list(
      `/drive/v1/files?folder_token=${encodeURIComponent(parent)}&page_size=200`,
      'files',
    );
  }
  async metadata(token: string, type: string) {
    const result = await this.client.request(
      'POST',
      '/drive/v1/metas/batch_query',
      { request_docs: [{ doc_token: token, doc_type: type }], with_url: true },
      true,
    );
    if (rows(result.failed_list ?? []).length)
      throw new FeishuError(`无法读取 ${type} ${token}，检查资源权限`);
    const meta = rows(result.metas)[0];
    if (!meta || meta.doc_token !== token)
      throw new FeishuError('资源元数据缺失或不匹配');
    return meta;
  }
  async candidate(parent: string, name: string, type: string) {
    const candidates = (await this.children(parent)).filter(
      (item) => item.name === name,
    );
    if (candidates.length > 1 || candidates.some((item) => item.type !== type))
      throw new FeishuError(`远端同名对象冲突: ${name}`);
    return candidates[0];
  }
  async create(key: string, action: () => Promise<ObjectData>) {
    if (this.state.creating.includes(key))
      throw new FeishuError(
        `创建结果未知且尚未找到对象: ${key}；请核对远端后重试`,
      );
    this.state.creating.push(key);
    this.save();
    try {
      return await action();
    } catch (error) {
      if (error instanceof FeishuError && !error.uncertain) this.confirmed(key);
      throw error;
    }
  }
  confirmed(key: string) {
    this.state.creating = this.state.creating.filter((item) => item !== key);
    this.save();
  }
  async folder(parent: string, name: string) {
    const key = `folder:${parent}/${name}`;
    const existing = await this.candidate(parent, name, 'folder');
    if (existing) {
      this.confirmed(key);
      return {
        token: identifier(existing.token),
        url: identifier(existing.url),
      };
    }
    const result = await this.create(key, () =>
      this.client.request('POST', '/drive/v1/files/create_folder', {
        folder_token: parent,
        name,
      }),
    );
    const folder = {
      token: identifier(result.token),
      url: identifier(result.url),
    };
    this.confirmed(key);
    return folder;
  }
  async directories(base: string, relative: string) {
    let token = base;
    for (const part of relative
      .split('/')
      .filter((part) => part && part !== '.'))
      token = (await this.folder(token, part)).token;
    return token;
  }
  async taskFolder(relative: string, recovered?: string) {
    const parent = await this.directories(
      this.client.config.folderToken,
      path.posix.dirname(relative),
    );
    const name = path.posix.basename(relative);
    if (!this.state.folder && recovered) {
      const url = new URL(recovered);
      if (
        url.origin !== new URL(this.client.config.documentUrlBase).origin ||
        !/^\/drive\/folder\/[A-Za-z0-9_-]+$/.test(url.pathname)
      )
        throw new FeishuError('记录中的任务目录链接不属于当前租户');
      const token = identifier(url.pathname.split('/').at(-1));
      const meta = await this.metadata(token, 'folder');
      this.state.folder = {
        token,
        url: identifier(meta.url),
        path: relative,
        parent,
      };
      this.save();
    }
    const folder = this.state.folder;
    if (folder) {
      if (folder.moveTask) {
        const status = await this.client.request(
          'GET',
          `/drive/v1/files/task_check?task_id=${encodeURIComponent(folder.moveTask)}`,
        );
        if (status.status !== 'success')
          throw new FeishuError(
            `任务目录移动${status.status === 'fail' ? '失败' : '仍在执行'}，稍后重试`,
          );
        delete folder.moveTask;
        this.save();
      }
      if (
        folder.path !== relative ||
        !(await this.children(parent)).some(
          (item) => item.token === folder.token && item.name === name,
        )
      ) {
        const collision = await this.candidate(parent, name, 'folder');
        if (collision && collision.token !== folder.token)
          throw new FeishuError('任务目录移动目标已有同名文件夹');
        if (
          !(await this.children(parent)).some(
            (item) => item.token === folder.token,
          )
        ) {
          const moved = await this.client.request(
            'POST',
            `/drive/v1/files/${folder.token}/move`,
            { type: 'folder', folder_token: parent },
          );
          if (moved.task_id) {
            folder.moveTask = identifier(moved.task_id);
            this.save();
            const status = await this.client.request(
              'GET',
              `/drive/v1/files/task_check?task_id=${encodeURIComponent(folder.moveTask)}`,
            );
            if (status.status !== 'success')
              throw new FeishuError('任务目录移动尚未成功，稍后重试');
            delete folder.moveTask;
          }
        }
        await this.client.request(
          'PATCH',
          `/drive/v1/files/${folder.token}?type=folder`,
          { new_title: name },
          true,
        );
        folder.path = relative;
        folder.parent = parent;
        this.save();
      }
      return folder;
    }
    const created = await this.folder(parent, name);
    this.state.folder = { ...created, path: relative, parent };
    this.save();
    return this.state.folder;
  }
  async upload(
    root: SourceRoot,
    relative: string,
    parent: string,
    previous?: string,
  ) {
    const bytes = readFileSync(sourcePath(root, relative));
    if (!bytes.length || bytes.length > 20 * 1024 * 1024)
      throw new FeishuError(
        `${relative}: 当前上传支持 1 字节至 20 MB，未交付此附件`,
      );
    const form = new FormData();
    form.set('file_name', path.posix.basename(relative));
    form.set('parent_type', 'explorer');
    form.set('parent_node', parent);
    form.set('size', String(bytes.length));
    if (previous) form.set('file_token', previous);
    form.set('file', new Blob([bytes]), path.posix.basename(relative));
    const result = await this.client.request(
      'POST',
      '/drive/v1/files/upload_all',
      form,
    );
    const token = identifier(result.file_token);
    if (previous && token !== previous)
      throw new FeishuError('附件覆盖返回不同 token，停止标记成功');
    const meta = await this.metadata(token, 'file');
    return { token, url: identifier(meta.url) };
  }
  async document(parent: string, name: string, key: string) {
    const existing = await this.candidate(parent, name, 'docx');
    if (existing)
      return {
        token: identifier(existing.token),
        url: identifier(existing.url),
        existing: true,
      };
    const created = await this.create(`doc:${key}`, () =>
      this.client.request('POST', '/docx/v1/documents', {
        folder_token: parent,
        title: name,
      }),
    );
    const token = identifier(object(created.document).document_id);
    return {
      token,
      url: this.client.config.documentUrlBase + token,
      existing: false,
    };
  }
}
