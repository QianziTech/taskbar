import { z } from 'zod';
import { TaskApplication, ApplicationError } from '../application/tasks.js';
import { endpoints } from '../api/schemas.js';
import {
  feishuSettings,
  saveFeishuSettings,
  checkFeishu,
} from '../application/feishu.js';
import {
  apply,
  browse,
  clearSecret,
  completeLogin,
  configureBoardViews,
  createBase,
  createFolder,
  importToken,
  inspect,
  integrationView,
  logout,
  saveIntegration,
  startLogin,
} from '../application/feishu-setup.js';
import { syncProgress } from '../application/sync.js';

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
    case 'sync': {
      const selected = parse(endpoints.sync.body, await body());
      const operation = app.startSync(selected);
      void operation.completion.catch((error: unknown) =>
        console.error(
          '同步执行失败:',
          error instanceof Error ? error.message : String(error),
        ),
      );
      return { accepted: true as const };
    }
    case 'status':
      return app.syncStatus(parse(endpoints.status.query, query));
    case 'progress':
      parse(endpoints.progress.query, query);
      return syncProgress(app.configPath);
    case 'feishuSettings':
      return feishuSettings(
        app.configPath,
        parse(endpoints.feishuSettings.query, query).projectId,
      );
    case 'feishuConfigure': {
      const selected = parse(endpoints.feishuConfigure.body, await body());
      return saveFeishuSettings(
        app.configPath,
        selected.projectId,
        selected.config,
      );
    }
    case 'feishuCheck':
      return checkFeishu(
        app.configPath,
        parse(endpoints.feishuCheck.body, await body()).projectId,
      );
    case 'feishuInspect':
      return inspect(
        app.configPath,
        parse(endpoints.feishuInspect.body, await body()),
      );
    case 'feishuImport': {
      const selected = parse(endpoints.feishuImport.body, await body());
      const { projectId, ...input } = selected;
      return apply(app.configPath, projectId, input);
    }
    case 'feishuIntegration':
      return integrationView(app.configPath);
    case 'feishuIntegrationSave':
      return saveIntegration(
        app.configPath,
        parse(endpoints.feishuIntegrationSave.body, await body()),
      );
    case 'feishuClearSecret':
      return clearSecret(app.configPath);
    case 'feishuLogin':
      return startLogin(app.configPath);
    case 'feishuBoardViews':
      return configureBoardViews(
        app.configPath,
        parse(endpoints.feishuBoardViews.body, await body()).projectId,
      );
    case 'feishuLoginComplete':
      return completeLogin(
        app.configPath,
        parse(endpoints.feishuLoginComplete.body, await body()).deviceCode,
      );
    case 'feishuToken':
      return importToken(
        app.configPath,
        parse(endpoints.feishuToken.body, await body()).accessToken,
      );
    case 'feishuLogout':
      return logout(app.configPath);
    case 'feishuDrive':
      return browse(app.configPath, parse(endpoints.feishuDrive.query, query));
    case 'feishuCreateFolder':
      return createFolder(
        app.configPath,
        parse(endpoints.feishuCreateFolder.body, await body()),
      );
    case 'feishuCreateBase':
      return createBase(
        app.configPath,
        parse(endpoints.feishuCreateBase.body, await body()),
      );
    default:
      throw new ApplicationError('接口或请求方法不存在', 404);
  }
}
