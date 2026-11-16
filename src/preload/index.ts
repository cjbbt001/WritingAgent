import { contextBridge, ipcRenderer } from "electron";
import type { AgentEvent, ChatSessionSummary, MarkdownFile, ModelConfig, ThinkingLevel, WritingAgentApi, WorkspaceInfo } from "../shared/types";

const api: WritingAgentApi = {
  getWorkspace: () => ipcRenderer.invoke("workspace:get") as Promise<WorkspaceInfo | null>,
  chooseWorkspace: () => ipcRenderer.invoke("workspace:choose") as Promise<WorkspaceInfo | null>,
  listMarkdown: () => ipcRenderer.invoke("library:list") as Promise<MarkdownFile[]>,
  searchMarkdown: (query, collection) => ipcRenderer.invoke("library:search", query, collection) as Promise<MarkdownFile[]>,
  readMarkdown: (filePath) => ipcRenderer.invoke("library:read", filePath) as Promise<string>,
  createDraft: (title) => ipcRenderer.invoke("draft:create", title) as Promise<MarkdownFile>,
  saveDraft: (filePath, content, expectedContent) => ipcRenderer.invoke("draft:save", filePath, content, expectedContent) as Promise<void>,
  deleteMarkdown: (filePath) => ipcRenderer.invoke("library:delete", filePath) as Promise<void>,
  renameMarkdown: (filePath, name) => ipcRenderer.invoke("library:rename", filePath, name) as Promise<MarkdownFile>,
  publishDraft: (filePath) => ipcRenderer.invoke("draft:publish", filePath) as Promise<MarkdownFile>,
  getModelConfig: () => ipcRenderer.invoke("model:get") as Promise<ModelConfig>,
  getModelSummary: () => ipcRenderer.invoke("model:summary"),
  saveModelConfig: (config) => ipcRenderer.invoke("model:save", config) as Promise<void>,
  setModel: (model, sessionId) => ipcRenderer.invoke("model:set", model, sessionId) as Promise<void>,
  setThinkingLevel: (level: ThinkingLevel) => ipcRenderer.invoke("model:thinking", level) as Promise<void>,
  testModelConnection: () => ipcRenderer.invoke("model:test") as Promise<string>,
  fetchModelIds: (config) => ipcRenderer.invoke("model:list-remote", config) as Promise<string[]>,
  listSessions: () => ipcRenderer.invoke("session:list") as Promise<ChatSessionSummary[]>,
  createSession: () => ipcRenderer.invoke("session:create") as Promise<ChatSessionSummary>,
  attachDraft: (sessionId, filePath) => ipcRenderer.invoke("session:attach-draft", sessionId, filePath) as Promise<void>,
  getMessages: (sessionId) => ipcRenderer.invoke("session:messages", sessionId),
  sendMessage: (sessionId, text) => ipcRenderer.invoke("agent:send", sessionId, text) as Promise<void>,
  stopAgent: () => ipcRenderer.invoke("agent:stop") as Promise<void>,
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
};

contextBridge.exposeInMainWorld("writingAgent", api);
