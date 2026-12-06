import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { UiPreferences } from "../shared/types";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-plugin-user-"));
const openPath = vi.hoisted(() => vi.fn());
const settingsState = vi.hoisted(() => ({
  ui: {
    language: "en",
    theme: "dark",
    editorFontSize: 16,
    agentFontSize: 15,
    draftEditMode: "review",
    sessionTitleModel: null,
    editorLineHeight: 1.7,
    editorWidth: "medium",
    showWordCount: true,
    autoSaveMinutes: 10,
    showThinking: true,
    customInstructions: "",
  } as Partial<UiPreferences>,
}));

vi.mock("electron", () => ({
  app: { getPath: () => userData, isPackaged: false, getAppPath: () => process.cwd() },
  shell: { trashItem: vi.fn(), openPath },
}));
vi.mock("./settings", () => ({
  getUiPreferences: async () => settingsState.ui,
  saveUiPreferences: async (patch: Partial<UiPreferences>) => {
    settingsState.ui = { ...settingsState.ui, ...patch };
    return settingsState.ui;
  },
}));

const { createDraft, deleteMarkdown, initializeWorkspace, moveMarkdown, readMarkdown, renameMarkdown, saveMarkdown, updateDocumentMeta } = await import("./workspace");
const { PluginHost } = await import("./plugin-host");

describe("PluginHost", () => {
  let root: string;
  let workspace: Awaited<ReturnType<typeof initializeWorkspace>>;
  let userPluginsRoot: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-plugins-ws-"));
    userPluginsRoot = await mkdtemp(path.join(os.tmpdir(), "writing-agent-plugins-global-"));
    workspace = await initializeWorkspace(root);
    settingsState.ui = {
      language: "en",
      styles: undefined,
      activeStyleId: null,
    };
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(userPluginsRoot, { recursive: true, force: true });
  });

  afterAll(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("discovers builtin plugins and parses declarative style cards and exporters", async () => {
    const host = new PluginHost({ userPluginsRoot });
    const plugins = await host.loadPlugins(workspace);
    expect(plugins.map((p) => p.id).sort()).toEqual([
      "channel-distributors",
      "external-sources",
      "studio-kanban",
      "style-engine",
      "workflow-automation",
    ]);

    const styleEngine = plugins.find((p) => p.id === "style-engine")!;
    expect(styleEngine.styles).toHaveLength(3);
    expect(styleEngine.styles.map((s) => s.id)).toContain("deep-opinion");

    const dist = plugins.find((p) => p.id === "channel-distributors")!;
    expect(dist.exporters.filter((e) => e.kind === "html-theme")).toHaveLength(3);
    expect(dist.exporters.find((e) => e.id === "xiaohongshu")?.promptTemplate).toContain("小红书");
    await host.dispose();
  });

  it("allows workspace plugins to override builtins and contribute slash commands", async () => {
    const wsPluginsDir = path.join(workspace.path, ".draft-one", "plugins");
    const overrideDir = path.join(wsPluginsDir, "channel-distributors");
    const customDir = path.join(wsPluginsDir, "quick-summary");
    await mkdir(overrideDir, { recursive: true });
    await mkdir(customDir, { recursive: true });

    await writeFile(
      path.join(overrideDir, "plugin.json"),
      JSON.stringify({
        id: "channel-distributors",
        name: "My Custom Distributors",
        version: "2.0.0",
        description: "Workspace override",
        permissions: ["register:exporter"],
        contributes: {
          exporters: [{ id: "custom-x", name: "X Post", kind: "agent-prompt", promptTemplate: "Turn into X post." }],
        },
      }),
      "utf8",
    );

    await writeFile(
      path.join(customDir, "plugin.json"),
      JSON.stringify({
        id: "quick-summary",
        name: "Quick Summary",
        version: "1.0.0",
        description: "Adds /summary slash command",
        permissions: ["register:command"],
        contributes: {
          slashCommands: [
            {
              command: "summary",
              title: "Summarize draft",
              description: "Summarize current draft in 3 bullets",
              promptFile: "summary.md",
            },
          ],
        },
      }),
      "utf8",
    );
    await writeFile(path.join(customDir, "summary.md"), "Summarize this draft in 3 bullets.", "utf8");

    const host = new PluginHost({ userPluginsRoot });
    const plugins = await host.loadPlugins(workspace);
    const overridden = plugins.find((p) => p.id === "channel-distributors")!;
    expect(overridden.source).toBe("workspace");
    expect(overridden.overridesBuiltin).toBe(true);
    expect(overridden.exporters).toHaveLength(1);
    expect(overridden.exporters[0].name).toBe("X Post");

    const summary = plugins.find((p) => p.id === "quick-summary")!;
    expect(summary.slashCommands[0].command).toBe("/summary");
    expect(summary.slashCommands[0].promptTemplate).toBe("Summarize this draft in 3 bullets.");
    await host.dispose();
  });

  it("persists enable/disable toggles across reloads and gates resolveStyleContext", async () => {
    const host1 = new PluginHost({ userPluginsRoot });
    await host1.loadPlugins(workspace);
    expect(await host1.resolveStyleContext(workspace, "deep-opinion")).not.toBeNull();

    await host1.setPluginEnabled(workspace, "style-engine", false);
    expect(await host1.resolveStyleContext(workspace, "deep-opinion")).toBeNull();
    await host1.dispose();

    const host2 = new PluginHost({ userPluginsRoot });
    const reloaded = await host2.loadPlugins(workspace);
    expect(reloaded.find((p) => p.id === "style-engine")?.enabled).toBe(false);
    expect(await host2.resolveStyleContext(workspace, "deep-opinion")).toBeNull();
    await host2.dispose();
  });

  it("enforces permissions on script plugins, blocks path traversal, and routes proposals safely", async () => {
    const wsPluginsDir = path.join(workspace.path, ".draft-one", "plugins");
    const goodDir = path.join(wsPluginsDir, "good-script");
    const badPermDir = path.join(wsPluginsDir, "bad-perm");
    const escapeDir = path.join(wsPluginsDir, "escape-path");
    await mkdir(goodDir, { recursive: true });
    await mkdir(badPermDir, { recursive: true });
    await mkdir(escapeDir, { recursive: true });

    await writeFile(
      path.join(goodDir, "plugin.json"),
      JSON.stringify({
        id: "good-script",
        name: "Good Script",
        version: "1.0.0",
        description: "Registers a tool that proposes edits",
        permissions: ["register:tool", "propose:draft-edit"],
        main: "main.mjs",
      }),
      "utf8",
    );
    await writeFile(
      path.join(goodDir, "main.mjs"),
      `export function activate(ctx) {
        ctx.registerPromptContributor(() => "Always stay concise.");
        ctx.registerAgentTool({
          name: "custom_polish",
          label: "Custom Polish",
          description: "Proposes a polish edit",
          parameters: {},
          execute: async (_params, runtime) => {
            return runtime.proposeDraftEdit({ oldText: "Hello", newText: "Hello world", summary: "Polish" });
          }
        });
      }`,
      "utf8",
    );

    await writeFile(
      path.join(badPermDir, "plugin.json"),
      JSON.stringify({
        id: "bad-perm",
        name: "Bad Perm",
        version: "1.0.0",
        description: "Missing register:tool permission",
        permissions: ["read:library"],
        main: "main.mjs",
      }),
      "utf8",
    );
    await writeFile(
      path.join(badPermDir, "main.mjs"),
      `export function activate(ctx) {
        ctx.registerAgentTool({ name: "forbidden", label: "x", description: "x", parameters: {}, execute: async () => "" });
      }`,
      "utf8",
    );

    await writeFile(
      path.join(escapeDir, "plugin.json"),
      JSON.stringify({
        id: "escape-path",
        name: "Escape Path",
        version: "1.0.0",
        description: "Attempts path traversal",
        permissions: ["register:command"],
        contributes: {
          slashCommands: [{ command: "leak", title: "Leak", description: "Leak", promptFile: "../secret.md" }],
        },
      }),
      "utf8",
    );

    const draft = await createDraft(workspace, "TestDraft");
    const host = new PluginHost({ userPluginsRoot });
    const plugins = await host.loadPlugins(workspace);

    const good = plugins.find((p) => p.id === "good-script")!;
    expect(good.error).toBeUndefined();
    const prompts = await host.resolvePromptFragments(workspace);
    expect(prompts).toContain("Always stay concise.");
    const tools = await host.getAgentTools(workspace);
    expect(tools).toHaveLength(1);
    const proposeSpy = vi.fn().mockResolvedValue("Proposal queued");
    const toolResult = await tools[0].execute({}, { proposeDraftEdit: proposeSpy });
    expect(toolResult).toBe("Proposal queued");
    expect(proposeSpy).toHaveBeenCalledWith({ oldText: "Hello", newText: "Hello world", summary: "Polish" });
    expect(await readMarkdown(workspace, draft.path)).toBe("# TestDraft\n\n");

    const bad = plugins.find((p) => p.id === "bad-perm")!;
    expect(bad.error).toContain('lacks permission "register:tool"');

    const escaped = plugins.find((p) => p.id === "escape-path")!;
    expect(escaped.error).toContain("escapes plugin directory");
    await host.dispose();
  });

  it("migrates legacy styles from settings.json into workspace .draft-one/styles/*.md", async () => {
    settingsState.ui = {
      ...settingsState.ui,
      styles: [
        {
          id: "my-voice",
          name: "Personal Voice",
          platform: "Xiaohongshu",
          rules: "Keep paragraphs under 3 lines.",
          referencePaths: [],
        },
      ],
      activeStyleId: "my-voice",
    };

    const host = new PluginHost({ userPluginsRoot });
    const plugins = await host.loadPlugins(workspace);
    const stylePlugin = plugins.find((p) => p.id === "style-engine")!;
    expect(stylePlugin.styles).toHaveLength(1);
    expect(stylePlugin.styles[0].name).toBe("Personal Voice");

    const files = await readdir(path.join(workspace.path, ".draft-one", "styles"));
    expect(files).toContain("my-voice.md");
    const md = await readFile(path.join(workspace.path, ".draft-one", "styles", "my-voice.md"), "utf8");
    expect(md).toContain("Personal Voice");
    expect(md).toContain("Keep paragraphs under 3 lines.");
    await host.dispose();
  });

  it("mounts external Obsidian folders as read-only, ignores hidden folders, and blocks all writes", async () => {
    const externalDir = await mkdtemp(path.join(os.tmpdir(), "writing-agent-obsidian-"));
    try {
      await mkdir(path.join(externalDir, ".obsidian"), { recursive: true });
      await writeFile(path.join(externalDir, ".obsidian", "app.json"), '{"theme":"moonstone"}', "utf8");
      await writeFile(path.join(externalDir, ".obsidian", "HiddenNote.md"), "# Secret\n\nShould be ignored.", "utf8");
      await mkdir(path.join(externalDir, "Architecture"), { recursive: true });
      const spaceFile = path.join(externalDir, "Architecture", "Space.md");
      const spaceText = "---\ntags: [urban, public]\n---\n\n# Civic Space\n\nPublic plazas anchor everyday city life.\n";
      await writeFile(spaceFile, spaceText, "utf8");

      const host = new PluginHost({ userPluginsRoot });
      await host.loadPlugins(workspace);
      await host.savePluginConfig(workspace, "external-sources", {
        sources: [`Obsidian=${externalDir}`],
      });

      const listed = await host.listExternalDocuments(workspace);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        path: "@external/Obsidian/Architecture/Space.md",
        title: "Space",
        collection: "library",
        readOnly: true,
        sourceLabel: "Obsidian",
        tags: ["urban", "public"],
      });

      const hits = await host.searchExternalDocuments(workspace, "plazas");
      expect(hits).toHaveLength(1);
      expect(hits[0].matchSnippet).toContain("plazas");

      const content = await host.readExternalDocument(workspace, "@external/Obsidian/Architecture/Space.md");
      expect(content).toBe(spaceText);

      // Hard read-only enforcement across all mutation operations
      await expect(saveMarkdown(workspace, "@external/Obsidian/Architecture/Space.md", "Overwrite")).rejects.toThrow("read-only");
      await expect(deleteMarkdown(workspace, "@external/Obsidian/Architecture/Space.md")).rejects.toThrow("read-only");
      await expect(moveMarkdown(workspace, "@external/Obsidian/Architecture/Space.md", "drafts")).rejects.toThrow("read-only");
      await expect(renameMarkdown(workspace, "@external/Obsidian/Architecture/Space.md", "Other")).rejects.toThrow("read-only");
      await expect(updateDocumentMeta(workspace, "@external/Obsidian/Architecture/Space.md", { tags: ["x"] })).rejects.toThrow("read-only");
      expect(await readFile(spaceFile, "utf8")).toBe(spaceText);

      await host.dispose();
    } finally {
      await rm(externalDir, { recursive: true, force: true });
    }
  });
});
