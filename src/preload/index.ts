import { contextBridge, ipcRenderer } from "electron";
import type { AgentEvent, AppSettings, ChatSessionSummary, MarkdownFile, SaveProfileInput, ThinkingLevel, DraftOneApi, UiPreferences, WorkspaceInfo } from "../shared/types";

const api: DraftOneApi = {
  getWorkspace: () => ipcRenderer.invoke("workspace:get") as Promise<WorkspaceInfo | null>,
  chooseWorkspace: () => ipcRenderer.invoke("workspace:choose") as Promise<WorkspaceInfo | null>,
  chooseDirectory: () => ipcRenderer.invoke("dialog:choose-directory") as Promise<string | null>,
  listMarkdown: () => ipcRenderer.invoke("library:list") as Promise<MarkdownFile[]>,
  searchMarkdown: (query, collection) => ipcRenderer.invoke("library:search", query, collection) as Promise<MarkdownFile[]>,
  readMarkdown: (filePath) => ipcRenderer.invoke("library:read", filePath) as Promise<string>,
  createDraft: (title) => ipcRenderer.invoke("draft:create", title) as Promise<MarkdownFile>,
  createMarkdown: (title, collection) => ipcRenderer.invoke("library:create", title, collection),
  quickCapture: (text, tags) => ipcRenderer.invoke("library:quick-capture", text, tags) as Promise<MarkdownFile>,
  updateDocumentMeta: (filePath, patch) => ipcRenderer.invoke("library:update-meta", filePath, patch),
  saveMarkdown: (filePath, content, expectedContent, reason) => ipcRenderer.invoke("library:save", filePath, content, expectedContent, reason),
  listSnapshots: (filePath) => ipcRenderer.invoke("history:list", filePath),
  readSnapshot: (filePath, snapshotId) => ipcRenderer.invoke("history:read", filePath, snapshotId),
  restoreSnapshot: (filePath, snapshotId, currentContent) => ipcRenderer.invoke("history:restore", filePath, snapshotId, currentContent),
  moveMarkdown: (filePath, collection) => ipcRenderer.invoke("library:move", filePath, collection),
  saveDraft: (filePath, content, expectedContent) => ipcRenderer.invoke("draft:save", filePath, content, expectedContent) as Promise<void>,
  deleteMarkdown: (filePath) => ipcRenderer.invoke("library:delete", filePath) as Promise<void>,
  renameMarkdown: (filePath, name) => ipcRenderer.invoke("library:rename", filePath, name) as Promise<MarkdownFile>,
  publishDraft: (filePath) => ipcRenderer.invoke("draft:publish", filePath) as Promise<MarkdownFile>,
  exportFile: (defaultName, content, format) => ipcRenderer.invoke("export:save-file", defaultName, content, format) as Promise<string | null>,
  readImage: (documentPath, imagePath) => ipcRenderer.invoke("library:read-image", documentPath, imagePath),
  saveImage: (dataBase64, mimeType, sourceRelativePath) => ipcRenderer.invoke("library:save-image", dataBase64, mimeType, sourceRelativePath) as Promise<string>,
  getModelSummary: () => ipcRenderer.invoke("model:summary"),
  getAppSettings: () => ipcRenderer.invoke("settings:get") as Promise<AppSettings>,
  saveApiProfile: (profile: SaveProfileInput) => ipcRenderer.invoke("settings:save-profile", profile),
  deleteApiProfile: (profileId: string) => ipcRenderer.invoke("settings:delete-profile", profileId) as Promise<AppSettings>,
  setActiveProfile: (profileId: string, model?: string, sessionId?: string | null) => ipcRenderer.invoke("settings:set-active-profile", profileId, model, sessionId) as Promise<void>,
  saveUiPreferences: (ui: Partial<UiPreferences>) => ipcRenderer.invoke("settings:save-ui", ui) as Promise<UiPreferences>,
  testProfileConnection: (input) => ipcRenderer.invoke("settings:test-profile", input) as Promise<string>,
  setModel: (model, sessionId, profileId) => ipcRenderer.invoke("model:set", model, sessionId, profileId) as Promise<void>,
  setThinkingLevel: (level: ThinkingLevel) => ipcRenderer.invoke("model:thinking", level) as Promise<void>,
  fetchModelIds: (config) => ipcRenderer.invoke("model:list-remote", config) as Promise<string[]>,
  fetchModelCatalog: (config) => ipcRenderer.invoke("model:catalog", config),
  getModelThinkingMaps: (baseUrl, ids) => ipcRenderer.invoke("model:thinking-maps", baseUrl, ids),
  setWindowTheme: (resolvedTheme) => ipcRenderer.invoke("window:set-theme", resolvedTheme) as Promise<void>,
  listSessions: () => ipcRenderer.invoke("session:list") as Promise<ChatSessionSummary[]>,
  createSession: () => ipcRenderer.invoke("session:create") as Promise<ChatSessionSummary>,
  renameSession: (sessionId, title) => ipcRenderer.invoke("session:rename", sessionId, title) as Promise<ChatSessionSummary>,
  deleteSession: (sessionId) => ipcRenderer.invoke("session:delete", sessionId) as Promise<void>,
  attachDraft: (sessionId, filePath) => ipcRenderer.invoke("session:attach-draft", sessionId, filePath) as Promise<void>,
  listDraftEdits: () => ipcRenderer.invoke("session:list-draft-edits"),
  reviewDraftEdit: (sessionId, editId, revision, index, accept, workspacePath) => ipcRenderer.invoke("session:review-draft-edit", sessionId, editId, revision, index, accept, workspacePath),
  getMessages: (sessionId) => ipcRenderer.invoke("session:messages", sessionId),
  sendMessage: (sessionId, text, selection, editMode, draftPath, workspacePath, pinnedPaths) => ipcRenderer.invoke("agent:send", sessionId, text, selection, editMode, draftPath, workspacePath, pinnedPaths) as Promise<void>,
  stopAgent: (sessionId) => ipcRenderer.invoke("agent:stop", sessionId) as Promise<void>,
  onAgentEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AgentEvent) => callback(payload);
    ipcRenderer.on("agent:event", listener);
    return () => ipcRenderer.removeListener("agent:event", listener);
  },
  onWorkspaceChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("workspace:changed", listener);
    return () => ipcRenderer.removeListener("workspace:changed", listener);
  },
  listPlugins: () => ipcRenderer.invoke("plugins:list"),
  setPluginEnabled: (pluginId, enabled) => ipcRenderer.invoke("plugins:set-enabled", pluginId, enabled),
  savePluginConfig: (pluginId, config) => ipcRenderer.invoke("plugins:save-config", pluginId, config),
  reloadPlugins: () => ipcRenderer.invoke("plugins:reload"),
  openPluginsFolder: () => ipcRenderer.invoke("plugins:open-folder"),
  saveWorkspaceStyles: (styles, activeStyleId) => ipcRenderer.invoke("plugins:save-styles", styles, activeStyleId),
  extractStyleFromSamples: (samplePaths, nameHint) => ipcRenderer.invoke("styles:extract", samplePaths, nameHint),
  learnStyleFeedback: (styleId, feedback) => ipcRenderer.invoke("styles:learn-feedback", styleId, feedback),
  generateTopicBrief: (days) => ipcRenderer.invoke("workflow:generate-brief", days),
  createIdeaFromBrief: (card) => ipcRenderer.invoke("workflow:create-idea", card),
  deriveChannelContent: (promptTemplate, draftMarkdown) => ipcRenderer.invoke("export:derive-channel", promptTemplate, draftMarkdown),
  exportPngCards: (defaultBaseName, dataUrls) => ipcRenderer.invoke("export:save-png-cards", defaultBaseName, dataUrls),
  onPluginsChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("plugins:changed", listener);
    return () => ipcRenderer.removeListener("plugins:changed", listener);
  },
};

contextBridge.exposeInMainWorld("draftOne", api);
