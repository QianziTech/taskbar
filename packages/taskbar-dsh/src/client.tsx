import type { Context } from '@deepseek-ai/cordis';
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client';
import type {} from '@deepseek-ai/dsh-client-ui-layout/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client';
import type {} from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import { IconClockOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import { Panel } from './client/Panel.js';
import { createCall } from './client/shared/request.js';

export const inject = ['slots', 'connection'];

export function apply(ctx: Context & { connection: ConnectionHandle }) {
  const call = createCall(ctx.connection);
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      { name: 'main', key: 'taskbar', inject: () => ({ call }) },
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
