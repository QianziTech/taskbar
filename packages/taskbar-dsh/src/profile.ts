import { readFile, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-hmr';
import {
  composeEntries,
  loadProfileDirectory,
  readProfilePatches,
  reconcileProfilePatches,
} from '@deepseek-ai/dsh-app-boot';
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader';
import {
  entryListSchema,
  type PatchOptions,
} from '@deepseek-ai/cordis-plugin-include';
import yaml from 'js-yaml';
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write';
import { isMap, isSeq, parseDocument, Scalar, visit } from 'yaml';
import { z } from 'zod';
import {
  workspaceInput,
  type WorkspaceList,
  type WorkspaceInput,
} from './contracts.js';
import { runJson } from './query.js';

export const HOOK = 'taskbar-docgov-dsh';
const hookConfig = z
  .object({
    python: z.string().min(1),
    hookScript: z.string().min(1),
    workspaceRoot: z.string().optional(),
    docsRoot: z.string().optional(),
    scope: z.enum(['workspace', 'global']).optional(),
  })
  .passthrough();
type HookConfig = z.infer<typeof hookConfig>;
export interface Installation {
  python?: string;
  hookScript?: string;
}
const phases = [
  'pending',
  'loading',
  'active',
  'failed',
  'disposed',
  'unloading',
];

function rows(ctx: Context): EntryOptions[] {
  return composeEntries([readProfilePatches('dsh', ctx.profileContext)]);
}
function owned(ctx: Context) {
  return rows(ctx).filter((row) => row.name === HOOK);
}
function key(value: string) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function listWorkspaces(ctx: Context): WorkspaceList {
  return {
    profile: ctx.profileContext.name,
    documentPath: ctx.profileContext.patchPath,
    canAdd: true,
    workspaces: owned(ctx)
      .filter((row) => row.config && Object.keys(row.config).length)
      .map((row) => {
        const config = hookConfig.parse(row.config);
        const entry = [...ctx.loader.entries()].find(
          (entry) => entry.options.id === row.id && entry.options.name === HOOK,
        );
        const loaded =
          entry !== undefined &&
          isDeepStrictEqual(entry.options.config, row.config) &&
          entry.disabled === Boolean(row.disabled);
        const phase = !loaded
          ? 'reload-required'
          : row.disabled
            ? 'disabled'
            : phases[entry.fiber?.state ?? 0];
        return {
          id: row.id,
          workspaceRoot: config.workspaceRoot ?? '',
          docsRoot: config.docsRoot ?? '',
          scope: config.scope ?? 'workspace',
          enabled: !row.disabled,
          phase,
        };
      }),
  };
}

async function directory(value: string, label: string) {
  if (!path.isAbsolute(value)) throw new Error(`${label}必须是绝对路径`);
  if (!(await stat(value)).isDirectory())
    throw new Error(`${label}不是目录: ${value}`);
  return realpath(value);
}

async function installation(
  ctx: Context,
  input: WorkspaceInput,
  defaults: Installation,
): Promise<HookConfig> {
  const current = input.id
    ? owned(ctx).find((row) => row.id === input.id)
    : undefined;
  if (input.id && !current) throw new Error('工作区条目不存在或不属于本插件');
  const existing = current?.config
    ? hookConfig.parse(current.config)
    : undefined;
  const template = owned(ctx)
    .map((row) => hookConfig.safeParse(row.config))
    .find((result) => result.success)?.data;
  // Prefer this workspace's installed skill. Editing an existing row keeps its installation choice.
  const local = path.join(
    input.workspaceRoot,
    '.agents/skills/documentation-governance/scripts/hook_entry.py',
  );
  const localExists = await stat(local).then(
    (item) => item.isFile(),
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
  const hookScript =
    existing?.hookScript ??
    (localExists ? local : (defaults.hookScript ?? template?.hookScript));
  const python =
    existing?.python ?? defaults.python ?? template?.python ?? 'python';
  if (!hookScript)
    throw new Error(
      '未找到 documentation-governance skill；请先在此工作区安装 skill，或由安装配置指定 hookScript。',
    );
  if (!path.isAbsolute(hookScript) || !(await stat(hookScript)).isFile())
    throw new Error('Hook 安装路径无效');
  return {
    ...existing,
    python,
    hookScript,
    workspaceRoot: input.workspaceRoot,
    scope: input.scope,
    ...(input.docsRoot ? { docsRoot: input.docsRoot } : {}),
  };
}

export async function detectWorkspace(
  ctx: Context,
  value: unknown,
  defaults: Installation,
  signal: AbortSignal,
) {
  const input = workspaceInput.parse(value);
  await directory(input.workspaceRoot, '工作区');
  const config = await installation(ctx, input, defaults);
  const script = path.join(path.dirname(config.hookScript), 'docgov.py');
  const args = [script, '--json'];
  if (input.docsRoot)
    args.push('--docs-root', path.resolve(input.workspaceRoot, input.docsRoot));
  args.push(
    'detect-workspace',
    '--cwd',
    input.workspaceRoot,
    '--harness',
    'dsh',
  );
  if (input.scope === 'workspace')
    args.push('--workspace-root', input.workspaceRoot);
  return runJson(config.python, args, signal);
}

/** Edit only this bundle's Hook rows using the same profile lock, composition and reload path as DSH. */
export async function saveWorkspace(
  ctx: Context,
  value: unknown,
  defaults: Installation,
  signal: AbortSignal,
) {
  const input = workspaceInput.parse(value);
  input.workspaceRoot = await directory(input.workspaceRoot, '工作区');
  if (input.docsRoot)
    input.docsRoot = await directory(
      path.resolve(input.workspaceRoot, input.docsRoot),
      '文档根',
    );
  const config = await installation(ctx, input, defaults);
  if (!input.docsRoot) delete config.docsRoot;
  return editProfile(ctx, signal, (document, allRows) => {
    const hooks = allRows.filter((row) => row.name === HOOK);
    const duplicate = hooks.find((row) => {
      const parsed = hookConfig.safeParse(row.config);
      return (
        parsed.success &&
        parsed.data.workspaceRoot &&
        key(parsed.data.workspaceRoot) === key(input.workspaceRoot)
      );
    });
    if (duplicate && input.id && duplicate.id !== input.id)
      throw new Error('此工作区已有 Hook 条目，请编辑已有条目');
    const id = input.id ?? duplicate?.id ?? `taskbar-workspace-${randomUUID()}`;
    if (input.id && !hooks.some((row) => row.id === id))
      throw new Error('工作区条目不存在或不属于本插件');
    if (
      input.enabled &&
      hooks.some(
        (row) =>
          row.id !== id &&
          !row.disabled &&
          (input.scope === 'global' ||
            hookConfig.parse(row.config).scope === 'global'),
      )
    )
      throw new Error(
        '全局模式与其他启用的 Hook 范围重叠；请先停用其他条目，避免重复注入。',
      );
    if (hooks.some((row) => row.id === id)) {
      document.add({ id, name: HOOK, disabled: !input.enabled, config });
    } else {
      document.add({
        insert: [{ id, name: HOOK, disabled: !input.enabled, config }],
      });
    }
    return { id, expected: { ...config }, disabled: !input.enabled };
  });
}

export async function removeWorkspace(
  ctx: Context,
  value: unknown,
  signal: AbortSignal,
) {
  const { id } = z
    .object({ id: z.string().min(1) })
    .strict()
    .parse(value);
  return editProfile(ctx, signal, (document, allRows) => {
    if (!allRows.some((row) => row.id === id && row.name === HOOK))
      throw new Error('工作区条目不存在或不属于本插件');
    if (!isSeq(document.contents)) throw new Error('Profile patch 必须是列表');
    // Remove only our matching insertion/overrides, retaining neighboring plugin rows and comments.
    for (let index = document.contents.items.length - 1; index >= 0; index--) {
      const row = document.contents.items[index];
      if (!isMap(row)) continue;
      const insertion = row.get('insert');
      if (isSeq(insertion)) {
        for (let n = insertion.items.length - 1; n >= 0; n--) {
          const item = insertion.items[n];
          if (isMap(item) && item.get('id') === id && item.get('name') === HOOK)
            insertion.delete(n);
        }
        if (!insertion.items.length) document.delete(index);
      } else if (
        row.get('id') === id &&
        (!row.has('name') || row.get('name') === HOOK)
      )
        document.delete(index);
    }
    // DSH patches cannot delete bundle-owned rows. Return their empty disabled template.
    const loaded = loadProfileDirectory(
      'dsh',
      ctx.profileContext.dir,
      ctx.profileContext.installAnchor,
    );
    const inherited = composeEntries(
      loaded.layers.map((layer) => layer.patches),
    ).some((row) => row.id === id && row.name === HOOK);
    if (inherited) document.add({ id, name: HOOK, disabled: true, config: {} });
    return { id, remove: true };
  });
}

type EditResult = {
  id: string;
  expected?: HookConfig;
  disabled?: boolean;
  remove?: boolean;
};
async function editProfile(
  ctx: Context,
  signal: AbortSignal,
  change: (
    document: ReturnType<typeof parseDocument>,
    rows: EntryOptions[],
  ) => EditResult,
) {
  const profile = ctx.profileContext;
  const run = () =>
    withFileLock(
      path.join(profile.dir, 'package.json'),
      async () => {
        signal.throwIfAborted();
        const before = await readFile(profile.patchPath, 'utf8');
        const document = parseDocument(before, {
          customTags: [
            { tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value },
          ],
        });
        if (document.errors.length) throw document.errors[0];
        if (!isSeq(document.contents))
          throw new Error('Profile patch 必须是列表');
        document.contents.flow = false;
        const result = change(document, rows(ctx));
        // Consolidate our literal overrides so repeated saves do not accumulate patch entries.
        const last = document.contents.items.length - 1;
        for (let i = last - 1; i >= 0; i--) {
          const item = document.contents.items[i];
          if (
            isMap(item) &&
            document.getIn([i, 'id']) === result.id &&
            !item.has('insert') &&
            (!item.has('name') || document.getIn([i, 'name']) === HOOK)
          ) {
            const keys = item.items.map((pair) => String(pair.key));
            if (
              keys.every((key) =>
                ['id', 'name', 'config', 'disabled', 'remove'].includes(key),
              )
            )
              document.delete(i);
          }
        }
        visit(document, {
          Map(_key, node) {
            if (
              node.items.length !== 1 ||
              typeof node.get('__jsExpr') !== 'string'
            )
              return;
            const expression = new Scalar(node.get('__jsExpr'));
            expression.tag = 'tag:yaml.org,2002:js';
            return expression;
          },
        });
        const loaded = loadProfileDirectory(
          'dsh',
          profile.dir,
          profile.installAnchor,
        );
        const patches = readProfilePatches('dsh', profile, {
          ...loaded,
          patches: yaml.load(String(document), {
            schema: entryListSchema,
          }) as PatchOptions[],
        });
        const effective = composeEntries([patches]).find(
          (row) => row.id === result.id,
        );
        if (
          result.remove
            ? effective !== undefined &&
              (!effective.disabled ||
                Object.keys(effective.config ?? {}).length > 0)
            : !effective ||
              effective.name !== HOOK ||
              Boolean(effective.disabled) !== result.disabled ||
              !isDeepStrictEqual(effective.config, result.expected)
        )
          throw new Error(
            '此工作区配置被 home patch 或启动 overlay 覆盖，无法从当前 profile 保存。',
          );
        signal.throwIfAborted();
        await writeFileAtomic(profile.patchPath, String(document), {
          mode: 0o600,
        });
        try {
          await reconcileProfilePatches(
            ctx.root,
            patches,
            'dsh',
            result.remove || result.disabled ? [] : [result.id],
          );
          return { saved: true, reloaded: true, ...listWorkspaces(ctx) };
        } catch (error) {
          // Saved state is reported honestly; the user can correct the configuration and retry/reload.
          return {
            saved: true,
            reloaded: false,
            reloadError: error instanceof Error ? error.message : String(error),
            ...listWorkspaces(ctx),
          };
        }
      },
      { signal },
    );
  const hmr = ctx.get('hmr');
  return hmr ? hmr.runExclusive(run) : run();
}
