import { loadConfig, configureFeishu, selectProjects } from '../config.js';
import { parseFeishuConfig } from '../adapters/feishu/config.js';
import {
  identityStatus,
  type IdentityStatus,
} from '../adapters/feishu/auth.js';
import { Records } from '../adapters/feishu/records.js';
import { Drive } from '../adapters/feishu/drive.js';
import { acquireSync } from './sync-lock.js';
import { ApplicationError } from './tasks.js';
import { clientFor, destinationView } from './feishu-setup.js';

function project(file: string, projectId: string) {
  const config = loadConfig(file);
  let selected;
  try {
    selected = selectProjects(config, projectId)[0];
  } catch {
    throw new ApplicationError('未找到项目', 404);
  }
  if (!selected) throw new ApplicationError('未找到项目', 404);
  return { config, selected };
}
const diagnostics = new Map<
  string,
  { ok: boolean; message: string; checkedAt: string }
>();

export function feishuSettings(file: string, projectId: string) {
  const { config, selected } = project(file, projectId);
  const destination = selected.destinations?.feishu ?? null;
  const integration = config.integrations?.feishu;
  const status: IdentityStatus = identityStatus(integration);
  return {
    projectId,
    config: destination,
    destination: destinationView(selected),
    identity: {
      kind: status.kind,
      appIdPresent: status.appIdPresent,
      appSecretPresent: status.appSecretPresent,
      secretSource: status.secretSource,
      user: status.user,
    },
    diagnostic: diagnostics.get(`${file}:${projectId}`) ?? null,
  };
}

export function saveFeishuSettings(
  file: string,
  projectId: string,
  input: unknown,
) {
  const settings = parseFeishuConfig(input);
  const { config } = project(file, projectId);
  const release = acquireSync(config.statePath);
  try {
    configureFeishu(file, projectId, settings);
    diagnostics.delete(`${file}:${projectId}`);
  } finally {
    release();
  }
  return feishuSettings(file, projectId);
}

export async function checkFeishu(
  file: string,
  projectId: string,
  transport: typeof fetch = fetch,
) {
  const { selected } = project(file, projectId);
  let ok = false;
  let message = '';
  try {
    if (!selected.destinations?.feishu) throw new Error('飞书未配置');
    const { client, destination } = clientFor(file, selected, transport);
    await client.accessToken();
    const records = new Records(client);
    await records.schema();
    await records.probe();
    const drive = new Drive(
      client,
      { target: 'check', materials: {}, creating: [] },
      () => {},
    );
    const meta = await drive.metadata(destination.folderToken, 'folder');
    if (typeof meta.url !== 'string' || !meta.url)
      throw new Error('项目目录元数据缺少链接');
    await drive.children(destination.folderToken);
    ok = true;
    message = `鉴权（${client.identity === 'user' ? '用户身份' : '应用身份'}）、任务字段、记录检索和项目目录读取通过；写权限、图片/画板及查看者阅读待试点验证`;
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  diagnostics.set(`${file}:${projectId}`, {
    ok,
    message,
    checkedAt: new Date().toISOString(),
  });
  return feishuSettings(file, projectId);
}
