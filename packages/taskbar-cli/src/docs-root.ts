import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

function git(directory: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', ['-C', directory, ...args], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { status?: number };
    if (
      failure.code === 'ENOENT' ||
      failure.status === 1 ||
      failure.status === 128
    )
      return undefined;
    throw error;
  }
}

export function registeredDocsRoot(source: string): string | undefined {
  const directory = git(source, [
    'config',
    '--local',
    '--get',
    'docgov.docsRoot',
  ]);
  if (!directory) return undefined;
  if (!path.isAbsolute(directory) || !statSync(directory).isDirectory())
    throw new Error(`正式文档根无效: ${directory}`);
  const expected =
    git(source, ['config', '--local', '--get', 'docgov.docsBranch']) ||
    'master';
  if (git(directory, ['branch', '--show-current']) !== expected)
    throw new Error(`正式文档根不在 ${expected} 分支: ${directory}`);
  return realpathSync(directory);
}

export function sameSourceRepository(left: string, right: string): boolean {
  const args = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
  const a = git(left, args);
  const b = git(right, args);
  return !!a && !!b && path.relative(realpathSync(a), realpathSync(b)) === '';
}
