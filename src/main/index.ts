import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkspaceInfo } from "../shared/types";
import { createDraft, deleteMarkdown, getWorkspace, initializeWorkspace, listMarkdown, publishDraft, readMarkdown, renameMarkdown, saveDraft, searchMarkdown } from "./workspace";
import { fetchModelIds, getModelConfig, getModelSummary, saveModelConfig, setThinkingLevel, testModelConnection } from "./settings";
import { WritingAgent } from "./agent";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
let mainWindow: BrowserWindow | null = null;
let agent: WritingAgent;
let workspaceWatcher: ReturnType<typeof watch> | undefined;

function broadcastWorkspaceChange() {
  mainWindow?.webContents.send("workspace:changed");
}

function watchWorkspace(workspace: WorkspaceInfo | null) {
  workspaceWatcher?.close();
  workspaceWatcher = undefined;
  if (!workspace) return;
  try {
    workspaceWatcher = watch(workspace.libraryPath, { recursive: true }, broadcastWorkspaceChange);
    workspaceWatcher.on("error", () => { workspaceWatcher?.close(); workspaceWatcher = undefined; });
  } catch { /* The UI still refreshes after its own file operations. */ }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1060,
    minHeight: 700,
    backgroundColor: "#181818",
    title: "Writing Agent",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#181818", symbolColor: "#b6b6b6", height: 38 },
    webPreferences: {
      preload: path.join(currentDirectory, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url !== process.env.ELECTRON_RENDERER_URL) event.preventDefault();
  });
  if (process.env.ELECTRON_RENDERER_URL) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void mainWindow.loadFile(path.join(currentDirectory, "../renderer/index.html"));
  mainWindow.on("closed", () => { mainWindow = null; });
}

function registerIpc() {
  ipcMain.handle("workspace:get", () => getWorkspace());
  ipcMain.handle("workspace:choose", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { properties: ["openDirectory", "createDirectory"] });
    if (result.canceled || !result.filePaths[0]) return null;
    const workspace = await initializeWorkspace(result.filePaths[0]);
    watchWorkspace(workspace);
    return workspace;
  });
  ipcMain.handle("library:list", async () => {
    const workspace = await requireWorkspace();
    return listMarkdown(workspace);
  });
  ipcMain.handle("library:search", async (_event, query: string, collection: "library" | "drafts" | "published") => searchMarkdown(await requireWorkspace(), query, collection));
  ipcMain.handle("library:read", async (_event, filePath: string) => readMarkdown(await requireWorkspace(), filePath));
  ipcMain.handle("draft:create", async (_event, title: string) => createDraft(await requireWorkspace(), title));
  ipcMain.handle("draft:save", async (_event, filePath: string, content: string, expectedContent?: string) => saveDraft(await requireWorkspace(), filePath, content, expectedContent));
  ipcMain.handle("library:delete", async (_event, filePath: string) => {
    await deleteMarkdown(await requireWorkspace(), filePath);
    await agent.updateDraftReferences(filePath, null);
  });
  ipcMain.handle("library:rename", async (_event, filePath: string, name: string) => {
    const renamed = await renameMarkdown(await requireWorkspace(), filePath, name);
    if (renamed.collection === "drafts") await agent.updateDraftReferences(filePath, renamed.path);
    return renamed;
  });
  ipcMain.handle("draft:publish", async (_event, filePath: string) => {
    const published = await publishDraft(await requireWorkspace(), filePath);
    await agent.updateDraftReferences(filePath, null);
    return published;
  });
  ipcMain.handle("model:get", () => getModelConfig());
  ipcMain.handle("model:summary", () => getModelSummary());
  ipcMain.handle("model:save", (_event, config) => saveModelConfig(config));
  ipcMain.handle("model:set", (_event, model: string, sessionId: string | null) => agent.setModel(model, sessionId));
  ipcMain.handle("model:thinking", (_event, level) => setThinkingLevel(level));
  ipcMain.handle("model:test", () => testModelConnection());
  ipcMain.handle("model:list-remote", (_event, config) => fetchModelIds(config));
  ipcMain.handle("session:list", () => agent.listSessions());
  ipcMain.handle("session:create", () => agent.createSession());
  ipcMain.handle("session:attach-draft", (_event, sessionId: string, filePath: string | null) => agent.attachDraft(sessionId, filePath));
  ipcMain.handle("session:messages", (_event, sessionId: string) => agent.getMessages(sessionId));
  ipcMain.handle("agent:send", (_event, sessionId: string, text: string) => agent.send(sessionId, text));
  ipcMain.handle("agent:stop", () => agent.stop());
}

async function requireWorkspace(): Promise<WorkspaceInfo> {
  const workspace = await getWorkspace();
  if (!workspace) throw new Error("Choose a workspace first.");
  return workspace;
}

app.whenReady().then(async () => {
  app.setAppUserModelId("dev.writingagent.desktop");
  agent = new WritingAgent(async () => {
    const workspace = await requireWorkspace();
    return { workspace, emit: (event) => mainWindow?.webContents.send("agent:event", event) };
  });
  registerIpc();
  watchWorkspace(await getWorkspace());
  createWindow();
});

app.on("before-quit", () => { workspaceWatcher?.close(); void agent?.dispose(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
