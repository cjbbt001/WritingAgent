import type { LoadedPluginSummary } from "./plugin-types";

export type AppMode = "studio" | "writing" | "library";
export type AppLanguage = "en" | "zh";
export type AppTheme = "dark" | "light" | "system";
export type EditorWidth = "narrow" | "medium" | "wide";
export type DraftEditMode = "review" | "auto";
export type DraftStage = "idea" | "drafting" | "review" | "ready";
export type SnapshotReason = "manual" | "pre-ai" | "pre-restore" | "publish" | "autosave";
export type ExportTheme = "paper" | "charcoal" | "sage";
export type LibrarySort = "modified" | "title" | "words";

export interface DocumentMeta {
  stage?: DraftStage;
  tags?: string[];
  targetWords?: number;
  platform?: string;
  style?: string;
}

export interface WritingStyle {
  id: string;
  name: string;
  platform: string;
  rules: string;
  forbiddenWords?: string[];
  referencePaths: string[];
}

export interface DocumentSnapshotSummary {
  id: string;
  path: string;
  createdAt: number;
  reason: SnapshotReason;
  wordCount: number;
  contentHash: string;
  summary?: string;
}

export interface DocumentSnapshot extends DocumentSnapshotSummary {
  content: string;
}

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
  tags?: string[];
  stage?: DraftStage;
  targetWords?: number;
  platform?: string;
  style?: string;
  wordCount?: number;
  matchSnippet?: string;
  readOnly?: boolean;
  sourceLabel?: string;
}

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export const thinkingLevels: ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
export type ThinkingLevelMap = Partial<Record<ThinkingLevel, string | null>>;

export interface RemoteModel {
  id: string;
  thinkingLevelMap?: ThinkingLevelMap;
  manual?: boolean;
}

export interface ApiProfile {
  id: string;
  name: string;
  provider: "deepseek" | "custom";
  baseUrl: string;
  model: string;
  apiKey: string;
  hasApiKey: boolean;
  availableModels: string[];
  supportsReasoning?: boolean;
}

export interface ApiProfileSummary {
  id: string;
  name: string;
  provider: "deepseek" | "custom";
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  availableModels: string[];
  supportsReasoning?: boolean;
  modelCapabilities?: RemoteModel[];
  modelCatalog?: RemoteModel[];
}

export interface UiPreferences {
  language: AppLanguage;
  theme: AppTheme;
  editorFontSize: number;
  agentFontSize: number;
  draftEditMode: DraftEditMode;
  sessionTitleModel: { profileId: string; model: string } | null;
  editorLineHeight: number;
  editorWidth: EditorWidth;
  showWordCount: boolean;
  autoSaveMinutes: number;
  showThinking: boolean;
  customInstructions: string;
  styles?: WritingStyle[];
  activeStyleId?: string | null;
}

export interface AppSettings {
  activeProfileId: string;
  thinkingLevel: ThinkingLevel;
  profiles: ApiProfileSummary[];
  ui: UiPreferences;
}

export interface SaveProfileInput {
  id?: string;
  name: string;
  provider: "deepseek" | "custom";
  baseUrl: string;
  model: string;
  apiKey: string;
  availableModels?: string[];
  modelCapabilities?: RemoteModel[];
  modelCatalog?: RemoteModel[];
}

export interface ModelConfig {
  profileId?: string;
  profileName?: string;
  provider: "deepseek" | "custom";
  baseUrl: string;
  model: string;
  thinkingLevel: ThinkingLevel;
  apiKey: string;
  hasApiKey: boolean;
  availableModels?: string[];
  supportsReasoning?: boolean;
  thinkingLevelMap?: ThinkingLevelMap;
}

export interface ModelSummary {
  provider: ModelConfig["provider"];
  model: string;
  thinkingLevel: ThinkingLevel;
  thinkingLevels: ThinkingLevel[];
  availableModels?: string[];
  activeProfileId?: string;
  activeProfileName?: string;
  profiles?: ApiProfileSummary[];
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  draftPath?: string;
  updatedAt: number;
}

export interface DraftSelection { text: string; before: string; after: string }

export interface PendingDraftEdit {
  id: string;
  path: string;
  title: string;
  workspacePath: string;
  sessionId: string;
  originalContent: string;
  proposedContent: string;
  summary?: string;
  fullRewrite?: boolean;
  revision?: number;
  changes?: DraftChange[];
}

export interface DraftChange {
  from: number;
  to: number;
  text: string;
  originalText?: string;
  beforeContext?: string;
  afterContext?: string;
  stale?: boolean;
}

export interface DraftReviewResult {
  pending: PendingDraftEdit | null;
  saved?: { file: MarkdownFile; content: string };
}

export type AgentEvent = { workspacePath?: string; sessionId?: string } & (
  | { type: "response-start"; model: string; thinkingLevel: ThinkingLevel }
  | { type: "thinking"; text: string }
  | { type: "text"; text: string }
  | { type: "tool-start"; toolName: string; toolCallId: string }
  | { type: "tool-end"; toolName: string; toolCallId: string; error?: string }
  | { type: "draft-created"; path: string }
  | { type: "draft-updated"; path: string }
  | { type: "draft-edit-proposed"; edit: PendingDraftEdit; autoApply?: boolean }
  | { type: "session-titled"; workspacePath: string; sessionId: string; title: string }
  | { type: "error"; message: string }
  | { type: "done" });

export interface AgentMessage {
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  model?: string;
  thinkingLevel?: ThinkingLevel;
}

export interface StyleFeedbackInput {
  kind: "rejected" | "edited-after-accept";
  originalText?: string;
  aiText: string;
  userText?: string;
}

export interface DraftOneApi {
  getWorkspace(): Promise<WorkspaceInfo | null>;
  chooseWorkspace(): Promise<WorkspaceInfo | null>;
  chooseDirectory(): Promise<string | null>;
  listMarkdown(): Promise<MarkdownFile[]>;
  searchMarkdown(query: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile[]>;
  readMarkdown(path: string): Promise<string>;
  createDraft(title: string): Promise<MarkdownFile>;
  createMarkdown(title: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile>;
  quickCapture(text: string, tags?: string[]): Promise<MarkdownFile>;
  updateDocumentMeta(path: string, patch: Partial<DocumentMeta>): Promise<{ file: MarkdownFile; content: string }>;
  saveMarkdown(path: string, content: string, expectedContent?: string, reason?: SnapshotReason): Promise<MarkdownFile>;
  listSnapshots(path: string): Promise<DocumentSnapshotSummary[]>;
  readSnapshot(path: string, snapshotId: string): Promise<DocumentSnapshot>;
  restoreSnapshot(path: string, snapshotId: string, currentContent?: string): Promise<{ file: MarkdownFile; content: string }>;
  moveMarkdown(path: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile>;
  saveDraft(path: string, content: string, expectedContent?: string): Promise<void>;
  deleteMarkdown(path: string): Promise<void>;
  renameMarkdown(path: string, name: string): Promise<MarkdownFile>;
  publishDraft(path: string): Promise<MarkdownFile>;
  exportFile(defaultName: string, content: string, format: "md" | "html"): Promise<string | null>;
  readImage(documentPath: string, imagePath: string): Promise<string>;
  saveImage(dataBase64: string, mimeType: string, sourceRelativePath?: string): Promise<string>;
  getModelSummary(): Promise<ModelSummary>;
  getAppSettings(): Promise<AppSettings>;
  saveApiProfile(profile: SaveProfileInput): Promise<ApiProfileSummary>;
  deleteApiProfile(profileId: string): Promise<AppSettings>;
  setActiveProfile(profileId: string, model?: string, sessionId?: string | null): Promise<void>;
  saveUiPreferences(ui: Partial<UiPreferences>): Promise<UiPreferences>;
  testProfileConnection(input: Pick<SaveProfileInput, "id" | "baseUrl" | "model" | "apiKey">): Promise<string>;
  setModel(model: string, sessionId: string | null, profileId?: string): Promise<void>;
  setThinkingLevel(level: ThinkingLevel): Promise<void>;
  fetchModelIds(config: Pick<ModelConfig, "baseUrl" | "apiKey"> & { profileId?: string }): Promise<string[]>;
  fetchModelCatalog(config: Pick<ModelConfig, "baseUrl" | "apiKey"> & { profileId?: string }): Promise<RemoteModel[]>;
  getModelThinkingMaps(baseUrl: string, ids: string[]): Promise<RemoteModel[]>;
  setWindowTheme(resolvedTheme: "dark" | "light"): Promise<void>;
  listSessions(): Promise<ChatSessionSummary[]>;
  createSession(): Promise<ChatSessionSummary>;
  renameSession(sessionId: string, title: string): Promise<ChatSessionSummary>;
  deleteSession(sessionId: string): Promise<void>;
  attachDraft(sessionId: string, path: string | null): Promise<void>;
  listDraftEdits(): Promise<PendingDraftEdit[]>;
  reviewDraftEdit(sessionId: string, editId: string, revision: number, index: number | null, accept: boolean, workspacePath?: string): Promise<DraftReviewResult>;
  getMessages(sessionId: string): Promise<AgentMessage[]>;
  sendMessage(sessionId: string, text: string, selection?: DraftSelection, editMode?: DraftEditMode, draftPath?: string | null, workspacePath?: string, pinnedPaths?: string[]): Promise<void>;
  stopAgent(sessionId: string): Promise<void>;
  onAgentEvent(callback: (event: AgentEvent) => void): () => void;
  onWorkspaceChanged(callback: () => void): () => void;
  listPlugins(): Promise<LoadedPluginSummary[]>;
  setPluginEnabled(pluginId: string, enabled: boolean): Promise<LoadedPluginSummary[]>;
  savePluginConfig(pluginId: string, config: Record<string, unknown>): Promise<LoadedPluginSummary[]>;
  reloadPlugins(): Promise<LoadedPluginSummary[]>;
  openPluginsFolder(): Promise<string>;
  saveWorkspaceStyles(styles: WritingStyle[], activeStyleId: string | null): Promise<LoadedPluginSummary[]>;
  extractStyleFromSamples(samplePaths: string[], nameHint?: string): Promise<WritingStyle>;
  learnStyleFeedback(styleId: string, feedback: StyleFeedbackInput): Promise<{ rule: string; forbiddenWords: string[]; plugins: LoadedPluginSummary[] }>;
  generateTopicBrief(days?: number): Promise<TopicBriefCard[]>;
  createIdeaFromBrief(card: TopicBriefCard): Promise<{ file: MarkdownFile; pinnedPaths: string[] }>;
  deriveChannelContent(promptTemplate: string, draftMarkdown: string): Promise<string>;
  exportPngCards(defaultBaseName: string, dataUrls: string[]): Promise<string | null>;
  onPluginsChanged(callback: () => void): () => void;
}

export interface TopicBriefCard {
  title: string;
  angle: string;
  outline: string[];
  sourcePaths: string[];
}

declare global {
  interface Window {
    draftOne: DraftOneApi;
  }
}
