import {
  configureFeishu,
  configureFeishuIntegration,
  parseFeishuIntegration,
  loadConfig,
  selectProjects,
} from '../config.js';
import type {
  Config,
  FeishuIntegrationConfig,
  ProjectConfig,
} from '../types.js';
import {
  credentialsFile,
  readCredentials,
  updateCredentials,
  type FeishuUserToken,
} from '../credentials.js';
import {
  parseFeishuConfig,
  fieldPlan,
  type FeishuConfig,
  type FieldName,
} from '../adapters/feishu/config.js';
import {
  createTokenSource,
  identityStatus,
  requestedScopes,
  resolveAppId,
  resolveAppSecret,
  type IdentityStatus,
  type TokenSource,
} from '../adapters/feishu/auth.js';
import {
  FeishuClient,
  FeishuError,
  setupClient,
} from '../adapters/feishu/client.js';
import { permissionGroups } from '../adapters/feishu/permissions.js';
import {
  Setup,
  mapFields,
  type FieldMapping,
  type RemoteField,
  type BoardViews,
} from '../adapters/feishu/setup.js';
import { documentUrlBase, parseFeishuInput } from '../adapters/feishu/links.js';
import {
  importUserToken,
  pollDeviceToken,
  startDeviceAuthorization,
} from '../adapters/feishu/oauth.js';
import { acquireSync } from './sync-lock.js';
import { ApplicationError } from './tasks.js';

export interface GuideStep {
  id: string;
  title: string;
  status: 'done' | 'todo' | 'unknown';
  detail: string;
}

/** 全局配置页「查看所需权限」弹窗的数据，来源是 permissions.ts。 */
export interface PermissionItemView {
  scope: string;
  purpose: string;
  call: string;
  need: 'required' | 'conditional' | 'optional';
  hint: string;
}

export interface PermissionGroupView {
  id: string;
  title: string;
  detail: string;
  items: PermissionItemView[];
}

/** 申请链接由页面按当前 App ID 拼（格式见 web/utils/feishu.ts）。 */
export function permissionView(): PermissionGroupView[] {
  return permissionGroups.map((group) => ({
    id: group.id,
    title: group.title,
    detail: group.detail,
    items: group.items.map((item) => ({
      scope: item.scope,
      purpose: item.purpose,
      call: item.call,
      need: item.need,
      hint: item.hint ?? '',
    })),
  }));
}

export interface ProjectDestinationView {
  id: string;
  name: string;
  enabled: boolean;
  appToken: string | null;
  tableId: string | null;
  folderToken: string | null;
  documentUrlBase: string | null;
  baseUrl: string | null;
  folderUrl: string | null;
  mappedFields: number;
}

export interface FeishuIntegrationView {
  appId: string;
  identity: 'app' | 'user';
  tenantDomain: string;
  env: { appId: string; appSecret: string };
  credentials: IdentityStatus;
  scope: string;
  configPath: string;
  credentialsPath: string;
  projects: ProjectDestinationView[];
  guide: GuideStep[];
  permissions: PermissionGroupView[];
}

export interface GuideInput {
  appIdPresent: boolean;
  secretPresent: boolean;
  identity: 'app' | 'user';
  user?: { openId: string; name?: string } | null;
  destinationReady: boolean;
  checked: boolean;
}

/** 按 need 拼一段 scope 文案，供指南第 3 步直接引用权限清单。 */
function scopeList(need: 'required' | 'conditional' | 'optional'): string {
  const scopes = permissionGroups
    .flatMap((group) => group.items)
    .filter((item) => item.need === need)
    .map((item) => item.scope);
  return scopes.length ? scopes.join('、') : '无';
}

/**
 * 分步权限指南。payload 里的检查项由调用方按真实结果填写，
 * 避免把"应该能用"写成"已通过"。
 */
export function guide(input: GuideInput): GuideStep[] {
  const steps: GuideStep[] = [
    {
      id: 'app',
      title: '1. 创建企业自建应用并填入 App ID / Secret',
      status: input.appIdPresent && input.secretPresent ? 'done' : 'todo',
      detail: input.appIdPresent
        ? input.secretPresent
          ? '凭据已保存。Secret 只存本机凭据文件，不写入项目配置。'
          : '已有 App ID，还缺 App Secret。'
        : '在飞书开放平台创建企业自建应用，复制 cli_ 开头的 App ID 与 App Secret。',
    },
    {
      id: 'publish',
      title: '2. 发布应用并设置可用范围',
      status: 'unknown',
      detail:
        '开发者后台「版本管理与发布」创建版本并发布，可用范围至少包含实际查看者与运行 TaskBar 的账号。未发布时取 token 会报 app_unavailable。',
    },
    {
      id: 'scopes',
      title: '3. 开通接口权限',
      status: 'unknown',
      // 直接从权限清单拼，避免指南文案与 permissions.ts 各写一份而慢慢漂移。
      detail:
        '权限按接口授予，不按「多维表格 / 云文档」整包下发。' +
        `必填：${scopeList('required')}；` +
        `按需：${scopeList('conditional')}；` +
        `可选：${scopeList('optional')}。` +
        '点「查看所需权限」可按 App ID 生成飞书申请链接并复制清单。' +
        '改完必须重新创建版本并发布；用户身份还要重新授权一次，因为令牌 scope 是授权时的快照。',
    },
  ];
  if (input.identity === 'user') {
    steps.push({
      id: 'user',
      title: '4. 授权用户身份',
      status: input.user?.openId ? 'done' : 'todo',
      detail: input.user?.openId
        ? `已授权：${input.user.name ?? input.user.openId}`
        : '用户身份下，TaskBar 以你的名义写入你本就能访问的 Base 与文件夹，不需要把应用加为协作者。点"授权登录"完成。',
    });
  } else {
    steps.push({
      id: 'collaborator',
      title: '4. 把应用加为文档协作者',
      status: input.destinationReady ? 'unknown' : 'todo',
      detail:
        '应用身份只能访问被显式授权的资源：在多维表格与目标文件夹的「协作」里添加该应用，权限设为可编辑。',
    });
  }
  steps.push({
    id: 'destination',
    title: '5. 选择本项目的多维表格与文档文件夹',
    status: input.destinationReady ? 'done' : 'todo',
    detail: input.destinationReady
      ? '目的地已保存；运行"检查连接"确认字段与目录可读写。'
      : '粘贴多维表格链接和文件夹链接，向导会读取表、字段并自动映射。',
  });
  steps.push({
    id: 'verify',
    title: '6. 只读检查连接',
    status: input.checked ? 'unknown' : 'todo',
    detail: input.checked
      ? '已执行过检查，具体结果见诊断信息；写入与查看者阅读需试点同步验证。'
      : '保存后点"检查连接"：只读取字段 schema 与目录元数据，不写远端。',
  });
  return steps;
}

function integrationOf(config: Config): FeishuIntegrationConfig | undefined {
  return config.integrations?.feishu;
}

function projectOf(config: Config, projectId: string): ProjectConfig {
  try {
    const selected = selectProjects(config, projectId)[0];
    if (selected) return selected;
  } catch {
    // 统一在下面报同一类错误
  }
  throw new ApplicationError('未找到项目', 404);
}

// 反推回可粘贴的链接，让「修改目的地」不必重新找两个链接。
// documentUrlBase 是已保存的 <origin>/docx/，缺失时只能返回 null。
function linkFor(
  documentUrlBase: string | null,
  path: string,
  token: string | null,
): string | null {
  if (!documentUrlBase || !token) return null;
  try {
    return `${new URL(documentUrlBase).origin}${path}${token}`;
  } catch {
    return null;
  }
}

export function destinationView(
  project: ProjectConfig,
): ProjectDestinationView {
  const feishu = project.destinations?.feishu;
  const documentUrlBase = feishu?.documentUrlBase ?? null;
  return {
    id: project.id,
    name: project.id,
    enabled: feishu?.enabled ?? false,
    appToken: feishu?.appToken ?? null,
    tableId: feishu?.tableId ?? null,
    folderToken: feishu?.folderToken ?? null,
    documentUrlBase,
    baseUrl: linkFor(documentUrlBase, '/base/', feishu?.appToken ?? null),
    folderUrl: linkFor(
      documentUrlBase,
      '/drive/folder/',
      feishu?.folderToken ?? null,
    ),
    mappedFields: feishu ? Object.keys(feishu.fieldIds).length : 0,
  };
}

export function integrationView(file: string): FeishuIntegrationView {
  const config = loadConfig(file);
  const integration = integrationOf(config);
  const appId = resolveAppId(integration);
  const credentials = identityStatus(integration);
  const projects = config.projects.map(destinationView);
  return {
    appId,
    identity: integration?.identity ?? 'app',
    tenantDomain: integration?.tenantDomain ?? '',
    env: {
      appId: integration?.env?.appId ?? 'TASKBAR_FEISHU_APP_ID',
      appSecret: integration?.env?.appSecret ?? 'TASKBAR_FEISHU_APP_SECRET',
    },
    credentials,
    scope: requestedScopes(),
    configPath: config.path,
    credentialsPath: credentialsFile(),
    projects,
    guide: guide({
      appIdPresent: Boolean(appId),
      secretPresent: credentials.appSecretPresent,
      identity: integration?.identity ?? 'app',
      user: credentials.user,
      destinationReady: projects.some((item) => item.tableId !== null),
      checked: false,
    }),
    permissions: permissionView(),
  };
}

function sanitizeEnv(value: {
  appId?: string | undefined;
  appSecret?: string | undefined;
}): { appId?: string; appSecret?: string } {
  const result: { appId?: string; appSecret?: string } = {};
  if (value.appId?.trim()) result.appId = value.appId.trim();
  if (value.appSecret?.trim()) result.appSecret = value.appSecret.trim();
  return result;
}

export function saveIntegration(
  file: string,
  input: {
    appId?: string | undefined;
    identity?: 'app' | 'user' | undefined;
    tenantDomain?: string | undefined;
    env?:
      | { appId?: string | undefined; appSecret?: string | undefined }
      | undefined;
    appSecret?: string | undefined;
  },
): FeishuIntegrationView {
  const config = loadConfig(file);
  const release = acquireSync(config.statePath);
  try {
    const secret = input.appSecret?.trim();
    if (secret === '') throw new ApplicationError('App Secret 不能为空');
    const current = integrationOf(config) ?? { identity: 'app' as const };
    const next: FeishuIntegrationConfig = {
      identity: input.identity ?? current.identity,
      ...(input.appId === undefined
        ? current.appId === undefined
          ? {}
          : { appId: current.appId }
        : input.appId.trim()
          ? { appId: input.appId.trim() }
          : {}),
      ...(input.tenantDomain === undefined
        ? current.tenantDomain === undefined
          ? {}
          : { tenantDomain: current.tenantDomain }
        : input.tenantDomain.trim()
          ? { tenantDomain: input.tenantDomain.trim() }
          : {}),
      ...(input.env === undefined
        ? current.env === undefined
          ? {}
          : { env: current.env }
        : { env: sanitizeEnv(input.env) }),
    };
    // 无效配置不能覆盖此前可用的凭据。
    parseFeishuIntegration(next);
    if (secret !== undefined) {
      updateCredentials(
        (stored) => ({
          ...stored,
          feishu: { ...stored.feishu, appSecret: secret },
        }),
        credentialsFile(),
      );
    }
    configureFeishuIntegration(file, next);
  } finally {
    release();
  }
  return integrationView(file);
}

export function clearSecret(file: string): FeishuIntegrationView {
  const config = loadConfig(file);
  const release = acquireSync(config.statePath);
  try {
    updateCredentials((current) => {
      const feishu = { ...current.feishu };
      delete feishu.appSecret;
      return { ...current, feishu };
    }, credentialsFile());
  } finally {
    release();
  }
  return integrationView(file);
}

export function sourceFor(
  file: string,
  transport: typeof fetch,
  legacy?: {
    appIdEnv?: string | undefined;
    appSecretEnv?: string | undefined;
    type?: 'app' | 'user' | undefined;
  },
): { appId: string; source: TokenSource } {
  const config = loadConfig(file);
  const integration = integrationOf(config);
  const appId =
    resolveAppId(integration) ||
    (legacy?.appIdEnv ? (process.env[legacy.appIdEnv]?.trim() ?? '') : '');
  if (!appId)
    throw new ApplicationError(
      '尚未配置飞书 App ID；请先到「全局配置」页填写，或设置 TASKBAR_FEISHU_APP_ID',
    );
  try {
    return {
      appId,
      source: createTokenSource({
        appId,
        ...(integration?.identity === undefined
          ? legacy?.type === undefined
            ? {}
            : { kind: legacy.type }
          : { kind: integration.identity }),
        ...(integration?.env === undefined
          ? legacy === undefined
            ? {}
            : { legacy }
          : {
              env: integration.env,
              ...(legacy === undefined ? {} : { legacy }),
            }),
        transport,
      }),
    };
  } catch (error) {
    throw new ApplicationError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * 离线预览只需要"凭据是否齐备"，但必须与 sourceFor() 同源：
 * 全局集成配置 → 集成配置声明的环境变量 → 默认 TASKBAR_FEISHU_APP_ID/SECRET
 * → 本机凭据文件 → 项目级旧 identity 字段。任何一环已配好都不应报缺少凭据。
 */
export function runtimeCredentials(
  config: Config,
  legacy?: FeishuConfig['identity'],
): { appIdPresent: boolean; appSecretPresent: boolean } {
  const { appIdPresent, appSecretPresent } = identityStatus(
    integrationOf(config),
    legacy === undefined ? {} : { legacy },
  );
  return { appIdPresent, appSecretPresent };
}

export function setupFor(file: string, transport: typeof fetch = fetch): Setup {
  const { source } = sourceFor(file, transport);
  return new Setup(setupClient(transport, undefined, source));
}

export interface DriveEntry {
  token: string;
  name: string;
  kind: 'folder' | 'base';
  url: string | null;
}

export interface DriveBrowse {
  folder: { token: string; name: string; url: string | null } | null;
  entries: DriveEntry[];
  /** 同目录下与目的地无关的条目数量，用于说明"为什么只看到几项" */
  ignored: number;
  permission: { scopes: string[]; grantUrl: string } | null;
  message: string | null;
}

/**
 * 只读浏览云空间：从根目录或指定文件夹列出"能作为目的地"的条目。
 * 应用没有 drive:drive:readonly / space:document:retrieve 时不是抛错，
 * 而是返回权限缺口，让界面给出申请入口并保留粘贴链接的退路。
 */
export async function browse(
  file: string,
  input: { folder?: string | undefined } = {},
  transport: typeof fetch = fetch,
): Promise<DriveBrowse> {
  const config = loadConfig(file);
  const domain = config.integrations?.feishu?.tenantDomain ?? '';
  const origin = domain ? `https://${domain}` : '';
  const setup = setupFor(file, transport);
  const wanted = input.folder?.trim() ?? '';
  try {
    const token = wanted || (await setup.root());
    const current = wanted ? await setup.folder(wanted) : null;
    const listing = await setup.files(token);
    return {
      folder: {
        token,
        name: current?.name ?? '我的空间',
        url: current?.url ?? null,
      },
      entries: listing.entries.map((entry) => ({
        token: entry.token,
        name: entry.name || entry.token,
        kind: entry.kind,
        url:
          entry.url ??
          (origin
            ? `${origin}${entry.kind === 'folder' ? '/drive/folder/' : '/base/'}${entry.token}`
            : null),
      })),
      ignored: listing.ignored,
      permission: null,
      message: null,
    };
  } catch (error) {
    if (error instanceof FeishuError && error.code === 99991672) {
      return {
        folder: null,
        entries: [],
        ignored: 0,
        permission: error.scope ?? null,
        message:
          '当前应用还不能浏览云空间，开通下方任一权限并重新发布版本后即可直接选择；在此之前仍可粘贴链接。',
      };
    }
    throw new ApplicationError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

export interface CreatedFolder {
  token: string;
  name: string;
  url: string | null;
}

/**
 * 新建任务根文件夹。父目录默认是云空间根目录；
 * 这是显式写操作，只在用户点"新建文件夹"时调用。
 */
export async function createFolder(
  file: string,
  input: { name: string; parent?: string | undefined },
  transport: typeof fetch = fetch,
): Promise<CreatedFolder> {
  const name = input.name.trim();
  if (!name) throw new ApplicationError('请填写文件夹名称');
  const config = loadConfig(file);
  const origin = originOf(config);
  const setup = setupFor(file, transport);
  const parent = input.parent?.trim()
    ? parseFeishuInput(input.parent, 'folder').token
    : await setup.root();
  try {
    const created = await setup.createFolder(name, parent);
    return {
      token: created.token,
      name,
      url:
        created.url ??
        (origin ? `${origin}/drive/folder/${created.token}` : null),
    };
  } catch (error) {
    throw new ApplicationError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

export interface CreatedBase {
  appToken: string;
  name: string;
  url: string | null;
  tableId: string | null;
  /** 本次实际建好的受管列 */
  created: FieldName[];
  /** 建完仍缺的受管列（字段类型受限时会留在这里） */
  missing: FieldName[];
  /** 建表后清掉的飞书默认数据表名；新建多维表格自带一张 */
  removed: string[];
  /** 想清但没清掉的默认表，界面要提示仍会看到 */
  residue: string[];
  views: BoardViews;
}

/**
 * 新建多维表格：建表时一次写入全部受管列（首列为「任务标题」，满足索引列限制），
 * 再删掉飞书自带的默认「数据表」，返回可直接用于目的地的链接。
 */
export async function createBase(
  file: string,
  input: { name: string; folder?: string | undefined },
  transport: typeof fetch = fetch,
): Promise<CreatedBase> {
  const name = input.name.trim();
  if (!name) throw new ApplicationError('请填写多维表格名称');
  const config = loadConfig(file);
  const origin = originOf(config);
  const setup = setupFor(file, transport);
  try {
    const folderToken = input.folder?.trim()
      ? parseFeishuInput(input.folder, 'folder').token
      : undefined;
    const app = await setup.createBase(name, folderToken);
    const table = await setup.createTable(
      app.appToken,
      '任务',
      fieldPlan.map((item) => item.key),
    );
    // 新建的多维表格自带一张默认「数据表」，首列索引列删不掉；整张删掉，
    // 否则看板里永远多一张飞书默认表。删除失败不阻断，留在 residue 里提示。
    const removed: string[] = [];
    const residue: string[] = [];
    for (const item of await setup.tables(app.appToken)) {
      if (item.id === table.tableId) continue;
      try {
        await setup.deleteTable(app.appToken, item.id);
        removed.push(item.name || item.id);
      } catch {
        residue.push(item.name || item.id);
      }
    }
    const mapping = mapFields(await setup.fields(app.appToken, table.tableId));
    const views = await setup
      .boardViews(app.appToken, table.tableId, mapping.fieldIds)
      .catch((error: unknown) => ({
        configured: [],
        issues: [error instanceof Error ? error.message : String(error)],
      }));
    return {
      appToken: app.appToken,
      name,
      url: app.url ?? (origin ? `${origin}/base/${app.appToken}` : null),
      tableId: table.tableId,
      created: table.created.filter((key) => !mapping.missing.includes(key)),
      missing: mapping.missing,
      removed,
      residue,
      views,
    };
  } catch (error) {
    throw new ApplicationError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

export async function configureBoardViews(
  file: string,
  projectId: string,
  transport: typeof fetch = fetch,
): Promise<BoardViews> {
  const config = loadConfig(file);
  const project = projectOf(config, projectId);
  const { client, destination } = clientFor(file, project, transport);
  const release = acquireSync(config.statePath);
  try {
    return await new Setup(client).boardViews(
      destination.appToken,
      destination.tableId,
      destination.fieldIds,
    );
  } finally {
    release();
  }
}

/** 租户域名（用于拼可点击链接）；未配置时返回空串。 */
function originOf(config: Config): string {
  const domain = config.integrations?.feishu?.tenantDomain ?? '';
  return domain ? `https://${domain}` : '';
}

export interface DestinationInput {
  base: string;
  tableId?: string | undefined;
  folder: string;
}

export interface Inspection {
  base: { token: string; name: string; url: string | null };
  tables: { id: string; name: string }[];
  table: { id: string; name: string } | null;
  fields: { id: string; name: string; type: number; key: string | null }[];
  mapping: FieldMapping;
  folder: { token: string; name: string; url: string | null };
  documentUrlBase: string;
  issues: string[];
}

function planKey(field: RemoteField): string | null {
  const head = field.description
    .split(/[；;，,\s]/)[0]
    ?.trim()
    .toLowerCase();
  return head && head.length ? head : null;
}

/** 只读：解析链接、读取表与字段、读取文件夹，不写任何远端或本地状态。 */
export async function inspect(
  file: string,
  input: DestinationInput,
  transport: typeof fetch = fetch,
): Promise<Inspection> {
  const config = loadConfig(file);
  const setup = setupFor(file, transport);
  const issues: string[] = [];
  const baseInput = parseFeishuInput(input.base, 'base');
  let appToken = baseInput.token;
  let domain = baseInput.domain;
  if (baseInput.kind === 'wiki') {
    const node = await setup.wiki(baseInput.token);
    if (node.kind !== 'bitable')
      throw new ApplicationError(`该 wiki 节点是 ${node.kind}，不是多维表格`);
    appToken = node.token;
  }
  const base = await setup.base(appToken);
  const tables = await setup.tables(appToken);
  if (!tables.length)
    throw new ApplicationError(
      '该多维表格没有数据表，请先在飞书中建一张任务表',
    );
  const requested = input.tableId?.trim() ?? '';
  const linked = baseInput.tableId;
  const byId = (id: string | undefined) =>
    id ? tables.find((item) => item.id === id) : undefined;
  let table: { id: string; name: string } | null = byId(requested) ?? null;
  if (!table && requested) {
    // 目的地换了多维表格、表单还带着旧表 ID：表 ID 不跨 Base 通用。
    // 链接里的 table 参数优先，其次退回唯一的一张表，避免"换个表就报错"。
    const fromLink = byId(linked);
    if (fromLink) {
      table = fromLink;
      issues.push(
        `旧任务表 ${requested} 不在该多维表格中，已改用链接里的 ${fromLink.id}`,
      );
    } else if (tables.length === 1) {
      table = tables[0]!;
      issues.push(
        `旧任务表 ${requested} 不在该多维表格中，已改用唯一的数据表「${table.name}」`,
      );
    } else {
      throw new ApplicationError(
        `多维表格「${base.name}」中没有数据表 ${requested}；当前有 ${tables
          .map((item) => `${item.name}（${item.id}）`)
          .join('、')}。更换多维表格后请重新选择任务表`,
      );
    }
  }
  if (!table && !requested) table = tables.length === 1 ? tables[0]! : null;
  if (!table) issues.push('该多维表格有多张数据表，请选择用作任务看板的那一张');
  let fields: RemoteField[] = [];
  let mapping: FieldMapping = {
    fieldIds: {},
    missing: [],
    mismatched: [],
    unused: [],
  };
  if (table) {
    fields = await setup.fields(appToken, table.id);
    mapping = mapFields(fields);
    if (mapping.missing.length)
      issues.push(
        `缺少受管字段：${mapping.missing.join('、')}；可在向导中确认后创建`,
      );
    if (mapping.mismatched.length)
      issues.push(
        `字段类型不符：${mapping.mismatched
          .map(
            (item) => `${item.key}(需 ${item.expected}，实际 ${item.actual})`,
          )
          .join('、')}`,
      );
  }
  const folderInput = parseFeishuInput(input.folder, 'folder');
  domain = domain ?? folderInput.domain;
  const folder = await setup.folder(folderInput.token);
  const resolvedDomain = domain ?? integrationOf(config)?.tenantDomain;
  if (!resolvedDomain)
    throw new ApplicationError(
      '无法从链接推断租户域名，请在「全局配置」页填写租户域名',
    );
  return {
    base: { token: appToken, name: base.name, url: base.url ?? null },
    tables,
    table: table ? { id: table.id, name: table.name } : null,
    fields: fields.map((field) => ({
      id: field.id,
      name: field.name,
      type: field.type,
      key: planKey(field),
    })),
    mapping,
    folder: {
      token: folder.token,
      name: folder.name,
      url: folder.url ?? null,
    },
    documentUrlBase: documentUrlBase(resolvedDomain),
    issues,
  };
}

export interface ApplyResult {
  inspection: Inspection;
  settings: ReturnType<typeof destinationView>;
  created: string[];
}

/**
 * 写入项目目的地。缺字段必须显式 `createMissingFields` 才写远端结构，
 * 避免"检查连接"顺手改表。
 */
export async function apply(
  file: string,
  projectId: string,
  input: DestinationInput & {
    enabled?: boolean | undefined;
    createMissingFields?: boolean | undefined;
    documentUrlBase?: string | undefined;
  },
  transport: typeof fetch = fetch,
): Promise<ApplyResult> {
  const config = loadConfig(file);
  const project = projectOf(config, projectId);
  let result = await inspect(file, input, transport);
  if (!result.table) throw new ApplicationError('请先选择用作任务看板的数据表');
  const table = result.table;
  const created: string[] = [];
  if (result.mapping.missing.length) {
    if (!input.createMissingFields)
      throw new ApplicationError(
        `数据表缺少受管字段：${result.mapping.missing.join('、')}；确认后勾选"创建缺失字段"再保存`,
      );
    const setup = setupFor(file, transport);
    created.push(
      ...(await setup.createFields(
        result.base.token,
        table.id,
        result.mapping.missing,
      )),
    );
    result = await inspect(file, input, transport);
    if (result.mapping.missing.length)
      throw new ApplicationError(
        `创建后仍缺少字段：${result.mapping.missing.join('、')}`,
      );
  }
  if (result.mapping.mismatched.length)
    throw new ApplicationError(
      `字段类型不符，请先在飞书中修正：${result.mapping.mismatched
        .map((item) => item.key)
        .join('、')}`,
    );
  const destination: FeishuConfig = parseFeishuConfig({
    enabled: input.enabled ?? true,
    appToken: result.base.token,
    tableId: table.id,
    folderToken: result.folder.token,
    documentUrlBase: input.documentUrlBase ?? result.documentUrlBase,
    fieldIds: result.mapping.fieldIds,
  });
  const release = acquireSync(config.statePath);
  try {
    configureFeishu(file, project.id, destination);
  } finally {
    release();
  }
  const updated = loadConfig(file);
  return {
    inspection: result,
    settings: destinationView(projectOf(updated, projectId)),
    created,
  };
}

export interface LoginStart {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresAt: number;
  interval: number;
}

export async function startLogin(
  file: string,
  transport: typeof fetch = fetch,
): Promise<LoginStart> {
  const config = loadConfig(file);
  const integration = integrationOf(config);
  const appId = resolveAppId(integration);
  if (!appId) throw new ApplicationError('请先填写 App ID');
  const secret = resolveAppSecret(integration);
  if (!secret.value)
    throw new ApplicationError('请先填写 App Secret，用户授权需要应用凭据');
  const authorization = await startDeviceAuthorization({
    appId,
    appSecret: secret.value,
    scope: requestedScopes(),
    transport,
  });
  updateCredentials((current) => ({
    ...current,
    feishu: {
      ...current.feishu,
      authorization: { ...authorization, appId, configPath: config.path },
    },
  }));
  return {
    deviceCode: authorization.deviceCode,
    userCode: authorization.userCode,
    verificationUrl: authorization.verificationUrl,
    expiresAt: authorization.expiresAt,
    interval: authorization.interval,
  };
}

export async function completeLogin(
  file: string,
  deviceCode: string,
  transport: typeof fetch = fetch,
): Promise<FeishuIntegrationView> {
  const config = loadConfig(file);
  const integration = integrationOf(config);
  const appId = resolveAppId(integration);
  const secret = resolveAppSecret(integration);
  const authorization = readCredentials().feishu?.authorization;
  if (
    !authorization ||
    authorization.deviceCode !== deviceCode ||
    authorization.configPath !== config.path ||
    authorization.appId !== appId ||
    authorization.expiresAt <= Date.now()
  )
    throw new ApplicationError('授权会话不存在或已过期，请重新发起授权');
  const token = await pollDeviceToken({
    appId,
    appSecret: secret.value,
    authorization,
    transport,
  });
  if (
    readCredentials().feishu?.authorization?.deviceCode !== deviceCode ||
    resolveAppId(integrationOf(loadConfig(file))) !== appId
  )
    throw new ApplicationError('授权配置已改变，请重新发起授权');
  updateCredentials((current) => {
    const feishu = { ...current.feishu, user: token };
    delete feishu.authorization;
    return { ...current, feishu };
  });
  return integrationView(file);
}

export function storeUser(token: FeishuUserToken): void {
  updateCredentials(
    (current) => ({
      ...current,
      feishu: { ...current.feishu, user: token },
    }),
    credentialsFile(),
  );
}

/** 备用入口：粘贴外部获取的用户令牌，只读取身份后保存。 */
export async function importToken(
  file: string,
  accessToken: string,
  transport: typeof fetch = fetch,
): Promise<FeishuIntegrationView> {
  const value = accessToken.trim();
  if (!value) throw new ApplicationError('请粘贴用户访问令牌');
  const token = await importUserToken({ accessToken: value, transport });
  storeUser(token);
  return integrationView(file);
}

export function logout(file: string): FeishuIntegrationView {
  updateCredentials((current) => {
    const feishu = { ...current.feishu };
    delete feishu.user;
    delete feishu.authorization;
    return { ...current, feishu };
  }, credentialsFile());
  return integrationView(file);
}

export function clientFor(
  file: string,
  project: ProjectConfig,
  transport: typeof fetch = fetch,
): { client: FeishuClient; destination: FeishuConfig } {
  const destination = project.destinations?.feishu;
  if (!destination) throw new ApplicationError('该项目尚未配置飞书目的地', 400);
  const { source } = sourceFor(file, transport, destination.identity);
  return {
    client: new FeishuClient(destination, transport, undefined, source),
    destination,
  };
}
