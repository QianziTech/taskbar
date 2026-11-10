import createClient from 'openapi-fetch';
import type { paths } from './schema';
import type { Selection, Task } from './types';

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
