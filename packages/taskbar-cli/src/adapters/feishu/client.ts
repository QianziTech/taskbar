import { setTimeout as sleep } from 'node:timers/promises';
import type { FeishuConfig } from './config.js';
import { createTokenSource, type TokenSource } from './auth.js';

export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };
export type ObjectData = { [key: string]: Json };
export function object(value: unknown): ObjectData {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('飞书响应缺少对象');
  return value as ObjectData;
}
export function rows(value: unknown): ObjectData[] {
  if (!Array.isArray(value)) throw new Error('飞书响应缺少列表');
  return value.map(object);
}
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value)
    throw new Error('飞书响应缺少资源 ID');
  return value;
}
export class FeishuError extends Error {
  constructor(
    message: string,
    public readonly uncertain = false,
    public readonly code = 0,
    /** 缺权限时飞书给的申请信息，供界面直接给出开通入口 */
    public readonly scope?: ScopeRequest,
  ) {
    super(message);
  }
}

export interface ScopeRequest {
  scopes: string[];
  grantUrl: string;
}

/** 从"缺少 scope"的报错里取出所需权限与官方申请链接。 */
export function parseScopeRequest(message: string): ScopeRequest | null {
  const scopes =
    message
      .match(/required: \[([^\]]+)\]/)?.[1]
      ?.split(',')
      .map((item) => item.trim())
      .filter(Boolean) ?? [];
  const grantUrl =
    message.match(/https:\/\/open\.feishu\.cn\/\S+?(?=\s|$)/)?.[0] ?? '';
  if (!scopes.length && !grantUrl) return null;
  return { scopes, grantUrl };
}

export class FeishuClient {
  private lastWrite = 0;
  private readonly source: TokenSource;
  constructor(
    readonly config: FeishuConfig,
    private transport: typeof fetch = fetch,
    private delay = sleep,
    source?: TokenSource,
  ) {
    this.source =
      source ??
      createTokenSource({
        appId:
          process.env[
            config.identity?.appIdEnv ?? 'TASKBAR_FEISHU_APP_ID'
          ]?.trim() ?? '',
        ...(config.identity === undefined
          ? {}
          : { kind: config.identity.type, legacy: config.identity }),
        transport,
      });
  }
  get identity(): 'app' | 'user' {
    return this.source.kind;
  }
  get appId(): string {
    return this.source.appId;
  }
  redact(text: string) {
    return this.source.redact(text);
  }
  async accessToken(): Promise<string> {
    return this.source.accessToken();
  }
  async request(
    method: string,
    route: string,
    body?: ObjectData | FormData,
    retrySafe = method === 'GET',
  ): Promise<ObjectData> {
    if (!route.startsWith('/') || route.startsWith('//'))
      throw new Error('飞书 API 路径无效');
    for (let attempt = 0; ; attempt++) {
      const token = await this.accessToken();
      if (method !== 'GET') {
        await this.delay(Math.max(0, this.lastWrite + 350 - Date.now()));
        this.lastWrite = Date.now();
      }
      let response: Response;
      try {
        response = await this.transport(
          `https://open.feishu.cn/open-apis${route}`,
          {
            method,
            redirect: 'error',
            signal: AbortSignal.timeout(30000),
            headers: {
              Authorization: `Bearer ${token}`,
              ...(body instanceof FormData
                ? {}
                : { 'Content-Type': 'application/json; charset=utf-8' }),
            },
            ...(body === undefined
              ? {}
              : {
                  body: body instanceof FormData ? body : JSON.stringify(body),
                }),
          },
        );
      } catch {
        if (retrySafe && attempt < 2) {
          await this.delay(500 * 2 ** attempt);
          continue;
        }
        throw new FeishuError(
          `${method} ${route.split('?')[0]} 网络失败${method === 'GET' ? '' : '，写入结果待核对'}`,
          method !== 'GET',
        );
      }
      let data: ObjectData;
      try {
        data = object(await response.json());
      } catch {
        throw new FeishuError(
          `${method} ${route.split('?')[0]} 响应无效`,
          method !== 'GET',
        );
      }
      if (response.ok && data.code === 0)
        return data.data == null ? {} : object(data.data);
      const code = typeof data.code === 'number' ? data.code : 0;
      if ([99991663, 99991668].includes(code) && attempt === 0) {
        this.source.invalidate();
        continue;
      }
      if (
        attempt < 2 &&
        (response.status === 429 ||
          code === 99991400 ||
          (response.status >= 500 && retrySafe))
      ) {
        await this.delay(500 * 2 ** attempt);
        continue;
      }
      const detail = typeof data.msg === 'string' ? data.msg : '';
      const message = this.redact(
        `${method} ${route.split('?')[0]} 失败 (HTTP ${response.status}, code ${code}): ${detail || '检查权限和请求参数'}`,
      );
      // 99991672 与 99991679 都是"用户身份缺权限"，附带所需 scope 与申请链接。
      const scope = [99991672, 99991679].includes(code)
        ? parseScopeRequest(message)
        : null;
      throw new FeishuError(
        message,
        response.status >= 500 && method !== 'GET',
        code,
        ...(scope ? [scope] : []),
      );
    }
  }
  async list(
    route: string,
    key = 'items',
    body?: ObjectData,
  ): Promise<ObjectData[]> {
    const result: ObjectData[] = [];
    let token = '';
    const seen = new Set<string>();
    do {
      const data = await this.request(
        body ? 'POST' : 'GET',
        `${route}${route.includes('?') ? '&' : '?'}${token ? `page_token=${encodeURIComponent(token)}` : ''}`,
        body,
        true,
      );
      result.push(...rows(data[key] ?? []));
      if (!data.has_more) return result;
      token = identifier(data.next_page_token ?? data.page_token);
      if (seen.has(token))
        throw new FeishuError('飞书分页标记重复，无法确认完整结果');
      seen.add(token);
    } while (token);
    return result;
  }
}

/**
 * 配置与导入阶段使用：此时还没有项目目的地，只需要鉴权与资源读取。
 * 占位目的地只用来满足客户端结构，发现流程始终显式传入 token。
 */
export function setupClient(
  transport: typeof fetch = fetch,
  delay?: typeof sleep,
  source?: TokenSource,
): FeishuClient {
  const placeholder: FeishuConfig = {
    enabled: false,
    appToken: 'discovery',
    tableId: 'discovery',
    folderToken: 'discovery',
    documentUrlBase: 'https://placeholder.feishu.cn/docx/',
    fieldIds: {
      project_id: 'field01',
      task_id: 'field02',
      title: 'field03',
      module: 'field04',
      state: 'field05',
      priority: 'field06',
      next_step: 'field07',
      folder_url: 'field08',
      document_url: 'field09',
      fields_status: 'field10',
      body_status: 'field11',
      attachments_status: 'field12',
      last_sync_at: 'field13',
      sync_message: 'field14',
    },
  };
  return new FeishuClient(placeholder, transport, delay, source);
}
