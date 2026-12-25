export interface ModuleDefinition {
  name: string;
  description?: string;
}

/**
 * 飞书运行身份与凭据引用。凭据值不进入配置文件：本机凭据文件保存 appSecret
 * 与用户令牌，环境变量存在时优先，便于定时任务复用同一套设置。
 */
export interface FeishuIntegrationConfig {
  identity: 'app' | 'user';
  appId?: string;
  tenantDomain?: string;
  env?: { appId?: string; appSecret?: string };
}

export interface ProjectConfig {
  id: string;
  root: string;
  docsRoot: string;
  /** Resolved shared formal checkout; docsRoot remains the stable logical prefix. */
  docsPath?: string;
  modules?: string[];
  moduleDefinitions?: Record<string, ModuleDefinition>;
  tasks?: string[];
  materials: string[];
  taskIdMappings: Record<string, string>;
  destinations?: {
    feishu?: import('./adapters/feishu/config.js').FeishuConfig;
    /** 任务包存档仓：提交受管路径即备份，记录由提交承载。 */
    git?: import('./adapters/git.js').GitConfig;
  };
}

export interface Config {
  path: string;
  statePath: string;
  projects: ProjectConfig[];
  integrations?: { feishu?: FeishuIntegrationConfig };
}

export type {
  Diagnostic,
  Task,
  MaterialIssue,
  Materials,
} from './api/schemas.js';

export interface IdentityLookup {
  find(projectId: string, relativeDirectory: string): string | undefined;
}
