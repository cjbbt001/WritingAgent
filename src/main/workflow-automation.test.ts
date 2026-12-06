import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelConfig, UiPreferences } from "../shared/types";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-workflow-user-"));
const modelState = vi.hoisted(() => ({
  config: {} as ModelConfig,
  ui: { language: "en", styles: undefined, activeStyleId: null } as Partial<UiPreferences>,
}));

vi.mock("electron", () => ({
  app: { getPath: () => userData, isPackaged: false, getAppPath: () => process.cwd() },
  shell: { trashItem: vi.fn(), openPath: vi.fn() },
}));
vi.mock("./settings", () => ({
  getModelConfig: async () => modelState.config,
  getUiPreferences: async () => modelState.ui,
  saveUiPreferences: async (patch: Partial<UiPreferences>) => {
    modelState.ui = { ...modelState.ui, ...patch };
    return modelState.ui;
  },
}));

const { initializeWorkspace } = await import("./workspace");
const { PluginHost } = await import("./plugin-host");
const { createIdeaDraftFromTopic, generateTopicBrief } = await import("./workflow-automation");

describe("Workflow automation and slash commands", () => {
  let root: string;
  let userPluginsRoot: string;
  let externalRoot: string;
  let workspace: Awaited<ReturnType<typeof initializeWorkspace>>;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-workflow-ws-"));
    userPluginsRoot = await mkdtemp(path.join(os.tmpdir(), "writing-agent-workflow-plugins-"));
    externalRoot = await mkdtemp(path.join(os.tmpdir(), "writing-agent-workflow-ext-"));
    workspace = await initializeWorkspace(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(userPluginsRoot, { recursive: true, force: true });
    await rm(externalRoot, { recursive: true, force: true });
  });

  afterAll(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("registers /brief and /outline slash commands on workflow-automation", async () => {
    const host = new PluginHost({
      builtinRoot: path.resolve(process.cwd(), "resources", "builtin-plugins"),
      userPluginsRoot,
    });
    const plugins = await host.loadPlugins(workspace);
    const workflow = plugins.find((plugin) => plugin.id === "workflow-automation");
    expect(workflow).toBeTruthy();
    expect(workflow?.error).toBeUndefined();
    expect(workflow?.slashCommands.map((cmd) => cmd.command)).toEqual(["/brief", "/outline"]);
    expect(workflow?.slashCommands[0].promptTemplate).toContain("3 to 5");
    expect(workflow?.slashCommands[1].promptTemplate).toContain("edit_draft");
  });

  it("synthesizes topic briefs across local and external sources and creates idea drafts", async () => {
    await mkdir(workspace.libraryPath, { recursive: true });
    await writeFile(
      path.join(workspace.libraryPath, "Quiet Tools.md"),
      "# Quiet Tools\n\nLocal-first tools reduce cognitive friction for deep writing.",
      "utf8",
    );
    await writeFile(
      path.join(externalRoot, "Obsidian Clip.md"),
      "# Obsidian Clip\n\nExternal Zotero and Obsidian notes stay read-only while informing drafts.",
      "utf8",
    );

    const host = new PluginHost({
      builtinRoot: path.resolve(process.cwd(), "resources", "builtin-plugins"),
      userPluginsRoot,
    });
    await host.savePluginConfig(workspace, "external-sources", {
      sources: [`Vault=${externalRoot}`],
    });

    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      const replyText = JSON.stringify([
        {
          title: "Why Local-First Tools Stay Calm",
          angle: "Pairing read-only external notes with crisp local drafts eliminates tab overload.",
          outline: ["The cost of cloud noise", "Read-only knowledge mounting", "Closing loop"],
          sourcePaths: ["Quiet Tools.md", "@external/Vault/Obsidian Clip.md", "invented/fake.md"],
        },
      ]);
      if (payload.stream) {
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const chunk = (delta: object, finish: string | null) =>
          `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", model: payload.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
        response.write(chunk({ role: "assistant" }, null));
        response.write(chunk({ content: replyText }, null));
        response.write(chunk({}, "stop"));
        response.end("data: [DONE]\n\n");
      } else {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            id: "mock",
            object: "chat.completion",
            model: payload.model,
            choices: [{ index: 0, message: { role: "assistant", content: replyText }, finish_reason: "stop" }],
          }),
        );
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    modelState.config = {
      provider: "custom",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: "local-test-model",
      apiKey: "local-test-key",
      hasApiKey: true,
      thinkingLevel: "off",
    };

    try {
      const briefs = await generateTopicBrief(workspace, host, 14);
      expect(briefs).toHaveLength(1);
      expect(briefs[0].title).toBe("Why Local-First Tools Stay Calm");
      expect(briefs[0].sourcePaths).toEqual(["Quiet Tools.md", "@external/Vault/Obsidian Clip.md"]);

      const created = await createIdeaDraftFromTopic(workspace, briefs[0]);
      expect(created.file.collection).toBe("drafts");
      expect(created.file.stage).toBe("idea");
      expect(created.pinnedPaths).toEqual(["Quiet Tools.md", "@external/Vault/Obsidian Clip.md"]);

      const savedDisk = await readFile(path.join(workspace.libraryPath, created.file.path), "utf8");
      expect(savedDisk).toContain("stage: idea");
      expect(savedDisk).toContain("## Outline");
      expect(savedDisk).toContain("@external/Vault/Obsidian Clip.md");
    } finally {
      server.close();
    }
  });
});
