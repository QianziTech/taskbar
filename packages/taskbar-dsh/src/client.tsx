import type { Context } from '@deepseek-ai/cordis';
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client';
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client';
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client';
import { IconClockOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import { Panel } from './client/Panel.js';
import { createCall } from './client/shared/request.js';
import type { Project, Task, TaskList } from './contracts.js';
import {
  taskPrompt,
  workspacePath,
  type Reading,
} from './client/tasks/presentation.js';

export const inject = [
  'slots',
  'connection',
  'uiWorkspace',
  'workspaces',
  'layout',
];

export function apply(ctx: Context & { connection: ConnectionHandle }) {
  const call = createCall(ctx.connection);
  let pending: Reading | undefined;
  ctx.provide('taskbarReader', {
    async open(
      root: string,
      readme: string,
      file: string,
      signal: AbortSignal,
    ) {
      const { projects } = await call<{ projects: Project[] }>(
        'projects',
        {},
        signal,
      );
      const matches = projects.filter(
        (project) => workspacePath(project.root) === workspacePath(root),
      );
      if (matches.length !== 1)
        throw new Error('无法唯一匹配 TaskBar 项目，请在侧栏选择项目。');
      const project = matches[0];
      const { tasks } = await call<TaskList>(
        'tasks',
        { project: project.id },
        signal,
      );
      signal.throwIfAborted();
      const task = tasks.find(
        (item) =>
          workspacePath(
            project.root.replace(/[\\/]+$/, '') + '/' + item.readme,
          ) === workspacePath(readme),
      );
      if (!task || task.conflicts.length)
        throw new Error('此任务未在 TaskBar 登记或存在身份冲突。');
      pending = {
        task,
        file: task.readme.slice(0, task.readme.lastIndexOf('/') + 1) + file,
        anchor: '',
      };
      ctx.layout.selectPanel('taskbar' as MainPanelId);
    },
  });
  const clearInitial = () => {
    pending = undefined;
  };
  const startTask = async (task: Task, root: string, workspaceId: string) => {
    const prompt = taskPrompt(task);
    const workspace = ctx.workspaces.list
      .getSnapshot()
      .items.find((item) => item.workspaceId === workspaceId);
    if (!prompt) throw new Error('此任务不具备启动条件。');
    if (
      !workspace ||
      !root ||
      workspacePath(workspace.path) !== workspacePath(root)
    )
      throw new Error('工作区已变更，请重新选择。');
    ctx.uiWorkspace.startSession(workspace.workspaceId, {
      prompt,
      whenDraftExists: 'append',
    });
  };
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: 'taskbar',
        inject: () => ({ call, startTask, initial: pending, clearInitial }),
      },
      Panel,
    ),
  );
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'taskbar',
        order: 15,
        label: () => 'TaskBar',
      },
      IconClockOutlineRegular,
    ),
  );
}
