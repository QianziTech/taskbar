import createClient from 'openapi-fetch';
import type { paths } from './schema';
import type { Selection, Task, FeishuConfig } from './types';

const client = createClient<paths>();

function value<T>(result: {
  data?: T;
  error?: { error: string };
  response: Response;
}): T {
  if (result.error || result.data === undefined)
    throw new Error(
      result.error?.error ?? `读取失败 (${result.response.status})`,
    );
  return result.data;
}

export const api = {
  projects: async () => value(await client.GET('/api/projects')),
  modules: async (projectId: string) =>
    value(
      await client.GET('/api/modules', { params: { query: { projectId } } }),
    ),
  tasks: async (selection: Selection = {}) =>
    value(await client.GET('/api/tasks', { params: { query: selection } })),
  task: async (projectId: string, taskId: string) =>
    value(
      await client.GET('/api/task', {
        params: { query: { projectId, taskId } },
      }),
    ),
  priority: async (
    projectId: string,
    taskId: string,
    priority: Task['priority'],
  ) =>
    value(
      await client.POST('/api/task/priority', {
        body: { projectId, taskId, priority },
      }),
    ),
  preview: async (selection: Selection) =>
    value(await client.POST('/api/sync/preview', { body: selection })),
  sync: async (selection: Selection) =>
    value(await client.POST('/api/sync', { body: selection })),
  status: async (selection: Selection = {}) =>
    value(
      await client.GET('/api/sync/status', { params: { query: selection } }),
    ),
  progress: async () => value(await client.GET('/api/sync/progress')),
  feishu: async (projectId: string) =>
    value(
      await client.GET('/api/integrations/feishu', {
        params: { query: { projectId } },
      }),
    ),
  configureFeishu: async (projectId: string, config: FeishuConfig) =>
    value(
      await client.PUT('/api/integrations/feishu', {
        body: { projectId, config },
      }),
    ),
  checkFeishu: async (projectId: string) =>
    value(
      await client.POST('/api/integrations/feishu/check', {
        body: { projectId },
      }),
    ),
  settingsFeishu: async () => value(await client.GET('/api/settings/feishu')),
  configureBoardViews: async (projectId: string) =>
    value(
      await client.POST('/api/integrations/feishu/views', {
        body: { projectId },
      }),
    ),
  browseDrive: async (folder?: string) =>
    value(
      await client.GET('/api/settings/feishu/drive', {
        params: { query: folder ? { folder } : {} },
      }),
    ),
  createDriveFolder: async (body: { name: string; parent?: string }) =>
    value(await client.POST('/api/settings/feishu/drive/folder', { body })),
  createDriveBase: async (body: { name: string; folder?: string }) =>
    value(await client.POST('/api/settings/feishu/base', { body })),
  saveSettingsFeishu: async (body: {
    appId?: string;
    identity?: 'app' | 'user';
    tenantDomain?: string;
    appSecret?: string;
  }) => value(await client.PUT('/api/settings/feishu', { body })),
  clearSecret: async () =>
    value(await client.POST('/api/settings/feishu/clear-secret', { body: {} })),
  feishuLogin: async () =>
    value(await client.POST('/api/settings/feishu/login', { body: {} })),
  feishuLoginComplete: async (deviceCode: string) =>
    value(
      await client.POST('/api/settings/feishu/login/complete', {
        body: { deviceCode },
      }),
    ),
  feishuToken: async (accessToken: string) =>
    value(
      await client.POST('/api/settings/feishu/token', {
        body: { accessToken },
      }),
    ),
  feishuLogout: async () =>
    value(await client.POST('/api/settings/feishu/logout', { body: {} })),
  inspectDestination: async (body: {
    base: string;
    tableId?: string;
    folder: string;
  }) => value(await client.POST('/api/integrations/feishu/inspect', { body })),
  importDestination: async (body: {
    projectId: string;
    base: string;
    tableId?: string;
    folder: string;
    enabled?: boolean;
    createMissingFields?: boolean;
  }) => value(await client.POST('/api/integrations/feishu/import', { body })),
  material: async (projectId: string, taskId: string, path: string) => {
    const result = await client.GET('/api/material', {
      params: { query: { projectId, taskId, path } },
      parseAs: 'text',
    });
    if (!result.response.ok)
      throw new Error(`读取材料失败 (${result.response.status})`);
    return result.data ?? '';
  },
};
