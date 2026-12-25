import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import path from 'node:path';
import { z } from 'zod';

/**
 * Git 目的地就是任务包文件夹所在的存档仓：提交受管路径即完成备份，
 * 记录由提交本身承载。这里只封装必要的命令，不建立索引或额外状态文件。
 */
export const gitConfigSchema = z.strictObject({
  workdir: z.string().trim().min(1, 'workdir 不能为空'),
  remote: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'remote 只能是远端名称'),
  branch: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._/-]*$/,
      'branch 只能是分支名，不能以 - 开头',
    ),
});

export type GitConfig = z.infer<typeof gitConfigSchema>;

export function parseGitConfig(value: unknown, base: string): GitConfig {
  const parsed = gitConfigSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      `destinations.git 配置无效：${parsed.error.issues
        .map((issue) => issue.message)
        .join('；')}`,
    );
  return { ...parsed.data, workdir: path.resolve(base, parsed.data.workdir) };
}

const exec = promisify(execFile);
const maxBuffer = 64 * 1024 * 1024;

async function runGit(
  dest: GitConfig,
  args: string[],
  allowFailure = false,
): Promise<string> {
  try {
    const { stdout } = await exec('git', ['-C', dest.workdir, ...args], {
      maxBuffer,
      windowsHide: true,
    });
    return stdout;
  } catch (error) {
    if (allowFailure) return '';
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(
      stderr || (error instanceof Error ? error.message : 'git 执行失败'),
    );
  }
}

async function git(
  dest: GitConfig,
  args: string[],
  allowFailure = false,
): Promise<string> {
  return (await runGit(dest, args, allowFailure)).trim();
}

export const remoteRef = (dest: GitConfig) =>
  `refs/remotes/${dest.remote}/${dest.branch}`;

/** 工作目录必须是 Git 工作区且有提交，才谈得上备份。 */
export async function inspect(
  dest: GitConfig,
): Promise<{ head: string; remoteKnown: boolean }> {
  try {
    await git(dest, ['rev-parse', '--is-inside-work-tree']);
  } catch {
    throw new Error(`存档仓工作目录不是 Git 工作区：${dest.workdir}`);
  }
  const head = await git(dest, ['rev-parse', '--verify', 'HEAD']);
  const remoteKnown = Boolean(
    await git(dest, ['rev-parse', '--verify', remoteRef(dest)], true),
  );
  return { head, remoteKnown };
}

export async function head(dest: GitConfig): Promise<string> {
  return git(dest, ['rev-parse', '--verify', 'HEAD']);
}

export async function fetch(dest: GitConfig): Promise<void> {
  // 单分支克隆的默认 refspec 可能不含当前备份分支。
  await git(dest, [
    'fetch',
    '--quiet',
    dest.remote,
    `refs/heads/${dest.branch}:${remoteRef(dest)}`,
  ]);
}

export async function counts(
  dest: GitConfig,
): Promise<{ ahead: number; behind: number }> {
  const known = await git(
    dest,
    ['rev-parse', '--verify', remoteRef(dest)],
    true,
  );
  if (!known) return { ahead: 0, behind: 0 };
  const [ahead, behind] = await Promise.all([
    git(dest, ['rev-list', '--count', `${remoteRef(dest)}..HEAD`]),
    git(dest, ['rev-list', '--count', `HEAD..${remoteRef(dest)}`]),
  ]);
  return { ahead: Number(ahead) || 0, behind: Number(behind) || 0 };
}

/** 本机落后时先对齐远端；冲突立即中止，不自动解冲突。 */
export async function rebaseOntoRemote(dest: GitConfig): Promise<void> {
  try {
    await git(dest, ['rebase', remoteRef(dest)]);
  } catch (error) {
    await git(dest, ['rebase', '--abort'], true);
    throw new Error(
      `远端有新提交，rebase 中止，未推送；请人工处理后重试：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

export async function changed(
  dest: GitConfig,
  paths: string[],
): Promise<string[]> {
  if (!paths.length) return [];
  const output = await git(dest, ['status', '--porcelain', '--', ...paths]);
  return output ? output.split('\n').filter(Boolean) : [];
}

export async function commitPaths(
  dest: GitConfig,
  paths: string[],
  subject: string,
  body: string,
): Promise<string | null> {
  // 只处理仍存在的文件：目录级 add/commit 会把源文件删除一起传播到远端。
  const existing = paths.filter((relative) =>
    existsSync(path.resolve(dest.workdir, relative)),
  );
  if (!existing.length) return null;
  await git(dest, ['add', '--ignore-removal', '--', ...existing]);
  const staged = await git(dest, [
    'diff',
    '--cached',
    '--name-only',
    '--diff-filter=d',
    '--',
    ...existing,
  ]);
  if (!staged) return null;
  await git(dest, ['commit', '-m', subject, '-m', body, '--', ...existing]);
  return git(dest, ['rev-parse', 'HEAD']);
}

export async function push(dest: GitConfig): Promise<void> {
  await git(dest, ['push', dest.remote, `HEAD:refs/heads/${dest.branch}`]);
  if (!(await contains(dest, 'HEAD'))) await fetch(dest);
}

export async function contains(dest: GitConfig, sha: string): Promise<boolean> {
  try {
    await git(dest, ['merge-base', '--is-ancestor', sha, remoteRef(dest)]);
    return true;
  } catch {
    return false;
  }
}

export async function lastCommit(
  dest: GitConfig,
  paths: string[],
): Promise<{ sha: string; committedAt: string } | null> {
  if (!paths.length) return null;
  const output = await git(dest, [
    'log',
    '-1',
    ...(paths.length === 1 ? ['--follow'] : []),
    '--format=%H%x00%aI',
    '--',
    ...paths,
  ]);
  if (!output) return null;
  const [sha, committedAt] = output.split('\u0000');
  if (!sha || !committedAt) return null;
  return { sha, committedAt };
}

export async function commitUrl(
  dest: GitConfig,
  sha: string,
): Promise<string | null> {
  const url = await git(dest, ['remote', 'get-url', dest.remote], true);
  const match = /^(?:git@|https?:\/\/)([^:/]+)[:/](.+)$/.exec(url);
  if (!match) return null;
  const repository = match[2]!.replace(/\.git$/, '');
  return `https://${match[1]}/${repository}/commit/${sha}`;
}

export async function filesAt(
  dest: GitConfig,
  ref: string,
  directory?: string,
): Promise<string[]> {
  // -z 输出未转义的原始路径，中文目录与附件名不依赖 core.quotePath。
  const output = await runGit(dest, [
    'ls-tree',
    '-r',
    '-z',
    '--name-only',
    ref,
    ...(directory ? ['--', directory] : []),
  ]);
  return output ? output.split('\u0000').filter(Boolean) : [];
}

/** 取回按固定 ref 读取 blob，保持原字节，不经过 checkout。 */
export function readBlob(
  dest: GitConfig,
  ref: string,
  relative: string,
): Buffer {
  return execFileSync(
    'git',
    ['-C', dest.workdir, 'cat-file', 'blob', `${ref}:${relative}`],
    { maxBuffer: 256 * 1024 * 1024, windowsHide: true },
  );
}

export async function resolveRef(
  dest: GitConfig,
  ref: string,
): Promise<string> {
  return git(dest, ['rev-parse', '--verify', `${ref}^{commit}`]);
}
