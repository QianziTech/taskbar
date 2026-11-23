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

// 项目内绝对路径折成相对项目根目录的 posix 路径。材料收集与正文发布共用，
// 使同一文件在选定范围与发布匹配里只有一种写法；项目外路径返回 undefined。
export function projectPath(
  root: string,
  absolute: string,
): string | undefined {
  return within(root, absolute)
    ? posix(path.relative(root, absolute))
    : undefined;
}

// 材料收集与正文发布必须把同一引用解析成同一个文件：去掉查询串和片段，
// 以引用所在文件为基准归一，返回相对项目根目录的 posix 路径（盘符或根路径原样保留）。
export function referencePath(file: string, url: string): string | undefined {
  const decoded = decodeURIComponent(url.split(/[?#]/)[0] ?? '').replaceAll(
    '\\',
    '/',
  );
  if (!decoded) return undefined;
  // 外部 URL（含 codex:// 等自定义 scheme）不是本地文件；盘符路径按本地路径处理。
  if (/^[a-z][a-z\d+.-]*:/i.test(decoded) && !/^[a-z]:[\\/]/i.test(decoded))
    return undefined;
  if (/^[a-z]:\//i.test(decoded) || decoded.startsWith('/'))
    return path.posix.normalize(decoded);
  return path.posix.normalize(
    path.posix.join(path.posix.dirname(file.replaceAll('\\', '/')), decoded),
  );
}
