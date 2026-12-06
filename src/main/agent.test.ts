import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import type { AgentEvent, ModelConfig } from "../shared/types";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-runtime-"));
const trashItem = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ app: { getPath: () => userData }, shell: { trashItem } }));
const settings = vi.hoisted(() => ({ config: {} as ModelConfig }));
vi.mock("./settings", () => ({ getModelConfig: async () => settings.config, saveModelConfig: async (config: ModelConfig) => { settings.config = config; } }));
const { DraftOneAgent } = await import("./agent");
const { initializeWorkspace, readMarkdown, createDraft } = await import("./workspace");

it("runs Pi against a local simulated model, uses restricted tools, and persists clean messages", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-flow-"));
  const events: AgentEvent[] = [];
  const requests: any[] = [];
  const publishedPath = "published/Community article.md";
  const publishedText = "# Community article\n\nPublished original.";
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body); requests.push(payload);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const calls = [
      { name: "search_library", arguments: { query: "community", collection: "published" } },
      { name: "read_material", arguments: { path: publishedPath } },
      { name: "read_material", arguments: { path: "note.md" } },
      { name: "read_material", arguments: { path: "drafts/Attached file.md" } },
      { name: "edit_draft", arguments: { path: publishedPath, old_text: "Published original.", new_text: "Overwrite." } },
      { name: "write_draft", arguments: { path: publishedPath, title: "Community article", content: "Overwrite." } },
      { name: "write_draft", arguments: { title: "Community", content: "# Community\n\nA supported draft.\n\n[Source](../note.md)\n", create_new: true } },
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
  await writeFile(path.join(workspace.libraryPath, publishedPath), publishedText);
  const agent = new DraftOneAgent(async () => ({ workspace, emit: (event) => events.push(event) }));
  try {
    const session = await agent.createSession();
    const attached = await createDraft(workspace, "Attached file");
    await agent.attachDraft(session.id, attached.path);
    await agent.send(session.id, "Write a community draft.");
    expect(JSON.stringify(requests[0].messages.find((message: any) => message.role === "user").content)).toContain("Open draft: drafts/Attached file.md");
    expect(events.filter((event) => event.type === "done")).toHaveLength(1);
    expect(events.filter((event) => event.type === "error")).toEqual([]);
    expect(events.filter((event) => event.type === "tool-start")).toHaveLength(7);
    expect(requests[1].messages.at(-1).content).toContain(publishedPath);
    expect(requests[1].messages.at(-1).content).not.toContain("note.md");
    expect(requests[2].messages.at(-1).content).toContain(publishedText);
    expect(requests[3].messages.at(-1).content).toContain("Community life.");
    expect(requests[4].messages.at(-1).content).toContain("# Attached file");
    expect(events.filter(event => event.type === "tool-end" && event.error?.includes("not a draft"))).toHaveLength(2);
    expect(await agent.listDraftEdits()).toEqual([]);
    expect(await readMarkdown(workspace, publishedPath)).toBe(publishedText);
    expect(await readMarkdown(workspace, "drafts/Community.md")).toContain("../note.md");
    expect((await agent.getMessages(session.id))[0].text).toBe("Write a community draft.");
    expect(events).toContainEqual(expect.objectContaining({ type: "response-start", model: "local-test-model", thinkingLevel: "off", sessionId: session.id }));
    expect(requests[0].messages.find((message: any) => message.role === "system").content).toContain("writing assistant");
    const outgoingPrompt = requests[0].messages.find((message: any) => message.role === "system").content;
    expect(outgoingPrompt).toContain('"product":"Draft One"');
    expect(outgoingPrompt).toContain('"configuredModelId":"local-test-model"');
    expect(outgoingPrompt).toContain("Pi TypeScript SDK");
    expect(outgoingPrompt).not.toMatch(/you are (?:anthropic|claude)/i);
    expect(requests[0].tools.map((tool: any) => tool.function.name).sort()).toEqual(["edit_draft", "read_material", "read_open_draft", "search_library", "write_draft"]);
    await agent.dispose();
    const restored = new DraftOneAgent(async () => ({ workspace, emit: () => {} }));
    expect((await restored.getMessages(session.id)).some((message) => message.text.includes("Draft saved"))).toBe(true);
    expect((await restored.getMessages(session.id)).find((message) => message.role === "assistant")).toMatchObject({ model: "local-test-model", thinkingLevel: "off" });
    settings.config = { ...settings.config, model: "restored-model-id" };
    await restored.send(session.id, "Which model is configured now?");
    const restoredRequest = requests.at(-1);
    expect(restoredRequest.model).toBe("restored-model-id");
    const history = (await restored.getMessages(session.id)).filter((message) => message.role === "assistant");
    expect(history[0]).toMatchObject({ model: "local-test-model", thinkingLevel: "off" });
    expect(history.at(-1)).toMatchObject({ model: "restored-model-id", thinkingLevel: "off" });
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

it("rejects ambiguous replacements, groups revisions, and persists session management", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-review-"));
  const events: AgentEvent[] = [];
  const bodies: { model: string }[] = [];
  const actions = [
    ["edit_draft", { old_text: "Same.", new_text: "Wrong." }],
    ["edit_draft", { old_text: "First: Same.", new_text: "First: Updated." }],
    ["edit_draft", { old_text: "Second: Same.", new_text: "Second: Also updated." }],
    undefined,
    ["write_draft", { title: "Review", content: "# Review\n\nFull rewrite\n" }],
  ] as const;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const payload = JSON.parse(body);
    bodies.push(payload);
    const call = actions[bodies.length - 1];
    const send = (delta: object, finish: string | null) => response.write("data: " + JSON.stringify({ id: "mock", object: "chat.completion.chunk", model: payload.model, choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n");
    response.writeHead(200, { "content-type": "text/event-stream" });
    send({ role: "assistant" }, null);
    if (call) send({ tool_calls: [{ index: 0, id: "edit_" + bodies.length, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }, null);
    else { send({ reasoning_content: "Reasoning from endpoint." }, null); send({ content: "Review ready." }, null); }
    send({}, call ? "tool_calls" : "stop");
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  settings.config = { provider: "custom", baseUrl: "http://127.0.0.1:" + port + "/v1", model: "local-test-model", apiKey: "", hasApiKey: false, thinkingLevel: "off" };
  const workspace = await initializeWorkspace(root);
  const host = async () => ({ workspace, emit: (event: AgentEvent) => events.push(event) });
  const agent = new DraftOneAgent(host);
  try {
    const session = await agent.createSession();
    const draft = await createDraft(workspace, "Review");
    const original = "# Review\n\nFirst: Same.\n\nSecond: Same.\n";
    await writeFile(path.join(workspace.libraryPath, draft.path), original);
    await agent.attachDraft(session.id, draft.path);
    await agent.send(session.id, "Revise those two lines.");
    expect(events.filter(event => event.type === "error")).toEqual([]);
    expect(events.some(event => event.type === "tool-end" && event.error?.includes("more than once"))).toBe(true);
    const edits = events.filter(event => event.type === "draft-edit-proposed").map(event => event.edit);
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({
      workspacePath: workspace.path, sessionId: session.id, originalContent: original,
      proposedContent: "# Review\n\nFirst: Updated.\n\nSecond: Also updated.\n",
    });
    expect(await readMarkdown(workspace, draft.path)).toBe(original);
    expect(await agent.listDraftEdits()).toEqual([edits[0]]);
    await agent.send(session.id, "Propose a full rewrite.");
    const pending = await agent.listDraftEdits();
    expect(pending).toHaveLength(2);
    expect(pending[1]).toMatchObject({ originalContent: original, proposedContent: "# Review\n\nFull rewrite\n", fullRewrite: true });
    expect(await readMarkdown(workspace, draft.path)).toBe(original);
    await expect(readMarkdown(workspace, "drafts/Review-2.md")).rejects.toThrow();
    const partial = await agent.reviewDraftEdit(session.id, edits[0].id, 0, 0, true);
    expect(partial.pending).toBeNull();
    expect(await readMarkdown(workspace, draft.path)).toBe("# Review\n\nFirst: Updated.\n\nSecond: Also updated.\n");
    await expect(agent.reviewDraftEdit(session.id, edits[0].id, 0, 0, true)).rejects.toThrow("proposal has changed");
    expect(await agent.listDraftEdits()).toEqual([pending[1]]);
    await expect(agent.reviewDraftEdit(session.id, pending[1].id, 0, null, true)).rejects.toThrow("draft changed or moved");
    expect(events).toContainEqual(expect.objectContaining({ type: "thinking", text: "Reasoning from endpoint.", sessionId: session.id }));
    await agent.renameSession(session.id, "Reviewed session");
    await agent.dispose();
    const reopened = new DraftOneAgent(host);
    expect((await reopened.listSessions())[0].title).toBe("Reviewed session");
    expect((await reopened.getMessages(session.id)).at(-1)?.thinking).toBe("Reasoning from endpoint.");
    await reopened.deleteSession(session.id);
    expect(trashItem).toHaveBeenCalledWith(expect.stringMatching(/\.jsonl$/));
    expect(await new DraftOneAgent(host).listSessions()).toEqual([]);
    await expect(new DraftOneAgent(host).getMessages(session.id)).rejects.toThrow("not found");
  } finally {
    await agent.dispose();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

it("relocates and applies non-conflicting hunks after manual edits while rejecting conflicting hunks", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-partial-"));
  const events: AgentEvent[] = [];
  const actions = [
    ["edit_draft", { old_text: "First paragraph.", new_text: "First AI." }],
    ["edit_draft", { old_text: "Second paragraph.", new_text: "Second AI." }],
    undefined,
  ] as const;
  let calls = 0;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const payload = JSON.parse(body);
    const call = actions[calls++];
    const send = (delta: object, finish: string | null) =>
      response.write("data: " + JSON.stringify({ id: "mock", object: "chat.completion.chunk", model: payload.model, choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n");
    response.writeHead(200, { "content-type": "text/event-stream" });
    send({ role: "assistant" }, null);
    if (call) send({ tool_calls: [{ index: 0, id: "c_" + calls, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }, null);
    else send({ content: "Done." }, null);
    send({}, call ? "tool_calls" : "stop");
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  settings.config = { provider: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, model: "local-test-model", apiKey: "", hasApiKey: false, thinkingLevel: "off" };
  const workspace = await initializeWorkspace(root);
  const agent = new DraftOneAgent(async () => ({ workspace, emit: (event) => events.push(event) }));
  try {
    const session = await agent.createSession();
    const draft = await createDraft(workspace, "Partial");
    const original = "# Partial\n\nFirst paragraph.\n\nMiddle untouched.\n\nSecond paragraph.\n";
    await writeFile(path.join(workspace.libraryPath, draft.path), original);
    await agent.attachDraft(session.id, draft.path);
    await agent.send(session.id, "Improve both paragraphs.");
    const [proposal] = await agent.listDraftEdits();
    expect(proposal).toBeTruthy();

    // User manually edits the first paragraph on disk.
    const manual = "# Partial\n\nFirst edited by user.\n\nMiddle untouched.\n\nSecond paragraph.\n";
    await writeFile(path.join(workspace.libraryPath, draft.path), manual);

    // Rejecting or accepting the conflicting hunk 0 fails safely without overwriting manual edit.
    await expect(agent.reviewDraftEdit(session.id, proposal.id, 0, 0, true)).rejects.toThrow("draft changed or moved");
    // Accepting hunk 1 succeeds and preserves the user's manual edit in paragraph 1.
    const result = await agent.reviewDraftEdit(session.id, proposal.id, 0, 1, true);
    expect(result.pending).toBeNull();
    expect(await readMarkdown(workspace, draft.path)).toBe("# Partial\n\nFirst edited by user.\n\nMiddle untouched.\n\nSecond AI.\n");
  } finally {
    await agent.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
