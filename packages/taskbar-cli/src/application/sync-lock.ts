import {
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import path from 'node:path';

export class SyncBusyError extends Error {
  readonly status = 409;
  constructor() {
    super('同步或配置正在使用此状态库，请稍后重试');
  }
}

export function isSyncBusy(statePath: string): boolean {
  const file = `${statePath}.sync.lock`;
  if (!existsSync(file)) return false;
  let pid: number;
  try {
    pid = Number(readFileSync(file, 'utf8'));
  } catch {
    return true;
  }
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return true;
    return false;
  }
}

export function acquireSync(statePath: string): () => void {
  const file = `${statePath}.sync.lock`;
  mkdirSync(path.dirname(file), { recursive: true });
  if (existsSync(file)) {
    if (isSyncBusy(statePath)) throw new SyncBusyError();
    unlinkSync(file);
  }
  let fd: number;
  try {
    fd = openSync(file, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new SyncBusyError();
    throw error;
  }
  try {
    writeFileSync(fd, String(process.pid));
  } finally {
    closeSync(fd);
  }
  return () => unlinkSync(file);
}
