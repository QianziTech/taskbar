import { z } from 'zod';

export const selection = z
  .object({
    project: z.string().min(1).optional(),
    task: z.string().min(1).optional(),
    module: z.string().min(1).optional(),
    state: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
  })
  .strict();
export const workspaceInput = z
  .object({
    id: z.string().min(1).optional(),
    workspaceRoot: z.string().trim().min(1),
    docsRoot: z.string().trim().default(''),
    scope: z.enum(['workspace', 'global']).default('workspace'),
    enabled: z.boolean(),
  })
  .strict();
export type WorkspaceInput = z.infer<typeof workspaceInput>;
export type Workspace = WorkspaceInput & {
  id: string;
  phase: string;
  diagnostic?: string;
};
export interface WorkspaceList {
  profile: string;
  documentPath: string;
  workspaces: Workspace[];
  canAdd: boolean;
}
export interface Project {
  id: string;
  name: string;
  root: string;
}
export interface Task {
  projectId: string;
  taskId: string;
  title: string;
  module: string;
  classification: string | null;
  state: string | null;
  area: string;
  priority: string | null;
  updatedAt: string;
  readme: string;
  conflicts: string[];
  nextStep: string;
}
export interface Diagnostic {
  path?: string;
  message?: string;
  reason?: string;
}
export interface TaskList {
  ok: boolean;
  tasks: Task[];
  errors: Diagnostic[];
}
export interface Detail {
  ok: boolean;
  task: Task;
  materials: {
    files: string[];
    unresolved: Diagnostic[];
    references: Diagnostic[];
    completeSelection: boolean;
  };
  errors: Diagnostic[];
  destinations: { destination: string; status: string; message: string }[];
}
export interface Detection {
  status: 'supported' | 'unsupported' | 'uncertain';
  reason: string;
  workspace_root?: string;
  docs_root?: string;
  hooks_enabled?: boolean;
}
export type Call = <T>(
  operation: string,
  input?: object,
  signal?: AbortSignal,
) => Promise<T>;
