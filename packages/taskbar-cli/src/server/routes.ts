import { z } from 'zod';
import { TaskApplication, ApplicationError } from '../application/tasks.js';
import { endpoints } from '../api/schemas.js';

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ApplicationError(
      result.error.issues
        .map((issue) => `${issue.path.join('.') || '参数'}: ${issue.message}`)
        .join('; '),
    );
  return result.data;
}

export async function apiRoute(
  app: TaskApplication,
  method: string,
  url: URL,
  body: () => Promise<unknown>,
) {
  const route = Object.entries(endpoints).find(
    ([, endpoint]) =>
      endpoint.method.toUpperCase() === method &&
      endpoint.path === url.pathname,
  )?.[0];
  const query: Record<string, unknown> = Object.fromEntries(url.searchParams);
  switch (route) {
    case 'projects':
      parse(endpoints.projects.query, query);
      return { projects: app.projects() };
    case 'modules':
      return app.modules(parse(endpoints.modules.query, query).projectId);
    case 'tasks': {
      if (query.unclassified === 'true') query.unclassified = true;
      else if (query.unclassified === 'false') query.unclassified = false;
      const selected = parse(endpoints.tasks.query, query);
      if (selected.module && selected.unclassified)
        throw new ApplicationError('module 与 unclassified 不能同时指定');
      return app.tasks(selected);
    }
    case 'task': {
      const selected = parse(endpoints.task.query, query);
      return app.detail(selected.projectId, selected.taskId);
    }
    case 'priority': {
      const selected = parse(endpoints.priority.body, await body());
      return app.setPriority(
        selected.projectId,
        selected.taskId,
        selected.priority,
      );
    }
    case 'material': {
      const selected = parse(endpoints.material.query, query);
      return {
        file: selected.path,
        bytes: await app.material(
          selected.projectId,
          selected.taskId,
          selected.path,
        ),
      };
    }
    case 'preview': {
      const selected = parse(endpoints.preview.body, await body());
      if (selected.module && selected.unclassified)
        throw new ApplicationError('module 与 unclassified 不能同时指定');
      return app.preview(selected);
    }
    case 'sync':
      parse(endpoints.sync.body, await body());
      throw new ApplicationError('同步执行尚未接入；请先使用同步预览', 501);
    case 'status':
      parse(endpoints.status.query, query);
      return app.syncStatus();
    default:
      throw new ApplicationError('接口或请求方法不存在', 404);
  }
}
