import type { DestinationResult } from './contracts.js';

export interface SyncResult extends DestinationResult {
  projectId: string;
  taskId: string;
  lastAttemptAt: string;
  /** 批量同步已跳过本轮上传：沿用上次的分项结果，不改线上内容。 */
  skipped?: boolean;
  parts: { fields: string; body: string; attachments: string };
  files: {
    path: string;
    status: string;
    url: string | null;
    message: string;
  }[];
}
export interface RemoteMaterial {
  token: string;
  url: string;
  parent: string;
  kind: 'docx' | 'file';
  blocks: string[];
  pendingBlocks: string[];
  replacementReady?: boolean;
  pendingInsert?: {
    route: string;
    body: import('./adapters/feishu/client.js').ObjectData;
  };
  status: string;
  message: string;
}
export interface FeishuTaskState {
  target: string;
  recordId?: string;
  recordRequest?: {
    token: string;
    fields: Record<string, import('./adapters/feishu/client.js').Json>;
  };
  folder?: {
    token: string;
    url: string;
    path: string;
    parent: string;
    moveTask?: string;
  };
  materials: Record<string, RemoteMaterial>;
  creating: string[];
}
