export type AppMode = "writing" | "library";

export interface WorkspaceInfo {
  path: string;
  libraryPath: string;
  draftsPath: string;
  publishedPath: string;
}

export interface MarkdownFile {
  path: string;
  name: string;
  title: string;
  excerpt: string;
  modifiedAt: number;
  collection: "library" | "drafts" | "published";
}

export interface ModelConfig {
  provider: "deepseek" | "custom";
  baseUrl: string;
  model: string;
  thinkingLevel: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  apiKey: string;
  hasApiKey: boolean;
  availableModels?: string[];
}

export type ThinkingLevel = ModelConfig["thinkingLevel"];

export interface ModelSummary {
  provider: ModelConfig["provider"];
  model: string;
  thinkingLevel: ThinkingLevel;
  availableModels?: string[];
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  draftPath?: string;
  updatedAt: number;
}

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool-start"; toolName: string; toolCallId: string }
  | { type: "tool-end"; toolName: string; toolCallId: string; error?: string }
  | { type: "draft-created"; path: string }
  | { type: "error"; message: string }
  | { type: "done" };

export interface AgentMessage {
  role: "user" | "assistant";
  text: string;
}

export interface WritingAgentApi {
  getWorkspace(): Promise<WorkspaceInfo | null>;
  chooseWorkspace(): Promise<WorkspaceInfo | null>;
  listMarkdown(): Promise<MarkdownFile[]>;
  searchMarkdown(query: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile[]>;
  readMarkdown(path: string): Promise<string>;
  createDraft(title: string): Promise<MarkdownFile>;
  saveDraft(path: string, content: string, expectedContent?: string): Promise<void>;
  deleteMarkdown(path: string): Promise<void>;
  renameMarkdown(path: string, name: string): Promise<MarkdownFile>;
  publishDraft(path: string): Promise<MarkdownFile>;
  getModelConfig(): Promise<ModelConfig>;
  getModelSummary(): Promise<ModelSummary>;
  saveModelConfig(config: ModelConfig): Promise<void>;
  setModel(model: string, sessionId: string | null): Promise<void>;
  setThinkingLevel(level: ThinkingLevel): Promise<void>;
  testModelConnection(): Promise<string>;
  fetchModelIds(config: Pick<ModelConfig, "baseUrl" | "apiKey">): Promise<string[]>;
  listSessions(): Promise<ChatSessionSummary[]>;
  createSession(): Promise<ChatSessionSummary>;
  attachDraft(sessionId: string, path: string | null): Promise<void>;
  getMessages(sessionId: string): Promise<AgentMessage[]>;
  sendMessage(sessionId: string, text: string): Promise<void>;
  stopAgent(): Promise<void>;
  onAgentEvent(callback: (event: AgentEvent) => void): () => void;
  onWorkspaceChanged(callback: () => void): () => void;
}

declare global {
  interface Window {
    writingAgent: WritingAgentApi;
  }
}
