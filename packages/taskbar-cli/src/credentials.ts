import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { DeviceAuthorization } from './adapters/feishu/oauth.js';

// Local secret store. Kept outside config.json so project configuration stays
// shareable and never carries credentials. Never written into docs, backups or
// the packaged tarball.
export interface FeishuUserToken {
  accessToken: string;
  expiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
  scope: string;
  openId: string;
  name?: string;
}

export interface FeishuCredentials {
  appSecret?: string;
  user?: FeishuUserToken;
  authorization?: DeviceAuthorization & { appId: string; configPath: string };
}

export interface CredentialFile {
  feishu?: FeishuCredentials;
}

export function credentialsFile(): string {
  const explicit = process.env.TASKBAR_CREDENTIALS?.trim();
  return path.resolve(
    explicit && explicit.length > 0
      ? explicit
      : path.join(homedir(), '.taskbar', 'credentials.json'),
  );
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} 必须是对象`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error(`${label} 必须是非空字符串`);
  return value.trim();
}

function stamp(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    throw new Error(`${label} 必须是时间戳`);
  return value;
}

function parseUser(value: unknown): FeishuUserToken {
  const item = object(value, 'feishu.user');
  return {
    accessToken: text(item.accessToken, 'accessToken'),
    expiresAt: stamp(item.expiresAt, 'expiresAt'),
    // 手动导入的用户令牌可能没有 refresh token，到期后要求重新授权。
    refreshToken:
      typeof item.refreshToken === 'string' ? item.refreshToken : '',
    refreshExpiresAt:
      typeof item.refreshExpiresAt === 'number' && item.refreshExpiresAt > 0
        ? item.refreshExpiresAt
        : 0,
    scope: typeof item.scope === 'string' ? item.scope : '',
    openId: text(item.openId, 'openId'),
    ...(typeof item.name === 'string' && item.name.trim()
      ? { name: item.name.trim() }
      : {}),
  };
}

function parse(raw: unknown): CredentialFile {
  const file = object(raw, 'credentials');
  if (file.feishu === undefined) return {};
  const feishu = object(file.feishu, 'feishu');
  return {
    feishu: {
      ...(feishu.appSecret === undefined
        ? {}
        : { appSecret: text(feishu.appSecret, 'appSecret') }),
      ...(feishu.user === undefined ? {} : { user: parseUser(feishu.user) }),
      ...(feishu.authorization === undefined
        ? {}
        : {
            authorization: parseAuthorization(feishu.authorization),
          }),
    },
  };
}

function parseAuthorization(
  value: unknown,
): NonNullable<FeishuCredentials['authorization']> {
  const item = object(value, 'feishu.authorization');
  return {
    deviceCode: text(item.deviceCode, 'deviceCode'),
    userCode: text(item.userCode, 'userCode'),
    verificationUrl: text(item.verificationUrl, 'verificationUrl'),
    interval: stamp(item.interval, 'interval'),
    expiresIn: stamp(item.expiresIn, 'expiresIn'),
    expiresAt: stamp(item.expiresAt, 'expiresAt'),
    appId: text(item.appId, 'appId'),
    configPath: text(item.configPath, 'configPath'),
  };
}

export function readCredentials(file = credentialsFile()): CredentialFile {
  let content: string;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  try {
    return parse(JSON.parse(content) as unknown);
  } catch (error) {
    throw new Error(
      `本机凭据文件无效: ${file}；${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export function updateCredentials(
  change: (current: CredentialFile) => CredentialFile,
  file = credentialsFile(),
): CredentialFile {
  const next = parse(change(readCredentials(file)));
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  renameSync(temporary, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows 上 chmod 只影响只读位；ACL 继承当前用户目录，不阻断保存。
  }
  return next;
}

export function clearFeishuSecret(file = credentialsFile()): CredentialFile {
  return updateCredentials((current) => ({ ...current, feishu: {} }), file);
}

export function clearFeishuUser(file = credentialsFile()): CredentialFile {
  return updateCredentials((current) => {
    const feishu = { ...current.feishu };
    delete feishu.user;
    return { ...current, feishu };
  }, file);
}
