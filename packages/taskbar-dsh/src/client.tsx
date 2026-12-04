import type { Context } from '@deepseek-ai/cordis';
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client';
import type {} from '@deepseek-ai/dsh-client-ui-layout/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client';
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client';
import { IconClockOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import { Panel } from './client/Panel.js';
import { createCall } from './client/shared/request.js';
import type { Task } from './contracts.js';
import { taskPrompt } from './client/tasks/presentation.js';

export const inject = ['slots', 'connection', 'uiWorkspace', 'workspaces'];

export function apply(ctx: Context & { connection: ConnectionHandle }) {
  const call = createCall(ctx.connection);
  const startTask = async (task: Task, root: string) => {
    const prompt = taskPrompt(task);
    const normalize = (path: string) =>
      path.replaceAll('\\', '/').replace(/\/$/, '').toLocaleLowerCase();
    const workspace = ctx.workspaces.list
      .getSnapshot()
      .items.find((item) => normalize(item.path) === normalize(root));
    if (!prompt || !workspace)
      throw new Error('此任务不具备启动条件，或项目尚未加入 DSH 工作区。');
    ctx.uiWorkspace.startSession(workspace.workspaceId, {
      prompt,
      whenDraftExists: 'append',
    });
  };
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      { name: 'main', key: 'taskbar', inject: () => ({ call, startTask }) },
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
