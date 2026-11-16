import { app } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import { createAgentSession, DefaultResourceLoader, defineTool, ModelRuntime, SessionManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import type { Model, TextContent } from "@earendil-works/pi-ai";
import type { AgentEvent, AgentMessage, ChatSessionSummary, ModelConfig, WorkspaceInfo } from "../shared/types";
import { listMarkdown, readMarkdown, searchLibrary, saveDraft, createDraft } from "./workspace";
import { getModelConfig, saveModelConfig } from "./settings";
import { buildWritingSystemPrompt } from "./writing-prompt";

interface SessionMetadata {
  id: string;
  title: string;
  draftPath?: string;
  updatedAt: number;
}

interface SessionRecord {
  manager: SessionManager;
  session?: AgentSession;
  metadata: SessionMetadata;
  configSignature?: string;
}

interface AgentHostContext {
  workspace: WorkspaceInfo;
  emit: (event: AgentEvent) => void;
}

const sessionRoot = (workspace: WorkspaceInfo) => path.join(app.getPath("userData"), "sessions", createHash("sha256").update(workspace.path.toLowerCase()).digest("hex").slice(0, 20));
const metadataPath = (workspace: WorkspaceInfo) => path.join(sessionRoot(workspace), "index.json");

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((item): item is TextContent => Boolean(item && typeof item === "object" && "type" in item && item.type === "text"))
    .map((item) => item.text).join("");
}

function visibleUserText(content: unknown): string {
  return extractText(content).split("\n\n<writing-context>")[0].trim();
}

function markdownTitle(content: string): string {
  return content.match(/^#\s+(.+)$/m)?.[1]?.trim() || "Untitled";
}

function modelSignature(config: ModelConfig): string {
  return createHash("sha256").update(JSON.stringify([config.provider, config.baseUrl, config.model, config.apiKey])).digest("hex");
}

export class WritingAgent {
  private readonly records = new Map<string, SessionRecord>();
  private running: AgentSession | null = null;
  private starting = false;

  constructor(private readonly getContext: () => Promise<AgentHostContext>) {}

  private async readMetadata(workspace: WorkspaceInfo): Promise<SessionMetadata[]> {
    try { return JSON.parse(await fs.readFile(metadataPath(workspace), "utf8")) as SessionMetadata[]; }
    catch { return []; }
  }

  private async writeMetadata(workspace: WorkspaceInfo): Promise<void> {
    const records = await this.readMetadata(workspace);
    const merged = new Map(records.map((record) => [record.id, record]));
    for (const record of this.records.values()) {
      if (record.manager.getCwd() === workspace.path) merged.set(record.metadata.id, record.metadata);
    }
    await fs.mkdir(sessionRoot(workspace), { recursive: true });
    await fs.writeFile(metadataPath(workspace), JSON.stringify([...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt), null, 2), "utf8");
  }

  private async createRuntime(config: ModelConfig): Promise<{ runtime: ModelRuntime; model: Model<any>; providerId: string }> {
    const runtime = await ModelRuntime.create({ authPath: path.join(app.getPath("userData"), "pi-auth.json"), modelsPath: null, refreshOnCreate: false });
    const providerId = config.provider === "deepseek" ? "writing-agent-deepseek" : "writing-agent-custom";
    const builtin = config.provider === "deepseek" ? runtime.getModel("deepseek", config.model) : undefined;
    runtime.registerProvider(providerId, {
      name: config.provider === "deepseek" ? "DeepSeek" : "Custom OpenAI-compatible",
      baseUrl: config.baseUrl.replace(/\/$/, ""),
      api: "openai-completions",
      apiKey: config.apiKey,
      models: [{
        id: config.model,
        name: config.model,
        input: builtin?.input || ["text"],
        cost: builtin?.cost || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        reasoning: builtin?.reasoning || false,
        contextWindow: builtin?.contextWindow || 64000,
        maxTokens: builtin?.maxTokens || 8192,
        ...(builtin?.compat ? { compat: builtin.compat } : {}),
      }],
    });
    const model = runtime.getModel(providerId, config.model);
    if (!model) throw new Error("Could not initialize the configured model.");
    return { runtime, model, providerId };
  }

  private async makeTools(workspace: WorkspaceInfo, sessionId: string, emit: (event: AgentEvent) => void) {
    const searchTool = defineTool({
      name: "search_library",
      label: "Search library",
      description: "Search Markdown materials by a short keyword or phrase. Search results exclude drafts and published writing.",
      promptSnippet: "Search Markdown materials for useful source notes.",
      parameters: Type.Object({ query: Type.String({ minLength: 1, description: "A keyword or short phrase from the user's topic." }) }),
      execute: async (_id, { query }) => {
        const results = await searchLibrary(workspace, query);
        return { content: [{ type: "text" as const, text: results.length
          ? results.map((result) => `- ${result.title} (${result.path})\n  ${result.excerpt}`).join("\n")
          : "No matching material was found. Try a shorter or different keyword." }], details: {} };
      },
    });
    const readTool = defineTool({
      name: "read_material",
      label: "Read material",
      description: "Read a Markdown material file from the library. The path must come from search_library.",
      promptSnippet: "Read a selected source note in full.",
      parameters: Type.Object({ path: Type.String({ minLength: 1, description: "Library-relative Markdown path returned by search_library." }) }),
      execute: async (_id, { path: relativePath }) => {
        const file = (await listMarkdown(workspace)).find((item) => item.path === relativePath && item.collection === "library");
        if (!file) throw new Error("The requested file is not a library material.");
        return { content: [{ type: "text" as const, text: `Source: ${file.title}\nPath: ${file.path}\n\n${await readMarkdown(workspace, file.path)}` }], details: {} };
      },
    });
    const readDraftTool = defineTool({
      name: "read_open_draft",
      label: "Read open draft",
      description: "Read the draft currently attached to this writing session, if any.",
      promptSnippet: "Read the current draft before revising it.",
      parameters: Type.Object({}),
      execute: async () => {
        const relativePath = this.records.get(sessionId)?.metadata.draftPath;
        if (!relativePath) return { content: [{ type: "text" as const, text: "No draft is currently open." }], details: {} };
        const file = (await listMarkdown(workspace)).find((item) => item.path === relativePath && item.collection === "drafts");
        if (!file) return { content: [{ type: "text" as const, text: "The attached draft no longer exists." }], details: {} };
        return { content: [{ type: "text" as const, text: `Open draft: ${file.path}\n\n${await readMarkdown(workspace, file.path)}` }], details: {} };
      },
    });
    const writeTool = defineTool({
      name: "write_draft",
      label: "Write draft",
      description: "Create a new Markdown draft or replace the content of an existing draft. Existing paths must be inside library/drafts and come from the open draft context.",
      promptSnippet: "Create or update a Markdown draft in library/drafts.",
      parameters: Type.Object({
        title: Type.String({ minLength: 1, description: "Short draft title." }),
        content: Type.String({ minLength: 1, description: "Complete Markdown draft content." }),
        path: Type.Optional(Type.String({ description: "Optional library-relative path of the open draft." })),
      }),
      execute: async (_id, { title, content, path: relativePath }) => {
        let targetPath = relativePath;
        if (targetPath) {
          const existing = (await listMarkdown(workspace)).find((item) => item.path === targetPath && item.collection === "drafts");
          if (!existing) throw new Error("The requested file is not a draft.");
          await saveDraft(workspace, targetPath, content);
        } else {
          const created = await createDraft(workspace, title);
          targetPath = created.path;
          await saveDraft(workspace, created.path, content);
          await this.attachDraft(sessionId, created.path);
          emit({ type: "draft-created", path: created.path });
        }
        return { content: [{ type: "text" as const, text: `Draft saved: ${targetPath}\nTitle: ${markdownTitle(content)}\nKeep source links in the References section.` }], details: {} };
      },
    });
    return [searchTool, readTool, readDraftTool, writeTool];
  }

  private async createRecord(workspace: WorkspaceInfo, metadata: SessionMetadata, manager: SessionManager, emit: (event: AgentEvent) => void): Promise<SessionRecord> {
    const config = await getModelConfig();
    if (!config.apiKey) throw new Error("Add your API key in model settings before starting a writing session.");
    const { runtime, model } = await this.createRuntime(config);
    const tools = await this.makeTools(workspace, metadata.id, emit);
    const agentDir = path.join(app.getPath("userData"), "pi-agent");
    const resourceLoader = new DefaultResourceLoader({
      cwd: workspace.path,
      agentDir,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPrompt: buildWritingSystemPrompt(config),
      appendSystemPrompt: [],
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd: workspace.path,
      agentDir,
      modelRuntime: runtime,
      model,
      thinkingLevel: config.thinkingLevel,
      resourceLoader,
      sessionManager: manager,
      noTools: "builtin",
      tools: tools.map((tool) => tool.name),
      customTools: tools,
    });
    const record: SessionRecord = { manager, session, metadata, configSignature: modelSignature(config) };
    session.subscribe((event) => {
      const toolEvent = event as { type: string; toolCallId?: string; toolName?: string; isError?: boolean; result?: { content?: Array<{ type: string; text?: string }> } };
      if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
        emit({ type: "text", text: event.assistantMessageEvent.delta });
      }
      if (toolEvent.type === "tool_execution_start") emit({ type: "tool-start", toolName: toolEvent.toolName || "tool", toolCallId: toolEvent.toolCallId || randomUUID() });
      if (toolEvent.type === "tool_execution_end") emit({ type: "tool-end", toolName: toolEvent.toolName || "tool", toolCallId: toolEvent.toolCallId || randomUUID(), error: toolEvent.isError ? toolEvent.result?.content?.find((item) => item.type === "text")?.text : undefined });
      if (event.type === "message_end" && event.message.role === "assistant" && event.message.stopReason === "error") {
        emit({ type: "error", message: event.message.errorMessage || "The model request failed. Check your connection and model settings." });
      }
    });
    return record;
  }

  private async ensureRecord(id: string): Promise<SessionRecord> {
    const current = await this.getContext();
    const cached = this.records.get(id);
    if (cached && cached.manager.getCwd() === current.workspace.path) return cached;
    const metadata = (await this.readMetadata(current.workspace)).find((item) => item.id === id);
    if (!metadata) throw new Error("Writing session not found.");
    const sessionFile = SessionManager.findById(current.workspace.path, id, sessionRoot(current.workspace));
    const manager = sessionFile
      ? SessionManager.open(sessionFile, sessionRoot(current.workspace), current.workspace.path)
      : SessionManager.create(current.workspace.path, sessionRoot(current.workspace), { id });
    const record: SessionRecord = { manager, metadata };
    this.records.set(id, record);
    return record;
  }

  async createSession(): Promise<ChatSessionSummary> {
    const { workspace, emit } = await this.getContext();
    const id = randomUUID();
    const manager = SessionManager.create(workspace.path, sessionRoot(workspace), { id });
    const metadata: SessionMetadata = { id, title: "New session", updatedAt: Date.now() };
    this.records.set(metadata.id, { manager, metadata });
    await this.writeMetadata(workspace);
    return metadata;
  }

  async attachDraft(sessionId: string, filePath: string | null): Promise<void> {
    const record = await this.ensureRecord(sessionId);
    if (filePath) {
      const { workspace } = await this.getContext();
      const draft = (await listMarkdown(workspace)).find((file) => file.path === filePath && file.collection === "drafts");
      if (!draft) throw new Error("Only drafts can be attached to a writing session.");
      record.metadata.draftPath = draft.path;
    } else {
      delete record.metadata.draftPath;
    }
    const { workspace } = await this.getContext();
    await this.writeMetadata(workspace);
  }

  async setModel(model: string, sessionId: string | null): Promise<void> {
    if (this.running || this.starting) throw new Error("Wait for the current response to finish before changing models.");
    const config = await getModelConfig();
    const nextModel = model.trim();
    if (!nextModel) throw new Error("Model ID is required.");
    await saveModelConfig({ ...config, model: nextModel, apiKey: "" });
    if (!sessionId) return;
    const record = await this.ensureRecord(sessionId);
    if (record.session) await record.session.dispose();
    record.session = undefined;
  }

  async updateDraftReferences(oldPath: string, newPath: string | null): Promise<void> {
    const { workspace } = await this.getContext();
    for (const metadata of await this.readMetadata(workspace)) {
      if (metadata.draftPath !== oldPath) continue;
      await this.attachDraft(metadata.id, newPath);
    }
  }

  async listSessions(): Promise<ChatSessionSummary[]> {
    const { workspace } = await this.getContext();
    return (await this.readMetadata(workspace)).map((item) => ({ ...item, title: visibleUserText(item.title) })).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getMessages(sessionId: string): Promise<AgentMessage[]> {
    const record = await this.ensureRecord(sessionId);
    return record.manager.buildSessionContext().messages
      .filter((message) => message.role === "user" || message.role === "assistant")
      .map((message) => ({ role: message.role as AgentMessage["role"], text: message.role === "user" ? visibleUserText(message.content) : extractText(message.content) }))
      .filter((message) => Boolean(message.text));
  }

  async send(sessionId: string, text: string): Promise<void> {
    if (this.running || this.starting) throw new Error("A writing session is already running.");
    const { workspace, emit } = await this.getContext();
    this.starting = true;
    try {
      let record = await this.ensureRecord(sessionId);
      const config = await getModelConfig();
      if (record.session && record.configSignature !== modelSignature(config)) {
        record.session.dispose();
        record.session = undefined;
      }
      if (!record.session) {
        record = await this.createRecord(workspace, record.metadata, record.manager, emit);
        this.records.set(sessionId, record);
      }
      this.running = record.session!;
      record.session!.setThinkingLevel(config.thinkingLevel);
      await record.session!.prompt(text, { source: "interactive", expandPromptTemplates: false });
      record.metadata.updatedAt = Date.now();
      if (record.metadata.title === "New session" || record.metadata.title.includes("<writing-context>")) {
        const firstUser = record.manager.buildSessionContext().messages.find((message) => message.role === "user");
        record.metadata.title = firstUser ? visibleUserText(firstUser.content).slice(0, 42) : text.slice(0, 42);
      }
      await this.writeMetadata(workspace);
    } catch (error) {
      emit({ type: "error", message: error instanceof Error ? error.message : "The agent encountered an error." });
    } finally {
      this.running = null;
      this.starting = false;
      emit({ type: "done" });
    }
  }

  async stop(): Promise<void> { await this.running?.abort(); }

  async dispose(): Promise<void> {
    const sessions = [...this.records.values()].flatMap((record) => record.session ? [record.session] : []);
    await Promise.all(sessions.map((session) => session.dispose()));
    this.records.clear();
  }
}
