import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { selection } from './contracts.js';

export interface QueryConfig {
  node?: string;
  cliEntry?: string;
  configPath?: string;
  timeoutMs?: number;
}

export function runJson(
  command: string,
  args: string[],
  signal: AbortSignal,
  timeout = 30000,
): Promise<unknown> {
  signal.throwIfAborted();
  return new Promise((accept, reject) => {
    execFile(
      command,
      args,
      {
        encoding: 'utf8',
        shell: false,
        windowsHide: true,
        timeout,
        maxBuffer: 16 * 1024 * 1024,
        signal,
      },
      (error, stdout, stderr) => {
        if (signal.aborted) return reject(signal.reason);
        if (error && error.code !== 1 && error.code !== 2)
          return reject(
            new Error(
              error.killed
                ? `查询超时（${timeout} ms）`
                : `${error.message}${stderr ? `\n${stderr.trim()}` : ''}`,
            ),
          );
        let value: unknown;
        try {
          value = JSON.parse(stdout);
        } catch {
          return reject(
            new Error(
              `命令没有返回 JSON；请检查入口及版本。${stderr.trim() || stdout.trim()}`,
            ),
          );
        }
        if (error?.code === 2) {
          const message =
            value && typeof value === 'object' && 'error' in value
              ? String(value.error)
              : stderr;
          return reject(new Error(message || '命令配置错误'));
        }
        accept(value);
      },
    );
  });
}

// A PATH lookup reads the global package's declared bin without executing a shell shim.
export function cliEntry(config: QueryConfig): string {
  if (config.cliEntry) return config.cliEntry;
  for (const directory of (process.env.PATH ?? '').split(
    process.platform === 'win32' ? ';' : ':',
  )) {
    const manifest = resolve(
      directory,
      'node_modules/taskbar-cli-local/package.json',
    );
    if (existsSync(manifest)) {
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as {
        bin?: { taskbar?: string };
      };
      if (pkg.bin?.taskbar) return resolve(dirname(manifest), pkg.bin.taskbar);
    }
  }
  try {
    return createRequire(import.meta.url).resolve(
      'taskbar-cli-local/dist/cli.js',
    );
  } catch {
    throw new Error(
      '未找到 TaskBar CLI。可安装 CLI，或在插件配置中设置 cliEntry；Hook 工作区管理仍可使用。',
    );
  }
}

export async function query(
  config: QueryConfig,
  operation: string,
  input: unknown,
  signal: AbortSignal,
) {
  const request = selection.parse(input);
  let args: string[];
  if (operation === 'projects') args = ['projects'];
  else {
    if (!request.project) throw new Error('请选择项目');
    if (operation === 'tasks') args = ['list'];
    else if (operation === 'modules') args = ['list', '--modules'];
    else if (operation === 'detail') {
      if (!request.task) throw new Error('请选择任务');
      args = ['show', request.task];
    } else if (
      operation === 'read' ||
      operation === 'image' ||
      operation === 'open'
    ) {
      if (!request.task || !request.path) throw new Error('请选择任务材料');
      args = ['read', request.path, '--task', request.task];
      if (operation === 'open') args.push('--open');
      if (operation === 'image') args.push('--image');
    } else throw new Error('未知查询操作');
    args.push('--project', request.project);
    if (operation === 'tasks') {
      if (request.module === '__unclassified') args.push('--unclassified');
      else if (request.module) args.push('--module', request.module);
      if (request.state) args.push('--state', request.state);
    }
  }
  args.push('--json');
  if (config.configPath) args.push('--config', config.configPath);
  return runJson(
    config.node || process.execPath,
    [cliEntry(config), ...args],
    signal,
    config.timeoutMs,
  );
}
