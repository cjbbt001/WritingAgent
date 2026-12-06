import { app, shell } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs, watch } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { stripFrontmatter } from "../shared/frontmatter";
import type {
  LoadedPluginSummary,
  PluginExporterContribution,
  PluginManifest,
  PluginPermission,
  PluginSelectionAction,
  PluginSlashCommand,
  PluginSourceTier,
  PluginStyleCard,
} from "../shared/plugin-types";
import type { MarkdownFile, WorkspaceInfo, WritingStyle } from "../shared/types";
import * as settingsStore from "./settings";
import { listMarkdown, readMarkdown, searchLibrary, isExternalDocumentPath } from "./workspace";
import type { StylePromptContext } from "./writing-prompt";

export interface DraftEditProposalInput {
  path?: string;
  oldText?: string;
  newText?: string;
  fullContent?: string;
  summary?: string;
}

export interface PluginAgentToolSpec {
  name: string;
  label: string;
  description: string;
  promptSnippet?: string;
  parameters: unknown;
  execute: (
    params: Record<string, unknown>,
    runtime: { proposeDraftEdit: (proposal: DraftEditProposalInput) => Promise<string> },
  ) => Promise<string>;
}

export interface PluginSourceProvider {
  id: string;
  label: string;
  listDocuments: () => Promise<MarkdownFile[]>;
  readDocument: (relativePath: string) => Promise<string>;
  searchDocuments: (query: string) => Promise<MarkdownFile[]>;
}

interface PluginStateFile {
  enabled: Record<string, boolean>;
  configs: Record<string, Record<string, unknown>>;
}

interface WorkspaceStylesManifest {
  hiddenBuiltinIds?: string[];
}

interface ActivePluginRuntime {
  id: string;
  deactivate?: () => Promise<void> | void;
  promptContributors: Array<() => Promise<string> | string>;
  tools: PluginAgentToolSpec[];
  sourceProviders: PluginSourceProvider[];
}

export interface PluginContext {
  pluginId: string;
  pluginDir: string;
  workspacePath: string | null;
  getConfig: () => Record<string, unknown>;
  registerPromptContributor: (fn: () => Promise<string> | string) => void;
  registerAgentTool: (tool: PluginAgentToolSpec) => void;
  registerSourceProvider: (provider: PluginSourceProvider) => void;
  readLibraryDocument: (relativePath: string) => Promise<string>;
  searchLibrary: (query: string, collection?: MarkdownFile["collection"]) => Promise<MarkdownFile[]>;
  proposeDraftEdit: (proposal: DraftEditProposalInput) => Promise<string>;
}

function resolveBuiltinPluginsRoot(): string {
  if (app?.isPackaged && process.resourcesPath) {
    return path.join(process.resourcesPath, "builtin-plugins");
  }
  const appRoot = typeof app?.getAppPath === "function" ? app.getAppPath() : process.cwd();
  return path.join(appRoot, "resources", "builtin-plugins");
}

function isInside(parent: string, target: string): boolean {
  const relative = path.relative(parent, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function resolveInsidePlugin(realPluginDir: string, relativeFile: string): Promise<string> {
  if (!relativeFile || path.isAbsolute(relativeFile)) {
    throw new Error(`Plugin path "${relativeFile}" escapes plugin directory.`);
  }
  const candidate = path.resolve(realPluginDir, relativeFile);
  if (!isInside(realPluginDir, candidate)) {
    throw new Error(`Plugin path "${relativeFile}" escapes plugin directory.`);
  }
  const realTarget = await fs.realpath(candidate);
  if (!isInside(realPluginDir, realTarget)) {
    throw new Error(`Plugin path "${relativeFile}" resolves outside plugin directory.`);
  }
  return realTarget;
}

function parseStyleArray(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "[]") return [];
  const inner = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1).trim() : trimmed;
  if (!inner) return [];
  return inner
    .split(/[,，]/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function parseStyleMarkdown(raw: string, fallbackId: string, pluginId: string): PluginStyleCard {
  const fmMatch = raw.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  let id = fallbackId;
  let name = fallbackId;
  let platform = "";
  let forbiddenWords: string[] = [];
  let referencePaths: string[] = [];
  let body = raw;

  if (fmMatch) {
    body = raw.slice(fmMatch[0].length);
    let listKey: "forbiddenWords" | "referencePaths" | null = null;
    for (const line of fmMatch[1].split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (listKey) {
        const item = line.match(/^\s+-\s+(.+)$/);
        if (item) {
          const val = item[1].trim().replace(/^["']|["']$/g, "");
          if (val) {
            if (listKey === "forbiddenWords") forbiddenWords.push(val);
            else referencePaths.push(val);
          }
          continue;
        }
        listKey = null;
      }
      const kv = line.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1];
      const val = kv[2].trim().replace(/^["']|["']$/g, "");
      if (key === "id" && val) id = val;
      else if (key === "name" && val) name = val;
      else if (key === "platform") platform = val;
      else if (key === "forbiddenWords") {
        if (!kv[2].trim()) listKey = "forbiddenWords";
        else forbiddenWords = parseStyleArray(kv[2]);
      } else if (key === "referencePaths") {
        if (!kv[2].trim()) listKey = "referencePaths";
        else referencePaths = parseStyleArray(kv[2]);
      }
    }
  }

  return {
    id,
    name,
    platform,
    rules: body.trim(),
    ...(forbiddenWords.length ? { forbiddenWords } : {}),
    referencePaths,
    pluginId,
  };
}

function formatStyleScalar(value: string): string {
  if (!value) return '""';
  if (/[:#\[\]{},&*?|>!'"%@`]|^\s|\s$/.test(value)) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return value;
}

function serializeStyleMarkdown(style: WritingStyle): string {
  const lines = [
    `id: ${formatStyleScalar(style.id)}`,
    `name: ${formatStyleScalar(style.name)}`,
    `platform: ${formatStyleScalar(style.platform || "")}`,
    `forbiddenWords: [${(style.forbiddenWords ?? []).map(formatStyleScalar).join(", ")}]`,
    `referencePaths: [${(style.referencePaths ?? []).map(formatStyleScalar).join(", ")}]`,
  ];
  return `---\n${lines.join("\n")}\n---\n\n${style.rules.trim()}\n`;
}

function safeStyleFilename(id: string): string {
  return (id.trim().replace(/[^a-zA-Z0-9_-]/g, "-") || "style") + ".md";
}

function normalizeCommand(command: string): string {
  const trimmed = command.trim();
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export class PluginHost {
  private readonly builtinRoot: string;
  private readonly userPluginsRoot: string;
  private readonly onChanged?: () => void;
  private readonly runtimes = new Map<string, ActivePluginRuntime>();
  private summaries: LoadedPluginSummary[] = [];
  private loadedWorkspacePath: string | null | undefined = undefined;
  private pluginWatcher: ReturnType<typeof watch> | undefined;
  private styleWatcher: ReturnType<typeof watch> | undefined;
  private watchedDir: string | undefined;
  private watchedStylesDir: string | undefined;
  private reloadTimer: ReturnType<typeof setTimeout> | undefined;
  private stateWrites: Promise<unknown> = Promise.resolve();
  private loadPromise: Promise<LoadedPluginSummary[]> | null = null;

  constructor(options?: { builtinRoot?: string; userPluginsRoot?: string; onChanged?: () => void }) {
    this.builtinRoot = options?.builtinRoot ?? resolveBuiltinPluginsRoot();
    this.userPluginsRoot = options?.userPluginsRoot ?? path.join(app.getPath("userData"), "plugins");
    this.onChanged = options?.onChanged;
  }

  private statePath(workspace: WorkspaceInfo | null): string {
    return workspace
      ? path.join(workspace.path, ".draft-one", "plugins-state.json")
      : path.join(app.getPath("userData"), "plugins-state.json");
  }

  private async readState(workspace: WorkspaceInfo | null): Promise<PluginStateFile> {
    try {
      const raw = await fs.readFile(this.statePath(workspace), "utf8");
      const parsed = JSON.parse(raw) as Partial<PluginStateFile>;
      return {
        enabled: parsed.enabled && typeof parsed.enabled === "object" ? parsed.enabled : {},
        configs: parsed.configs && typeof parsed.configs === "object" ? parsed.configs : {},
      };
    } catch {
      return { enabled: {}, configs: {} };
    }
  }

  private writeState(workspace: WorkspaceInfo | null, state: PluginStateFile): Promise<void> {
    const next = this.stateWrites.catch(() => {}).then(async () => {
      const target = this.statePath(workspace);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const temp = `${target}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, JSON.stringify(state, null, 2), "utf8");
        await fs.rename(temp, target);
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    });
    this.stateWrites = next;
    return next;
  }

  private async disposeRuntimes(): Promise<void> {
    for (const runtime of this.runtimes.values()) {
      try {
        await runtime.deactivate?.();
      } catch {
        // Ignore teardown errors on reload
      }
    }
    this.runtimes.clear();
  }

  private watchPluginsFolder(workspace: WorkspaceInfo | null): void {
    const targetDir = workspace ? path.join(workspace.path, ".draft-one", "plugins") : undefined;
    if (this.watchedDir !== targetDir || !this.pluginWatcher) {
      this.pluginWatcher?.close();
      this.pluginWatcher = undefined;
      this.watchedDir = targetDir;
      if (targetDir) {
        void fs
          .stat(targetDir)
          .then((stat) => {
            if (!stat.isDirectory() || this.watchedDir !== targetDir) return;
            this.pluginWatcher = watch(targetDir, { recursive: true }, () => {
              if (this.reloadTimer) clearTimeout(this.reloadTimer);
              this.reloadTimer = setTimeout(() => {
                void this.loadPlugins(workspace).then(() => this.onChanged?.());
              }, 150);
            });
            this.pluginWatcher.on("error", () => {
              this.pluginWatcher?.close();
              this.pluginWatcher = undefined;
            });
          })
          .catch(() => {});
      }
    }

    const stylesDir = workspace ? path.join(workspace.path, ".draft-one", "styles") : undefined;
    if (this.watchedStylesDir !== stylesDir || !this.styleWatcher) {
      this.styleWatcher?.close();
      this.styleWatcher = undefined;
      this.watchedStylesDir = stylesDir;
      if (stylesDir) {
        void fs
          .stat(stylesDir)
          .then((stat) => {
            if (!stat.isDirectory() || this.watchedStylesDir !== stylesDir) return;
            this.styleWatcher = watch(stylesDir, { recursive: true }, () => {
              if (this.reloadTimer) clearTimeout(this.reloadTimer);
              this.reloadTimer = setTimeout(() => {
                void this.loadPlugins(workspace).then(() => this.onChanged?.());
              }, 150);
            });
            this.styleWatcher.on("error", () => {
              this.styleWatcher?.close();
              this.styleWatcher = undefined;
            });
          })
          .catch(() => {});
      }
    }
  }

  private async readStyleDirectory(dirPath: string, pluginId: string): Promise<PluginStyleCard[]> {
    const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
    const cards: PluginStyleCard[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
      const content = await fs.readFile(path.join(dirPath, entry.name), "utf8");
      const fallbackId = path.basename(entry.name, path.extname(entry.name));
      cards.push(parseStyleMarkdown(content, fallbackId, pluginId));
    }
    return cards;
  }

  private async loadWorkspaceStyleOverrides(
    workspace: WorkspaceInfo,
    builtinCards: PluginStyleCard[],
    pluginId: string,
  ): Promise<PluginStyleCard[]> {
    const stylesDir = path.join(workspace.path, ".draft-one", "styles");
    const exists = await fs.stat(stylesDir).then((s) => s.isDirectory(), () => false);
    if (!exists) {
      let legacyStyles: WritingStyle[] | undefined;
      try {
        legacyStyles =
          typeof settingsStore.getUiPreferences === "function"
            ? (await settingsStore.getUiPreferences()).styles
            : undefined;
      } catch {
        legacyStyles = undefined;
      }
      if (legacyStyles) {
        const builtinIds = new Set(builtinCards.map((c) => c.id));
        const builtinMap = new Map(builtinCards.map((c) => [c.id, c]));
        const differs =
          legacyStyles.length !== builtinCards.length ||
          legacyStyles.some((item) => {
            const b = builtinMap.get(item.id);
            return (
              !b ||
              b.name !== item.name ||
              b.platform !== item.platform ||
              b.rules.trim() !== item.rules.trim() ||
              JSON.stringify(b.referencePaths) !== JSON.stringify(item.referencePaths) ||
              JSON.stringify(b.forbiddenWords ?? []) !== JSON.stringify(item.forbiddenWords ?? [])
            );
          });
        if (differs) {
          await fs.mkdir(stylesDir, { recursive: true });
          const legacyIds = new Set(legacyStyles.map((s) => s.id));
          const hiddenBuiltinIds = [...builtinIds].filter((id) => !legacyIds.has(id));
          await fs.writeFile(
            path.join(stylesDir, "_manifest.json"),
            JSON.stringify({ hiddenBuiltinIds }, null, 2),
            "utf8",
          );
          for (const style of legacyStyles) {
            await fs.writeFile(
              path.join(stylesDir, safeStyleFilename(style.id)),
              serializeStyleMarkdown(style),
              "utf8",
            );
          }
          return legacyStyles.map((style) => ({ ...style, pluginId }));
        }
      }
      return builtinCards;
    }

    let hiddenIds = new Set<string>();
    try {
      const rawManifest = JSON.parse(await fs.readFile(path.join(stylesDir, "_manifest.json"), "utf8")) as WorkspaceStylesManifest;
      hiddenIds = new Set(rawManifest.hiddenBuiltinIds ?? []);
    } catch {
      // Optional manifest
    }
    const workspaceCards = await this.readStyleDirectory(stylesDir, pluginId);
    const merged = new Map<string, PluginStyleCard>();
    for (const card of builtinCards) {
      if (!hiddenIds.has(card.id)) merged.set(card.id, card);
    }
    for (const card of workspaceCards) {
      merged.set(card.id, card);
    }
    return [...merged.values()];
  }

  private async scanTier(
    rootDir: string,
    source: PluginSourceTier,
  ): Promise<Array<{ manifest: PluginManifest; dir: string; realDir: string; source: PluginSourceTier }>> {
    const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
    const found: Array<{ manifest: PluginManifest; dir: string; realDir: string; source: PluginSourceTier }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dir = path.join(rootDir, entry.name);
      const manifestPath = path.join(dir, "plugin.json");
      try {
        const raw = await fs.readFile(manifestPath, "utf8");
        const manifest = JSON.parse(raw) as PluginManifest;
        if (!manifest.id || !manifest.name || !manifest.version) continue;
        const realDir = await fs.realpath(dir);
        found.push({ manifest, dir, realDir, source });
      } catch {
        // Skip folders without valid plugin.json
      }
    }
    return found;
  }

  async loadPlugins(workspace: WorkspaceInfo | null): Promise<LoadedPluginSummary[]> {
    const run = (async () => {
      await this.disposeRuntimes();
      this.watchPluginsFolder(workspace);

      const tiers: Array<[string, PluginSourceTier]> = [
        ...(workspace ? [[path.join(workspace.path, ".draft-one", "plugins"), "workspace"] as [string, PluginSourceTier]] : []),
        [this.userPluginsRoot, "user"],
        [this.builtinRoot, "builtin"],
      ];

      const discovered: Array<{ manifest: PluginManifest; dir: string; realDir: string; source: PluginSourceTier }> = [];
      for (const [tierRoot, source] of tiers) {
        discovered.push(...(await this.scanTier(tierRoot, source)));
      }

      const builtinIds = new Set(discovered.filter((item) => item.source === "builtin").map((item) => item.manifest.id));
      const winners = new Map<string, { manifest: PluginManifest; dir: string; realDir: string; source: PluginSourceTier }>();
      for (const item of discovered) {
        if (!winners.has(item.manifest.id)) {
          winners.set(item.manifest.id, item);
        }
      }

      const state = await this.readState(workspace);
      const summaries: LoadedPluginSummary[] = [];

      for (const item of winners.values()) {
        const { manifest, realDir, source } = item;
        const enabled = state.enabled[manifest.id] ?? (manifest.defaultEnabled ?? true);
        const permissions: PluginPermission[] = Array.isArray(manifest.permissions) ? manifest.permissions : [];
        const permSet = new Set<PluginPermission>(permissions);

        const defaultConfig: Record<string, unknown> = {};
        for (const [key, field] of Object.entries(manifest.configSchema ?? {})) {
          if (field.default !== undefined) defaultConfig[key] = field.default;
        }
        const config = { ...defaultConfig, ...(state.configs[manifest.id] ?? {}) };

        const views = manifest.contributes?.views ?? [];
        const slashCommands: PluginSlashCommand[] = [];
        const selectionActions: PluginSelectionAction[] = [];
        const exporters: PluginExporterContribution[] = [];
        let styles: PluginStyleCard[] = [];
        let error: string | undefined;

        try {
          if (manifest.contributes?.promptFile) {
            await resolveInsidePlugin(realDir, manifest.contributes.promptFile);
          }

          for (const cmd of manifest.contributes?.slashCommands ?? []) {
            let promptTemplate = cmd.promptTemplate ?? "";
            if (cmd.promptFile) {
              const target = await resolveInsidePlugin(realDir, cmd.promptFile);
              promptTemplate = (await fs.readFile(target, "utf8")).trim();
            }
            slashCommands.push({
              command: normalizeCommand(cmd.command),
              title: cmd.title,
              description: cmd.description,
              promptTemplate,
              pluginId: manifest.id,
            });
          }

          for (const action of manifest.contributes?.selectionActions ?? []) {
            let promptTemplate = action.promptTemplate ?? "";
            if (action.promptFile) {
              const target = await resolveInsidePlugin(realDir, action.promptFile);
              promptTemplate = (await fs.readFile(target, "utf8")).trim();
            }
            selectionActions.push({
              id: action.id,
              label: action.label,
              promptTemplate,
              pluginId: manifest.id,
            });
          }

          if (manifest.contributes?.stylesDir) {
            const stylesRoot = await resolveInsidePlugin(realDir, manifest.contributes.stylesDir);
            const rawCards = await this.readStyleDirectory(stylesRoot, manifest.id);
            styles =
              manifest.id === "style-engine" && workspace
                ? await this.loadWorkspaceStyleOverrides(workspace, rawCards, manifest.id)
                : rawCards;
          }

          for (const exp of manifest.contributes?.exporters ?? []) {
            let promptTemplate = exp.promptTemplate;
            let cssContent: string | undefined;
            if (exp.promptFile) {
              const target = await resolveInsidePlugin(realDir, exp.promptFile);
              promptTemplate = (await fs.readFile(target, "utf8")).trim();
            }
            if (exp.cssFile) {
              const target = await resolveInsidePlugin(realDir, exp.cssFile);
              cssContent = await fs.readFile(target, "utf8");
            }
            exporters.push({
              id: exp.id,
              name: exp.name,
              kind: exp.kind,
              description: exp.description,
              promptTemplate,
              cssContent,
              themeId: exp.themeId,
              pluginId: manifest.id,
            });
          }

          if (enabled) {
            const runtime: ActivePluginRuntime = {
              id: manifest.id,
              promptContributors: [],
              tools: [],
              sourceProviders: [],
            };

            if (manifest.contributes?.promptFile) {
              const target = await resolveInsidePlugin(realDir, manifest.contributes.promptFile);
              const text = (await fs.readFile(target, "utf8")).trim();
              if (text) runtime.promptContributors.push(() => text);
            }

            if (manifest.main) {
              const mainTarget = await resolveInsidePlugin(realDir, manifest.main);
              const stat = await fs.stat(mainTarget);
              const mod = (await import(`${pathToFileURL(mainTarget).href}?v=${stat.mtimeMs}`)) as {
                activate?: (ctx: PluginContext) => Promise<void> | void;
                deactivate?: () => Promise<void> | void;
              };
              runtime.deactivate = mod.deactivate;

              const requirePerm = (perm: PluginPermission) => {
                if (!permSet.has(perm)) {
                  throw new Error(`Plugin "${manifest.id}" lacks permission "${perm}".`);
                }
              };

              let activeProposeHandler: ((proposal: DraftEditProposalInput) => Promise<string>) | null = null;
              const ctx: PluginContext = {
                pluginId: manifest.id,
                pluginDir: realDir,
                workspacePath: workspace?.path ?? null,
                getConfig: () => ({ ...config }),
                registerPromptContributor: (fn) => {
                  runtime.promptContributors.push(fn);
                },
                registerAgentTool: (tool) => {
                  requirePerm("register:tool");
                  const wrapped: PluginAgentToolSpec = {
                    ...tool,
                    execute: async (params, toolRuntime) => {
                      activeProposeHandler = toolRuntime.proposeDraftEdit;
                      try {
                        return await tool.execute(params, toolRuntime);
                      } finally {
                        activeProposeHandler = null;
                      }
                    },
                  };
                  runtime.tools.push(wrapped);
                },
                registerSourceProvider: (provider) => {
                  requirePerm("read:external-path");
                  runtime.sourceProviders.push(provider);
                },
                readLibraryDocument: async (relativePath) => {
                  requirePerm("read:library");
                  if (!workspace) throw new Error("No workspace selected.");
                  return readMarkdown(workspace, relativePath);
                },
                searchLibrary: async (query, collection) => {
                  requirePerm("read:library");
                  if (!workspace) throw new Error("No workspace selected.");
                  return searchLibrary(workspace, query, collection);
                },
                proposeDraftEdit: async (proposal) => {
                  requirePerm("propose:draft-edit");
                  if (!activeProposeHandler) {
                    throw new Error("proposeDraftEdit can only be called during an active agent tool execution.");
                  }
                  return activeProposeHandler(proposal);
                },
              };

              if (typeof mod.activate === "function") {
                await mod.activate(ctx);
              }
            }

            this.runtimes.set(manifest.id, runtime);
          }
        } catch (cause) {
          error = cause instanceof Error ? cause.message : String(cause);
          this.runtimes.delete(manifest.id);
        }

        const slotBadges: string[] = [];
        if (views.length) slotBadges.push("view");
        if (styles.length || permSet.has("register:style")) slotBadges.push("style");
        if (exporters.length) slotBadges.push("exporter");
        if (slashCommands.length) slotBadges.push("command");
        if (selectionActions.length) slotBadges.push("selection");
        if (this.runtimes.get(manifest.id)?.tools.length || permSet.has("register:tool")) slotBadges.push("tool");
        if (this.runtimes.get(manifest.id)?.sourceProviders.length || permSet.has("read:external-path")) {
          slotBadges.push("source");
        }

        summaries.push({
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          source,
          rootPath: realDir,
          enabled,
          ...(source !== "builtin" && builtinIds.has(manifest.id) ? { overridesBuiltin: true } : {}),
          permissions,
          slotBadges: [...new Set(slotBadges)],
          config,
          ...(manifest.configSchema ? { configSchema: manifest.configSchema } : {}),
          views,
          slashCommands,
          selectionActions,
          styles,
          exporters,
          ...(error ? { error } : {}),
        });
      }

      this.summaries = summaries;
      this.loadedWorkspacePath = workspace?.path ?? null;
      return summaries;
    })();

    this.loadPromise = run;
    return run;
  }

  async ensureLoaded(workspace: WorkspaceInfo | null): Promise<LoadedPluginSummary[]> {
    const key = workspace?.path ?? null;
    if (this.loadedWorkspacePath === key && this.loadPromise) {
      return this.loadPromise;
    }
    return this.loadPlugins(workspace);
  }

  async setPluginEnabled(
    workspace: WorkspaceInfo | null,
    pluginId: string,
    enabled: boolean,
  ): Promise<LoadedPluginSummary[]> {
    const state = await this.readState(workspace);
    state.enabled[pluginId] = enabled;
    await this.writeState(workspace, state);
    const loaded = await this.loadPlugins(workspace);
    this.onChanged?.();
    return loaded;
  }

  async savePluginConfig(
    workspace: WorkspaceInfo | null,
    pluginId: string,
    config: Record<string, unknown>,
  ): Promise<LoadedPluginSummary[]> {
    const state = await this.readState(workspace);
    state.configs[pluginId] = config;
    await this.writeState(workspace, state);
    const loaded = await this.loadPlugins(workspace);
    this.onChanged?.();
    return loaded;
  }

  async saveWorkspaceStyles(
    workspace: WorkspaceInfo,
    styles: WritingStyle[],
    activeStyleId: string | null,
  ): Promise<LoadedPluginSummary[]> {
    const stylesDir = path.join(workspace.path, ".draft-one", "styles");
    await fs.mkdir(stylesDir, { recursive: true });
    const summaries = await this.ensureLoaded(workspace);
    const stylePlugin = summaries.find((item) => item.id === "style-engine");
    const builtinIds = new Set<string>();
    if (stylePlugin) {
      const builtinManifestDir = path.join(this.builtinRoot, "style-engine", "styles");
      for (const card of await this.readStyleDirectory(builtinManifestDir, "style-engine")) {
        builtinIds.add(card.id);
      }
    }
    const keptFiles = new Set<string>();
    for (const style of styles) {
      const filename = safeStyleFilename(style.id);
      keptFiles.add(filename);
      await fs.writeFile(path.join(stylesDir, filename), serializeStyleMarkdown(style), "utf8");
    }
    const existingEntries = await fs.readdir(stylesDir, { withFileTypes: true }).catch(() => []);
    for (const entry of existingEntries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".md") && !keptFiles.has(entry.name)) {
        await fs.rm(path.join(stylesDir, entry.name), { force: true }).catch(() => {});
      }
    }
    const activeSet = new Set(styles.map((s) => s.id));
    const hiddenBuiltinIds = [...builtinIds].filter((id) => !activeSet.has(id));
    await fs.writeFile(
      path.join(stylesDir, "_manifest.json"),
      JSON.stringify({ hiddenBuiltinIds }, null, 2),
      "utf8",
    );
    if (typeof settingsStore.saveUiPreferences === "function") {
      await settingsStore.saveUiPreferences({ styles, activeStyleId });
    }
    const reloaded = await this.loadPlugins(workspace);
    this.onChanged?.();
    return reloaded;
  }

  async openPluginsFolder(workspace: WorkspaceInfo): Promise<string> {
    const dir = path.join(workspace.path, ".draft-one", "plugins");
    await fs.mkdir(dir, { recursive: true });
    this.watchPluginsFolder(workspace);
    if (typeof shell?.openPath === "function") {
      await shell.openPath(dir);
    }
    return dir;
  }

  async resolveStyleContext(
    workspace: WorkspaceInfo,
    activeStyleId?: string | null,
  ): Promise<StylePromptContext | null> {
    if (!activeStyleId) return null;
    const summaries = await this.ensureLoaded(workspace);
    const allStyles = summaries
      .filter((plugin) => plugin.enabled && !plugin.error)
      .flatMap((plugin) => plugin.styles);
    const style = allStyles.find((item) => item.id === activeStyleId);
    if (!style) return null;

    const samples: Array<{ path: string; title: string; excerpt: string }> = [];
    if (style.referencePaths?.length) {
      const localFiles = await listMarkdown(workspace).catch(() => []);
      const extFiles = await this.listExternalDocuments(workspace).catch(() => []);
      const files = [...localFiles, ...extFiles];
      for (const refPath of style.referencePaths.slice(0, 3)) {
        const file = files.find((item) => item.path === refPath);
        if (!file) continue;
        try {
          const raw = isExternalDocumentPath(file.path)
            ? await this.readExternalDocument(workspace, file.path)
            : await readMarkdown(workspace, file.path);
          const body = stripFrontmatter(raw).trim();
          if (body) samples.push({ path: file.path, title: file.title, excerpt: body.slice(0, 1200) });
        } catch {
          // Ignore missing reference sample files
        }
      }
    }
    return { style, ...(samples.length ? { samples } : {}) };
  }

  async resolvePromptFragments(workspace: WorkspaceInfo): Promise<string[]> {
    await this.ensureLoaded(workspace);
    const fragments: string[] = [];
    for (const summary of this.summaries) {
      if (!summary.enabled || summary.error) continue;
      const runtime = this.runtimes.get(summary.id);
      if (!runtime) continue;
      for (const contributor of runtime.promptContributors) {
        const text = String(await contributor()).trim();
        if (text) fragments.push(text);
      }
    }
    return fragments;
  }

  async getAgentTools(workspace: WorkspaceInfo): Promise<PluginAgentToolSpec[]> {
    await this.ensureLoaded(workspace);
    const tools: PluginAgentToolSpec[] = [];
    for (const summary of this.summaries) {
      if (!summary.enabled || summary.error) continue;
      const runtime = this.runtimes.get(summary.id);
      if (runtime?.tools.length) tools.push(...runtime.tools);
    }
    return tools;
  }

  async getSourceProviders(workspace: WorkspaceInfo): Promise<PluginSourceProvider[]> {
    await this.ensureLoaded(workspace);
    const providers: PluginSourceProvider[] = [];
    for (const summary of this.summaries) {
      if (!summary.enabled || summary.error) continue;
      const runtime = this.runtimes.get(summary.id);
      if (runtime?.sourceProviders.length) providers.push(...runtime.sourceProviders);
    }
    return providers;
  }

  async listExternalDocuments(workspace: WorkspaceInfo): Promise<MarkdownFile[]> {
    const providers = await this.getSourceProviders(workspace);
    const all: MarkdownFile[] = [];
    for (const provider of providers) {
      try {
        all.push(...(await provider.listDocuments()));
      } catch {
        // Skip failing external provider cleanly
      }
    }
    return all.sort((a, b) => b.modifiedAt - a.modifiedAt);
  }

  async readExternalDocument(workspace: WorkspaceInfo, virtualPath: string): Promise<string> {
    const providers = await this.getSourceProviders(workspace);
    for (const provider of providers) {
      try {
        return await provider.readDocument(virtualPath);
      } catch {
        // Try next provider
      }
    }
    throw new Error("External document not found.");
  }

  async searchExternalDocuments(workspace: WorkspaceInfo, query: string): Promise<MarkdownFile[]> {
    if (!query.trim()) return this.listExternalDocuments(workspace);
    const providers = await this.getSourceProviders(workspace);
    const all: MarkdownFile[] = [];
    for (const provider of providers) {
      try {
        all.push(...(await provider.searchDocuments(query)));
      } catch {
        // Skip failing external provider cleanly
      }
    }
    return all;
  }

  async getSignature(workspace: WorkspaceInfo): Promise<string> {
    await this.ensureLoaded(workspace);
    const prompts = await this.resolvePromptFragments(workspace);
    const tools = await this.getAgentTools(workspace);
    return createHash("sha256")
      .update(
        JSON.stringify({
          plugins: this.summaries.map((s) => [s.id, s.enabled, s.version, s.source, s.error ?? ""]),
          prompts,
          tools: tools.map((t) => [t.name, t.description]),
        }),
      )
      .digest("hex");
  }

  async dispose(): Promise<void> {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.pluginWatcher?.close();
    this.pluginWatcher = undefined;
    this.styleWatcher?.close();
    this.styleWatcher = undefined;
    await this.disposeRuntimes();
  }
}
