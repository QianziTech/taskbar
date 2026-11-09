export interface ModuleDefinition {
  name: string;
  description?: string;
}

export interface ProjectConfig {
  id: string;
  root: string;
  docsRoot: string;
  modules?: string[];
  moduleDefinitions?: Record<string, ModuleDefinition>;
  tasks?: string[];
  materials: string[];
  taskIdMappings: Record<string, string>;
}

export interface Config {
  path: string;
  statePath: string;
  projects: ProjectConfig[];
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
