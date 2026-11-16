import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import type { AgentEvent, ModelConfig } from "../shared/types";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-runtime-"));
vi.mock("electron", () => ({ app: { getPath: () => userData } }));
const settings = vi.hoisted(() => ({ config: {} as ModelConfig }));
vi.mock("./settings", () => ({ getModelConfig: async () => settings.config, saveModelConfig: async (config: ModelConfig) => { settings.config = config; } }));
const { WritingAgent } = await import("./agent");
const { initializeWorkspace, readMarkdown } = await import("./workspace");

it("runs Pi against a local simulated model, uses restricted tools, and persists clean messages", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-flow-"));
  const events: AgentEvent[] = [];
  const requests: any[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body); requests.push(payload);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const calls = [
      { name: "search_library", arguments: { query: "community" } },
      { name: "read_material", arguments: { path: "note.md" } },
      { name: "write_draft", arguments: { title: "Community", content: "# Community\n\nA supported draft.\n\n[Source](../note.md)\n" } },
    ];
    const call = calls[requests.length - 1];
    const delta = call ? { tool_calls: [{ index: 0, id: `call_${requests.length}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] } : { content: "Draft saved with [source](../note.md)." };
    const chunk = (change: object, finish: string | null) => `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", model: payload.model, choices: [{ index: 0, delta: change, finish_reason: finish }] })}\n\n`;
    response.write(chunk({ role: "assistant" }, null));
    response.write(chunk(delta, null));
    response.write(chunk({}, call ? "tool_calls" : "stop"));
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  settings.config = { provider: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, model: "local-test-model", apiKey: "local-test-key", hasApiKey: true, thinkingLevel: "off" };
  const workspace = await initializeWorkspace(root);
  await writeFile(path.join(workspace.libraryPath, "note.md"), "# Notes\n\nCommunity life.");
  const agent = new WritingAgent(async () => ({ workspace, emit: (event) => events.push(event) }));
  try {
    const session = await agent.createSession();
    await agent.send(session.id, "Write a community draft.");
    expect(events.filter((event) => event.type === "done")).toHaveLength(1);
    expect(events.filter((event) => event.type === "error")).toEqual([]);
    expect(events.filter((event) => event.type === "tool-start")).toHaveLength(3);
    expect(await readMarkdown(workspace, "drafts/Community.md")).toContain("../note.md");
    expect((await agent.getMessages(session.id))[0].text).toBe("Write a community draft.");
    expect(requests[0].messages.find((message: any) => message.role === "system").content).toContain("writing assistant");
    const outgoingPrompt = requests[0].messages.find((message: any) => message.role === "system").content;
    expect(outgoingPrompt).toContain('"product":"Writing Agent"');
    expect(outgoingPrompt).toContain('"configuredModelId":"local-test-model"');
    expect(outgoingPrompt).toContain("Pi TypeScript SDK");
    expect(outgoingPrompt).not.toMatch(/you are (?:anthropic|claude)/i);
    expect(requests[0].tools.map((tool: any) => tool.function.name).sort()).toEqual(["read_material", "read_open_draft", "search_library", "write_draft"]);
    await agent.dispose();
    const restored = new WritingAgent(async () => ({ workspace, emit: () => {} }));
    expect((await restored.getMessages(session.id)).some((message) => message.text.includes("Draft saved"))).toBe(true);
    settings.config = { ...settings.config, model: "restored-model-id" };
    await restored.send(session.id, "Which model is configured now?");
    const restoredRequest = requests.at(-1);
    expect(restoredRequest.model).toBe("restored-model-id");
    expect(restoredRequest.messages.find((message: any) => message.role === "system").content).toContain('"configuredModelId":"restored-model-id"');
    await restored.dispose();
  } finally {
    await agent.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

afterAll(async () => { await rm(userData, { recursive: true, force: true }); });
