import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

export function posix(value: string): string {
  return value.split(path.sep).join('/');
}

export function within(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return (
    rel === '' ||
    (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))
  );
}

// An explicit project root is trusted; paths below it must not follow links out.
export function sourcePath(root: string, relative: string): string {
  const target = path.resolve(root, relative);
  if (!within(root, target)) throw new Error(`路径超出项目范围: ${relative}`);
  let current = root;
  for (const part of path
    .relative(root, target)
    .split(path.sep)
    .filter(Boolean)) {
    current = path.join(current, part);
    if (lstatSync(current).isSymbolicLink())
      throw new Error(`未读取符号链接: ${relative}`);
  }
  if (!within(realpathSync(root), realpathSync(target)))
    throw new Error(`实际路径超出项目范围: ${relative}`);
  return target;
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
