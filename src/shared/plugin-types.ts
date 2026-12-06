export type PluginSourceTier = "workspace" | "user" | "builtin";

export type PluginPermission =
  | "read:library"
  | "read:external-path"
  | "propose:draft-edit"
  | "register:tool"
  | "register:command"
  | "register:style"
  | "register:exporter"
  | "register:view"
  | "register:selection-action";

export interface PluginViewContribution {
  id: string;
  label: string;
  slot: "workspace-mode" | "draft-side-panel";
  componentKey: string;
}

export interface PluginSlashCommand {
  command: string;
  title: string;
  description: string;
  promptTemplate: string;
  pluginId: string;
}

export interface PluginSelectionAction {
  id: string;
  label: string;
  promptTemplate: string;
  pluginId: string;
}

export interface PluginStyleCard {
  id: string;
  name: string;
  platform: string;
  rules: string;
  forbiddenWords?: string[];
  referencePaths: string[];
  pluginId?: string;
}

export interface PluginExporterContribution {
  id: string;
  name: string;
  kind: "html-theme" | "agent-prompt" | "card-splitter" | "prose-pacing";
  description?: string;
  promptTemplate?: string;
  cssContent?: string;
  themeId?: string;
  pluginId: string;
}

export interface PluginConfigField {
  type: "string" | "boolean" | "string[]";
  label: string;
  description?: string;
  default?: unknown;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions?: PluginPermission[];
  main?: string;
  defaultEnabled?: boolean;
  configSchema?: Record<string, PluginConfigField>;
  contributes?: {
    views?: PluginViewContribution[];
    slashCommands?: Array<{
      command: string;
      title: string;
      description: string;
      promptTemplate?: string;
      promptFile?: string;
    }>;
    selectionActions?: Array<{
      id: string;
      label: string;
      promptTemplate?: string;
      promptFile?: string;
    }>;
    stylesDir?: string;
    exporters?: Array<{
      id: string;
      name: string;
      kind: PluginExporterContribution["kind"];
      description?: string;
      themeId?: string;
      promptTemplate?: string;
      promptFile?: string;
      cssFile?: string;
    }>;
    promptFile?: string;
  };
}

export interface LoadedPluginSummary {
  id: string;
  name: string;
  version: string;
  description: string;
  source: PluginSourceTier;
  rootPath: string;
  enabled: boolean;
  overridesBuiltin?: boolean;
  permissions: PluginPermission[];
  slotBadges: string[];
  config: Record<string, unknown>;
  configSchema?: Record<string, PluginConfigField>;
  views: PluginViewContribution[];
  slashCommands: PluginSlashCommand[];
  selectionActions: PluginSelectionAction[];
  styles: PluginStyleCard[];
  exporters: PluginExporterContribution[];
  error?: string;
}
