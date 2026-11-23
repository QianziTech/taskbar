import { setTimeout as sleep } from 'node:timers/promises';
import {
  credentialsFile,
  readCredentials,
  updateCredentials,
  type FeishuUserToken,
} from '../../credentials.js';
import { FeishuError, object, type ObjectData } from './client.js';
import { defaultScopes } from './permissions.js';

/** 官方 token 端点；应用身份与用户身份共用，靠 grant_type 区分。 */
export const tokenEndpoint = 'https://accounts.feishu.cn/oauth/v3/token';

export interface TokenSource {
  readonly kind: 'app' | 'user';
  readonly appId: string;
  accessToken(): Promise<string>;
  invalidate(): void;
  redact(text: string): string;
}

function requireString(data: ObjectData, key: string): string {
  const value = data[key];
  if (typeof value !== 'string' || !value)
    throw new FeishuError(`飞书鉴权响应缺少 ${key}`);
  return value;
}

function requireNumber(data: ObjectData, key: string): number {
  const value = data[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    throw new FeishuError(`飞书鉴权响应缺少 ${key}`);
  return value;
}

async function post(
  transport: typeof fetch,
  endpoint: string,
  form: Record<string, string>,
  redact: (text: string) => string = (text) => text,
): Promise<ObjectData> {
  let response: Response;
  try {
    response = await transport(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      body: new URLSearchParams(form),
    });
  } catch {
    throw new FeishuError('飞书鉴权网络失败');
  }
  let data: ObjectData;
  try {
    data = object(await response.json());
  } catch {
    throw new FeishuError('飞书鉴权响应无效');
  }
  const code = typeof data.code === 'number' ? data.code : 0;
  if (!response.ok || (code !== 0 && data.access_token === undefined))
    throw new FeishuError(
      redact(
        `飞书鉴权失败 (HTTP ${response.status}, code ${code || 'unknown'}): ${
          typeof data.error_description === 'string'
            ? data.error_description
            : typeof data.error === 'string'
              ? data.error
              : typeof data.msg === 'string'
                ? data.msg
                : '检查应用凭据、身份类型与已开通权限'
        }`,
      ),
    );
  return data;
}

export class AppTokenSource implements TokenSource {
  readonly kind = 'app' as const;
  private token = '';
  private expiresAt = 0;
  private refreshing: Promise<string> | undefined;
  constructor(
    readonly appId: string,
    private readonly secret: string,
    private readonly transport: typeof fetch = fetch,
  ) {}
  redact(text: string) {
    for (const value of [this.secret, this.token])
      if (value) text = text.replaceAll(value, '[redacted]');
    return text;
  }
  invalidate() {
    this.expiresAt = 0;
  }
  async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.expiresAt) return this.token;
    this.refreshing ??= this.obtain().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }
  private async obtain() {
    const data = await post(
      this.transport,
      tokenEndpoint,
      {
        grant_type: 'client_credentials',
        client_id: this.appId,
        client_secret: this.secret,
      },
      (text) => this.redact(text),
    );
    this.token = requireString(data, 'access_token');
    const expires = requireNumber(data, 'expires_in');
    this.expiresAt =
      Date.now() + Math.max(0, expires - Math.min(60, expires / 2)) * 1000;
    return this.token;
  }
}

export class UserTokenSource implements TokenSource {
  readonly kind = 'user' as const;
  private token: FeishuUserToken;
  private refreshing: Promise<string> | undefined;
  constructor(
    initial: FeishuUserToken,
    readonly appId: string,
    private readonly secret: string,
    private readonly save: (token: FeishuUserToken) => void = () => {},
    private readonly transport: typeof fetch = fetch,
  ) {
    this.token = initial;
  }
  redact(text: string) {
    for (const value of [
      this.secret,
      this.token.accessToken,
      this.token.refreshToken,
    ])
      if (value) text = text.replaceAll(value, '[redacted]');
    return text;
  }
  invalidate() {
    this.token = { ...this.token, expiresAt: 0 };
  }
  async accessToken(): Promise<string> {
    if (this.token.accessToken && Date.now() < this.token.expiresAt)
      return this.token.accessToken;
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }
  private async refresh() {
    if (!this.token.refreshToken)
      throw new FeishuError(
        '当前用户令牌已过期且没有刷新凭据，请在「全局配置」页重新授权或重新粘贴令牌',
      );
    if (Date.now() >= this.token.refreshExpiresAt)
      throw new FeishuError(
        '飞书用户授权已过期，请在「全局配置」页重新授权（或运行 taskbar feishu login）',
      );
    const data = await post(
      this.transport,
      tokenEndpoint,
      {
        grant_type: 'refresh_token',
        client_id: this.appId,
        client_secret: this.secret,
        refresh_token: this.token.refreshToken,
      },
      (text) => this.redact(text),
    );
    // 刷新成功后旧 refresh token 立即失效，必须整体保存新结果。
    this.token = {
      ...this.token,
      accessToken: requireString(data, 'access_token'),
      expiresAt:
        Date.now() +
        Math.max(
          0,
          requireNumber(data, 'expires_in') -
            Math.min(60, requireNumber(data, 'expires_in') / 2),
        ) *
          1000,
      refreshToken:
        typeof data.refresh_token === 'string' && data.refresh_token
          ? data.refresh_token
          : this.token.refreshToken,
      refreshExpiresAt:
        typeof data.refresh_token_expires_in === 'number' &&
        data.refresh_token_expires_in > 0
          ? Date.now() + data.refresh_token_expires_in * 1000
          : this.token.refreshExpiresAt,
      scope: typeof data.scope === 'string' ? data.scope : this.token.scope,
    };
    this.save(this.token);
    return this.token.accessToken;
  }
}

export interface IdentityStatus {
  kind: 'app' | 'user';
  appIdPresent: boolean;
  appSecretPresent: boolean;
  secretSource: 'env' | 'file' | 'missing';
  user: {
    openId: string;
    name?: string;
    expiresAt: number;
    refreshExpiresAt: number;
    scope: string;
  } | null;
}

/**
 * 凭据状态只报告"有无"与来源，不返回任何密钥值。
 * 解析顺序：环境变量 → 本机凭据文件；环境变量优先便于定时任务复用。
 */
export function identityStatus(
  integration:
    | {
        identity?: 'app' | 'user';
        appId?: string;
        env?: { appId?: string; appSecret?: string };
      }
    | undefined,
  options: {
    file?: string;
    env?: NodeJS.ProcessEnv;
    /** 兼容 2026-11-16 前的项目级 identity 字段，优先级低于集成配置 */
    legacy?: {
      appIdEnv?: string | undefined;
      appSecretEnv?: string | undefined;
    };
  } = {},
): IdentityStatus {
  const env = options.env ?? process.env;
  const file = options.file ?? credentialsFile();
  const stored = readCredentials(file).feishu;
  const appIdEnv =
    integration?.env?.appId ??
    options.legacy?.appIdEnv ??
    'TASKBAR_FEISHU_APP_ID';
  const secretEnv =
    integration?.env?.appSecret ??
    options.legacy?.appSecretEnv ??
    'TASKBAR_FEISHU_APP_SECRET';
  const envSecret = env[secretEnv]?.trim();
  const storedSecret = stored?.appSecret;
  return {
    kind: integration?.identity ?? 'app',
    appIdPresent: Boolean(
      integration?.appId?.trim() ||
        env[appIdEnv]?.trim() ||
        (options.legacy?.appIdEnv ? env[options.legacy.appIdEnv]?.trim() : ''),
    ),
    appSecretPresent: Boolean(envSecret || storedSecret),
    secretSource: envSecret ? 'env' : storedSecret ? 'file' : 'missing',
    user: stored?.user
      ? {
          openId: stored.user.openId,
          ...(stored.user.name === undefined ? {} : { name: stored.user.name }),
          expiresAt: stored.user.expiresAt,
          refreshExpiresAt: stored.user.refreshToken
            ? stored.user.refreshExpiresAt
            : 0,
          scope: stored.user.scope,
        }
      : null,
  };
}

export function resolveAppId(
  integration: { appId?: string; env?: { appId?: string } } | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const name = integration?.env?.appId ?? 'TASKBAR_FEISHU_APP_ID';
  return integration?.appId?.trim() || env[name]?.trim() || '';
}

export function resolveAppSecret(
  integration: { env?: { appSecret?: string } } | undefined,
  options: { file?: string; env?: NodeJS.ProcessEnv } = {},
): { value: string; source: 'env' | 'file' | 'missing'; variable: string } {
  const env = options.env ?? process.env;
  const variable = integration?.env?.appSecret ?? 'TASKBAR_FEISHU_APP_SECRET';
  const fromEnv = env[variable]?.trim();
  if (fromEnv) return { value: fromEnv, source: 'env', variable };
  const stored = readCredentials(options.file ?? credentialsFile()).feishu
    ?.appSecret;
  if (stored) return { value: stored, source: 'file', variable };
  return { value: '', source: 'missing', variable };
}

export interface TokenSourceOptions {
  appId: string;
  kind?: 'app' | 'user';
  /** 集成配置里声明的环境变量名，缺省回落到旧项目配置或默认名 */
  env?: { appId?: string; appSecret?: string };
  /** 兼容 2026-11-16 前的项目级 identity 字段 */
  legacy?: {
    appIdEnv?: string | undefined;
    appSecretEnv?: string | undefined;
    type?: 'app' | 'user' | undefined;
  };
  file?: string;
  transport?: typeof fetch;
}

export function createTokenSource(options: TokenSourceOptions): TokenSource {
  const transport = options.transport ?? fetch;
  const file = options.file ?? credentialsFile();
  const creds = readCredentials(file);
  const secretName = options.env?.appSecret ?? options.legacy?.appSecretEnv;
  const secret = resolveAppSecret(
    secretName === undefined ? undefined : { env: { appSecret: secretName } },
    { file },
  );
  if (!options.appId)
    throw new FeishuError(
      '缺少 App ID，请在「全局配置」页填写，或设置 TASKBAR_FEISHU_APP_ID',
    );
  if (!secret.value)
    throw new FeishuError(
      `缺少 App Secret，请在「全局配置」页填写，或设置 ${secret.variable} 环境变量`,
    );
  const kind = options.kind ?? options.legacy?.type ?? 'app';
  if (kind === 'user') {
    if (!creds.feishu?.user)
      throw new FeishuError(
        '尚未完成飞书用户授权，请在「全局配置」页授权或粘贴用户令牌',
      );
    return new UserTokenSource(
      creds.feishu.user,
      options.appId,
      secret.value,
      (token) =>
        updateCredentials(
          (current) => ({
            ...current,
            feishu: { ...current.feishu, user: token },
          }),
          file,
        ),
      transport,
    );
  }
  return new AppTokenSource(options.appId, secret.value, transport);
}

/**
 * 设备码授权需要的默认用户权限；可用 TASKBAR_FEISHU_SCOPES 覆盖。
 * 清单本身在 permissions.ts（docs/SOP §2.1 的唯一代码来源），这里只取
 * default=true 的项——申请应用未开通的 scope 会让授权页直接报错。
 */
export const defaultUserScopes = defaultScopes.join(' ');

export function requestedScopes(): string {
  const scope = process.env.TASKBAR_FEISHU_SCOPES?.trim() || defaultUserScopes;
  return scope.split(/\s+/).includes('offline_access')
    ? scope
    : `${scope} offline_access`;
}

export { sleep };
