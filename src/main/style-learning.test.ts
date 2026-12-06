import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelConfig, UiPreferences } from "../shared/types";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-style-learn-user-"));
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
const { extractStyleFromSamples, learnStyleRuleFromFeedback } = await import("./style-learning");
const { buildWritingSystemPrompt } = await import("./writing-prompt");

describe("Personal style extraction and feedback learning", () => {
  let root: string;
  let userPluginsRoot: string;
  let workspace: Awaited<ReturnType<typeof initializeWorkspace>>;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-style-learn-"));
    userPluginsRoot = await mkdtemp(path.join(os.tmpdir(), "writing-agent-style-learn-plugins-"));
    workspace = await initializeWorkspace(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(userPluginsRoot, { recursive: true, force: true });
  });

  afterAll(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("extracts a personal style card from published articles and learns from Diff feedback", async () => {
    let replyIndex = 0;
    const replies = [
      JSON.stringify({
        name: "Calm Studio Notes",
        platform: "Xiaohongshu",
        rules: "Open with a concrete observation. Keep paragraphs short and free of hype.",
        forbiddenWords: ["赋能", "颠覆"],
      }),
      JSON.stringify({
        rule: "Never use dramatic rhetorical questions at the end of paragraphs.",
        forbiddenWords: ["难道不是吗"],
      }),
    ];

    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      const replyText = replies[replyIndex++] || "{}";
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
      await mkdir(workspace.publishedPath, { recursive: true });
      await writeFile(
        path.join(workspace.publishedPath, "One.md"),
        "# Building Quietly\n\nI noticed today that small tools stay calmer when they refuse extra panels.",
        "utf8",
      );
      await writeFile(
        path.join(workspace.publishedPath, "Two.md"),
        "# Walking Notes\n\nShort concrete details carry more weight than grand claims.",
        "utf8",
      );

      const host = new PluginHost({ userPluginsRoot });
      await host.loadPlugins(workspace);

      const extracted = await extractStyleFromSamples(
        workspace,
        host,
        ["published/One.md", "published/Two.md"],
      );
      expect(extracted.name).toBe("Calm Studio Notes");
      expect(extracted.platform).toBe("Xiaohongshu");
      expect(extracted.forbiddenWords).toEqual(["赋能", "颠覆"]);
      expect(extracted.referencePaths).toEqual(["published/One.md", "published/Two.md"]);

      await host.saveWorkspaceStyles(workspace, [extracted], extracted.id);

      const learned = await learnStyleRuleFromFeedback(workspace, host, extracted.id, {
        kind: "rejected",
        originalText: "Small tools stay calmer.",
        aiText: "Isn't it obvious that small tools empower everyone?!",
      });
      expect(learned.rule).toBe("Never use dramatic rhetorical questions at the end of paragraphs.");
      expect(learned.forbiddenWords).toContain("难道不是吗");

      const savedMd = await readFile(path.join(workspace.path, ".draft-one", "styles", `${extracted.id}.md`), "utf8");
      expect(savedMd).toContain("Never use dramatic rhetorical questions at the end of paragraphs.");
      expect(savedMd).toContain("难道不是吗");

      const styleCtx = await host.resolveStyleContext(workspace, extracted.id);
      expect(styleCtx).not.toBeNull();
      const sysPrompt = buildWritingSystemPrompt(modelState.config, "", styleCtx);
      expect(sysPrompt).toContain("Never use dramatic rhetorical questions at the end of paragraphs.");
      expect(sysPrompt).toContain("Forbidden words / phrases to strictly avoid: 赋能, 颠覆, 难道不是吗");

      await host.dispose();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
