import type { Context } from '@deepseek-ai/cordis';
import { clientRequestSchema } from '@deepseek-ai/dsh-client-connection';
import Schema from '@deepseek-ai/schemastery';
import { query, type QueryConfig } from './query.js';
import {
  listWorkspaces,
  saveWorkspace,
  removeWorkspace,
  detectWorkspace,
  type Installation,
} from './profile.js';

export const name = 'taskbar-panel';
export const inject = ['connection', 'loader', 'profileContext'];
export const Config = Schema.object({
  node: Schema.string().description(
    'Node executable; defaults to the Host runtime',
  ),
  cliEntry: Schema.string().description(
    'Optional absolute TaskBar cli.js entry',
  ),
  configPath: Schema.string().description(
    'Optional TaskBar configuration file',
  ),
  timeoutMs: Schema.number().min(100).default(30000),
  python: Schema.string().description('Optional docgov installation default'),
  hookScript: Schema.string().description(
    'Optional docgov hook_entry.py installation default',
  ),
});

export function apply(ctx: Context, config: QueryConfig & Installation) {
  const lifetime = new AbortController();
  // Existing CLI readers refresh one SQLite index. Serialize this Host's reads to avoid writer contention.
  let queries = Promise.resolve();
  ctx.effect(() => () => lifetime.abort());
  for (const operation of [
    'projects',
    'modules',
    'tasks',
    'detail',
    'read',
    'image',
    'open',
    'workspaces',
    'workspace-save',
    'workspace-remove',
    'workspace-detect',
  ]) {
    ctx.effect(
      () =>
        ctx.connection.fetch.register({
          path: `/api/taskbar/${operation}`,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            let body: unknown;
            try {
              body = await request.json();
            } catch {
              return Response.json(
                { error: 'Request body must be JSON' },
                { status: 400 },
              );
            }
            const parsed = clientRequestSchema.safeParse(body);
            if (!parsed.success)
              return Response.json(
                { error: 'Invalid RPC request' },
                { status: 400 },
              );
            if (parsed.data.method !== `taskbar/${operation}`)
              return Response.json(
                { error: 'RPC method does not match endpoint' },
                { status: 400 },
              );
            const { rpcId, payload: input } = parsed.data;
            const reply = (result: unknown) =>
              Response.json({ type: 'server-response', rpcId, result });
            try {
              // Connection exact routes retain the Host's authentication and owner-only policy.
              const active = AbortSignal.any([request.signal, lifetime.signal]);
              active.throwIfAborted();
              let value: unknown;
              if (operation === 'workspaces') value = listWorkspaces(ctx);
              else if (operation === 'workspace-save')
                value = await saveWorkspace(ctx, input, config, active);
              else if (operation === 'workspace-remove')
                value = await removeWorkspace(ctx, input, active);
              else if (operation === 'workspace-detect')
                value = await detectWorkspace(ctx, input, config, active);
              else {
                const pending = queries.then(() =>
                  query(config, operation, input, active),
                );
                queries = pending.then(
                  () => undefined,
                  () => undefined,
                );
                value = await pending;
              }
              return reply({ ok: true, value });
            } catch (error) {
              return reply({
                ok: false,
                error: {
                  code: 'taskbar/error',
                  message:
                    error instanceof Error ? error.message : String(error),
                  details: {},
                },
              });
            }
          },
        }),
      `taskbar: ${operation}`,
    );
  }
}
