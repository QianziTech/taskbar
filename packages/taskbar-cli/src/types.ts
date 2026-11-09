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

export interface Diagnostic {
  projectId: string;
  path: string;
  message: string;
}

export interface Task {
  projectId: string;
  taskId: string;
  identitySource: 'frontmatter' | 'mapping' | 'stored' | 'derived';
  title: string;
  module: string;
  classification: string | null;
  area: 'active' | 'archive';
  relativeDirectory: string;
  readme: string;
  state: string | null;
  rawState: string | null;
  stateSource: 'frontmatter' | 'body' | 'unknown';
  nextStep: string;
  warnings: string[];
  conflicts: string[];
}

export interface MaterialIssue {
  path: string;
  reason: string;
  referencedBy?: string;
  referencedByAll?: string[];
}

export interface Materials {
  files: string[];
  excluded: MaterialIssue[];
  unresolved: MaterialIssue[];
  references: MaterialIssue[];
  completeSelection: boolean;
}

export interface IdentityLookup {
  find(projectId: string, relativeDirectory: string): string | undefined;
}
