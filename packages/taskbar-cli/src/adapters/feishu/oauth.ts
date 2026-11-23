import { setTimeout as sleep } from 'node:timers/promises';
import type { FeishuUserToken } from '../../credentials.js';
import { FeishuError, object, type ObjectData } from './client.js';
import { tokenEndpoint } from './auth.js';

export const deviceAuthorizationEndpoint =
  'https://accounts.feishu.cn/oauth/v1/device_authorization';
const userInfoEndpoint = 'https://open.feishu.cn/open-apis/authen/v1/user_info';

export interface DeviceAuthorization {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresIn: number;
  expiresAt: number;
}

async function json(
  transport: typeof fetch,
  endpoint: string,
  init: RequestInit,
): Promise<ObjectData> {
  let response: Response;
  try {
    response = await transport(endpoint, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new FeishuError('飞书授权网络失败');
  }
  let data: ObjectData;
  try {
    data = object(await response.json());
  } catch {
    throw new FeishuError('飞书授权响应无效');
  }
  const oauthError = typeof data.error === 'string' ? data.error : '';
  const code = typeof data.code === 'number' ? data.code : 0;
  if (!response.ok || oauthError || code !== 0) {
    const reason =
      typeof data.error_description === 'string'
        ? data.error_description
        : oauthError ||
          (typeof data.msg === 'string'
            ? data.msg
            : '检查应用是否已开通用户授权');
    const error = new FeishuError(
      `飞书授权失败 (HTTP ${response.status}${code ? `, code ${code}` : ''}): ${reason}`,
    );
    (error as FeishuError & { oauthError?: string }).oauthError = oauthError;
    throw error;
  }
  return data;
}

/** 第一步：申请设备码。返回给用户打开的授权网址与一次性用户码。 */
export async function startDeviceAuthorization(options: {
  appId: string;
  appSecret: string;
  scope: string;
  transport?: typeof fetch;
}): Promise<DeviceAuthorization> {
  const data = await json(
    options.transport ?? fetch,
    deviceAuthorizationEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: options.appId,
        client_secret: options.appSecret,
        scope: options.scope,
      }),
    },
  );
  const deviceCode = data.device_code;
  const userCode = data.user_code;
  const verification = data.verification_uri_complete ?? data.verification_uri;
  const expiresIn = data.expires_in;
  if (
    typeof deviceCode !== 'string' ||
    !deviceCode ||
    typeof userCode !== 'string' ||
    !userCode ||
    typeof verification !== 'string' ||
    !verification ||
    typeof expiresIn !== 'number' ||
    expiresIn <= 0
  )
    throw new FeishuError(
      '飞书授权响应缺少 device_code / user_code / 验证地址',
    );
  const interval =
    typeof data.interval === 'number' && data.interval > 0 ? data.interval : 5;
  return {
    deviceCode,
    userCode,
    verificationUrl: verification,
    interval,
    expiresIn,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

export interface DevicePollOptions {
  appId: string;
  appSecret: string;
  authorization: DeviceAuthorization;
  transport?: typeof fetch;
  delay?: (ms: number) => Promise<unknown>;
  /** 每次轮询前回调，便于页面展示"等待授权"状态 */
  onPoll?: (state: { attempt: number; interval: number }) => void;
}

/** 第二步：轮询换取用户令牌。仅在用户完成授权后返回。 */
export async function pollDeviceToken(
  options: DevicePollOptions,
): Promise<FeishuUserToken> {
  const transport = options.transport ?? fetch;
  const delay = options.delay ?? sleep;
  let interval = options.authorization.interval;
  for (
    let attempt = 1;
    Date.now() < options.authorization.expiresAt;
    attempt++
  ) {
    options.onPoll?.({ attempt, interval });
    await delay(interval * 1000);
    if (Date.now() >= options.authorization.expiresAt) break;
    let data: ObjectData;
    try {
      data = await json(transport, tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: options.authorization.deviceCode,
          client_id: options.appId,
          client_secret: options.appSecret,
        }),
      });
    } catch (error) {
      const code =
        error instanceof FeishuError
          ? (error as FeishuError & { oauthError?: string }).oauthError
          : undefined;
      if (code === 'authorization_pending') continue;
      if (code === 'slow_down') {
        interval += 5;
        continue;
      }
      if (code === 'expired_token')
        throw new FeishuError('授权码已过期，请重新发起授权');
      if (code === 'access_denied')
        throw new FeishuError('授权被拒绝，未获得用户身份');
      throw error;
    }
    const accessToken = data.access_token;
    const expiresIn = data.expires_in;
    if (typeof accessToken !== 'string' || !accessToken)
      throw new FeishuError('飞书授权响应缺少 access_token');
    if (
      typeof expiresIn !== 'number' ||
      !Number.isFinite(expiresIn) ||
      expiresIn <= 0
    )
      throw new FeishuError('飞书授权响应的 expires_in 无效');
    const now = Date.now();
    const refreshToken =
      typeof data.refresh_token === 'string' ? data.refresh_token : '';
    const refreshExpires =
      typeof data.refresh_token_expires_in === 'number' &&
      data.refresh_token_expires_in > 0
        ? data.refresh_token_expires_in
        : 30 * 24 * 60 * 60;
    const user = await fetchUserInfo(accessToken, transport);
    return {
      accessToken,
      expiresAt: now + expiresIn * 1000,
      refreshToken,
      refreshExpiresAt: refreshToken ? now + refreshExpires * 1000 : 0,
      scope: typeof data.scope === 'string' ? data.scope : '',
      openId: user.openId,
      ...(user.name === undefined ? {} : { name: user.name }),
    };
  }
  throw new FeishuError('等待授权超时，请重新发起授权');
}

/** 读取授权用户身份，用于展示"以谁的身份发布"。 */
export async function fetchUserInfo(
  accessToken: string,
  transport: typeof fetch = fetch,
): Promise<{ openId: string; name?: string }> {
  const data = await json(transport, userInfoEndpoint, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const source = data.data === undefined ? data : object(data.data);
  const openId = source.open_id;
  if (typeof openId !== 'string' || !openId)
    throw new FeishuError('无法读取授权用户身份');
  const name = source.name;
  return {
    openId,
    ...(typeof name === 'string' && name.trim() ? { name: name.trim() } : {}),
  };
}

/**
 * 直接使用外部取得的用户令牌（设备码不可用时的备用入口）。
 * 只读取身份，不把令牌写入日志。
 */
export async function importUserToken(options: {
  accessToken: string;
  refreshToken?: string;
  scope?: string;
  transport?: typeof fetch;
}): Promise<FeishuUserToken> {
  const transport = options.transport ?? fetch;
  const user = await fetchUserInfo(options.accessToken, transport);
  const now = Date.now();
  return {
    accessToken: options.accessToken,
    // 外部令牌不提供准确期限，按 2 小时兜底，到期前会尝试刷新。
    expiresAt: now + 110 * 60 * 1000,
    refreshToken: options.refreshToken ?? '',
    refreshExpiresAt: now + 30 * 24 * 60 * 60 * 1000,
    scope: options.scope ?? '',
    openId: user.openId,
    ...(user.name === undefined ? {} : { name: user.name }),
  };
}
