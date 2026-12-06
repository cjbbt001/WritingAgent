import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from "electron";
import { promises as fs, watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DocumentMeta, DraftEditMode, DraftSelection, SnapshotReason, StyleFeedbackInput, TopicBriefCard, WorkspaceInfo, WritingStyle } from "../shared/types";
import { createDraft, createMarkdown, saveMarkdown, moveMarkdown, deleteMarkdown, getWorkspace, initializeWorkspace, invalidateWorkspaceIndex, isExternalDocumentPath, listMarkdown, publishDraft, quickCapture, readImageAsset, readMarkdown, renameMarkdown, saveDraft, saveImageAsset, searchMarkdown, updateDocumentMeta } from "./workspace";
import { listSnapshots, readSnapshot, restoreSnapshot } from "./history";
import { deleteApiProfile, fetchModelCatalog, fetchModelIds, getAppSettings, getModelSummary, getModelThinkingMaps, getUiPreferences, saveApiProfile, saveUiPreferences, setThinkingLevel, testProfileConnection } from "./settings";
import { DraftOneAgent } from "./agent";
import { PluginHost } from "./plugin-host";
import { extractStyleFromSamples, learnStyleRuleFromFeedback } from "./style-learning";
import { createIdeaDraftFromTopic, deriveChannelContent, generateTopicBrief } from "./workflow-automation";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
app.setName("Draft One");
// Keep the existing workspace, sessions, and encrypted settings in packaged builds.
app.setPath("userData", app.commandLine.getSwitchValue("user-data-dir") || path.join(app.getPath("appData"), "writing-agent-desktop"));
let mainWindow: BrowserWindow | null = null;
let agent: DraftOneAgent;
let pluginHost: PluginHost;
let workspaceWatcher: ReturnType<typeof watch> | undefined;
let markdownWrites: Promise<unknown> = Promise.resolve();

function writeMarkdownInOrder<T>(write: () => Promise<T>): Promise<T> {
  const result = markdownWrites.catch(() => {}).then(write);
  markdownWrites = result;
  return result;
}

function broadcastWorkspaceChange() {
  mainWindow?.webContents.send("workspace:changed");
}

function watchWorkspace(workspace: WorkspaceInfo | null) {
  workspaceWatcher?.close();
  workspaceWatcher = undefined;
  if (!workspace) return;
  try {
    workspaceWatcher = watch(workspace.libraryPath, { recursive: true }, (_eventType, filename) => {
      void invalidateWorkspaceIndex(workspace, typeof filename === "string" ? filename : undefined);
      broadcastWorkspaceChange();
    });
    workspaceWatcher.on("error", () => { workspaceWatcher?.close(); workspaceWatcher = undefined; });
  } catch { /* The UI still refreshes after its own file operations. */ }
}

function applyWindowTheme(resolvedTheme: "dark" | "light") {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const isLight = resolvedTheme === "light";
  mainWindow.setBackgroundColor(isLight ? "#f2f2f4" : "#141416");
  try {
    mainWindow.setTitleBarOverlay({
      color: isLight ? "#f2f2f4" : "#141416",
      symbolColor: isLight ? "#6e6e73" : "#8e8e93",
      height: 38,
    });
  } catch { /* Unsupported on some platforms. */ }
}

function createWindow(initialTheme: "dark" | "light" = "dark") {
  const headless = app.commandLine.hasSwitch("headless");
  const isLight = initialTheme === "light";
  mainWindow = new BrowserWindow({
    show: !headless,
    width: 1440,
    height: 940,
    minWidth: 1060,
    minHeight: 700,
    backgroundColor: isLight ? "#f2f2f4" : "#141416",
    title: "Draft One",
    icon: app.isPackaged
      ? path.join(process.resourcesPath, "icon.png")
      : path.join(app.getAppPath(), "resources/icon.png"),
    titleBarStyle: "hidden",
    titleBarOverlay: { color: isLight ? "#f2f2f4" : "#141416", symbolColor: isLight ? "#6e6e73" : "#8e8e93", height: 38 },
    webPreferences: {
      preload: path.join(currentDirectory, "../preload/index.cjs"),
      contextIsolation: true,
      backgroundThrottling: !headless,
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

async function createConfiguredWindow() {
  const { theme } = await getUiPreferences();
  createWindow(theme === "system" ? (nativeTheme.shouldUseDarkColors ? "dark" : "light") : theme);
}

function registerIpc() {
  ipcMain.handle("workspace:get", () => getWorkspace());
  ipcMain.handle("workspace:choose", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { properties: ["openDirectory", "createDirectory"] });
    if (result.canceled || !result.filePaths[0]) return null;
    const workspace = await initializeWorkspace(result.filePaths[0]);
    watchWorkspace(workspace);
    await pluginHost.loadPlugins(workspace);
    mainWindow?.webContents.send("plugins:changed");
    return workspace;
  });
  ipcMain.handle("dialog:choose-directory", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { properties: ["openDirectory"] });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });
  ipcMain.handle("library:list", async () => {
    const workspace = await requireWorkspace();
    const [localFiles, externalFiles] = await Promise.all([
      listMarkdown(workspace),
      pluginHost.listExternalDocuments(workspace),
    ]);
    return [...localFiles, ...externalFiles].sort((a, b) => b.modifiedAt - a.modifiedAt);
  });
  ipcMain.handle("library:search", async (_event, query: string, collection: "library" | "drafts" | "published") => {
    const workspace = await requireWorkspace();
    const local = await searchMarkdown(workspace, query, collection);
    if (collection !== "library") return local;
    const external = await pluginHost.searchExternalDocuments(workspace, query);
    const merged = [...local, ...external];
    return query.trim() ? merged : merged.sort((a, b) => b.modifiedAt - a.modifiedAt);
  });
  ipcMain.handle("library:read", async (_event, filePath: string) => {
    const workspace = await requireWorkspace();
    return isExternalDocumentPath(filePath)
      ? pluginHost.readExternalDocument(workspace, filePath)
      : readMarkdown(workspace, filePath);
  });
  ipcMain.handle("library:create", async (_event, title: string, collection) => createMarkdown(await requireWorkspace(), title, collection));
  ipcMain.handle("library:quick-capture", async (_event, text: string, tags?: string[]) => quickCapture(await requireWorkspace(), text, tags));
  ipcMain.handle("library:update-meta", async (_event, filePath: string, patch: Partial<DocumentMeta>) => {
    const workspace = await requireWorkspace();
    return writeMarkdownInOrder(() => updateDocumentMeta(workspace, filePath, patch));
  });
  ipcMain.handle("export:save-file", async (_event, defaultName: string, content: string, format: "md" | "html") => {
    const ext = format === "html" ? "html" : "md";
    const safeName = (defaultName || "draft").replace(/[\\/:*?"<>|]/g, " ").trim() || "draft";
    const result = await dialog.showSaveDialog(mainWindow!, {
      defaultPath: `${safeName}.${ext}`,
      filters: format === "html"
        ? [{ name: "HTML", extensions: ["html"] }]
        : [{ name: "Markdown", extensions: ["md"] }],
    });
    if (result.canceled || !result.filePath) return null;
    await fs.writeFile(result.filePath, content, "utf8");
    return result.filePath;
  });
  ipcMain.handle("library:save", async (_event, filePath: string, content: string, expectedContent?: string, reason?: SnapshotReason) => {
    const workspace = await requireWorkspace();
    return writeMarkdownInOrder(async () => {
      const saved = await saveMarkdown(workspace, filePath, content, expectedContent, undefined, reason);
      if (saved.path !== filePath) await agent.updateDraftReferences(filePath, saved.collection === "drafts" ? saved.path : null, workspace);
      return saved;
    });
  });
  ipcMain.handle("history:list", async (_event, filePath: string) => listSnapshots(await requireWorkspace(), filePath));
  ipcMain.handle("history:read", async (_event, filePath: string, snapshotId: string) => readSnapshot(await requireWorkspace(), filePath, snapshotId));
  ipcMain.handle("history:restore", async (_event, filePath: string, snapshotId: string, currentContent?: string) => {
    const workspace = await requireWorkspace();
    return writeMarkdownInOrder(async () => {
      const restored = await restoreSnapshot(workspace, filePath, snapshotId, currentContent);
      if (restored.file.path !== filePath) {
        await agent.updateDraftReferences(filePath, restored.file.collection === "drafts" ? restored.file.path : null, workspace);
      }
      return restored;
    });
  });
  ipcMain.handle("library:move", async (_event, filePath: string, collection) => {
    const workspace = await requireWorkspace();
    return writeMarkdownInOrder(async () => {
      const moved = await moveMarkdown(workspace, filePath, collection);
      await agent.updateDraftReferences(filePath, moved.collection === "drafts" ? moved.path : null, workspace);
      return moved;
    });
  });
  ipcMain.handle("draft:create", async (_event, title: string) => createDraft(await requireWorkspace(), title));
  ipcMain.handle("draft:save", async (_event, filePath: string, content: string, expectedContent?: string) => saveDraft(await requireWorkspace(), filePath, content, expectedContent));
  ipcMain.handle("library:delete", async (_event, filePath: string) => {
    const workspace = await requireWorkspace();
    return writeMarkdownInOrder(async () => {
      await deleteMarkdown(workspace, filePath);
      await agent.updateDraftReferences(filePath, null, workspace);
    });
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
  ipcMain.handle("library:read-image", async (_event, documentPath: string, imagePath: string) => readImageAsset(await requireWorkspace(), documentPath, imagePath));
  ipcMain.handle("library:save-image", async (_event, dataBase64: string, mimeType: string, sourceRelativePath?: string) => {
    return saveImageAsset(await requireWorkspace(), dataBase64, mimeType, sourceRelativePath);
  });
  ipcMain.handle("model:summary", () => getModelSummary());
  ipcMain.handle("settings:get", () => getAppSettings());
  ipcMain.handle("settings:save-profile", (_event, profile) => saveApiProfile(profile));
  ipcMain.handle("settings:delete-profile", (_event, profileId: string) => deleteApiProfile(profileId));
  ipcMain.handle("settings:set-active-profile", (_event, profileId: string, model?: string) =>
    agent.setActiveProfile(profileId, model),
  );
  ipcMain.handle("settings:save-ui", (_event, ui) => saveUiPreferences(ui));
  ipcMain.handle("settings:test-profile", (_event, input) => testProfileConnection(input));
  ipcMain.handle("model:set", (_event, model: string, sessionId: string | null, profileId?: string) => agent.setModel(model, sessionId, profileId));
  ipcMain.handle("model:thinking", (_event, level) => setThinkingLevel(level));
  ipcMain.handle("model:list-remote", (_event, config) => fetchModelIds(config));
  ipcMain.handle("model:catalog", (_event, config) => fetchModelCatalog(config));
  ipcMain.handle("model:thinking-maps", (_event, baseUrl: string, ids: string[]) => getModelThinkingMaps(baseUrl, ids));
  ipcMain.handle("window:set-theme", (_event, resolvedTheme: "dark" | "light") => { applyWindowTheme(resolvedTheme); });
  ipcMain.handle("session:list", () => agent.listSessions());
  ipcMain.handle("session:create", () => agent.createSession());
  ipcMain.handle("session:rename", (_event, sessionId: string, title: string) => agent.renameSession(sessionId, title));
  ipcMain.handle("session:delete", (_event, sessionId: string) => agent.deleteSession(sessionId));
  ipcMain.handle("session:attach-draft", (_event, sessionId: string, filePath: string | null) => agent.attachDraft(sessionId, filePath));
  ipcMain.handle("session:list-draft-edits", () => agent.listDraftEdits());
  ipcMain.handle("session:review-draft-edit", (_event, sessionId: string, editId: string, revision: number, index: number | null, accept: boolean, workspacePath?: string) =>
    writeMarkdownInOrder(() => agent.reviewDraftEdit(sessionId, editId, revision, index, accept, workspacePath)));
  ipcMain.handle("session:messages", (_event, sessionId: string) => agent.getMessages(sessionId));
  ipcMain.handle("agent:send", (_event, sessionId: string, text: string, selection?: DraftSelection, editMode?: DraftEditMode, draftPath?: string | null, workspacePath?: string, pinnedPaths?: string[]) =>
    agent.send(sessionId, text, selection, editMode, draftPath, workspacePath, pinnedPaths));
  ipcMain.handle("agent:stop", (_event, sessionId: string) => agent.stop(sessionId));
  ipcMain.handle("plugins:list", async () => pluginHost.ensureLoaded(await getWorkspace()));
  ipcMain.handle("plugins:set-enabled", async (_event, pluginId: string, enabled: boolean) =>
    pluginHost.setPluginEnabled(await getWorkspace(), pluginId, enabled),
  );
  ipcMain.handle("plugins:save-config", async (_event, pluginId: string, config: Record<string, unknown>) =>
    pluginHost.savePluginConfig(await getWorkspace(), pluginId, config),
  );
  ipcMain.handle("plugins:reload", async () => {
    const loaded = await pluginHost.loadPlugins(await getWorkspace());
    mainWindow?.webContents.send("plugins:changed");
    return loaded;
  });
  ipcMain.handle("plugins:open-folder", async () => pluginHost.openPluginsFolder(await requireWorkspace()));
  ipcMain.handle("plugins:save-styles", async (_event, styles: WritingStyle[], activeStyleId: string | null) =>
    pluginHost.saveWorkspaceStyles(await requireWorkspace(), styles, activeStyleId),
  );
  ipcMain.handle("styles:extract", async (_event, samplePaths: string[], nameHint?: string) =>
    extractStyleFromSamples(await requireWorkspace(), pluginHost, samplePaths, nameHint),
  );
  ipcMain.handle("styles:learn-feedback", async (_event, styleId: string, feedback: StyleFeedbackInput) =>
    learnStyleRuleFromFeedback(await requireWorkspace(), pluginHost, styleId, feedback),
  );
  ipcMain.handle("workflow:generate-brief", async (_event, days?: number) =>
    generateTopicBrief(await requireWorkspace(), pluginHost, days),
  );
  ipcMain.handle("workflow:create-idea", async (_event, card: TopicBriefCard) => {
    const workspace = await requireWorkspace();
    return writeMarkdownInOrder(() => createIdeaDraftFromTopic(workspace, card));
  });
  ipcMain.handle("export:derive-channel", async (_event, promptTemplate: string, draftMarkdown: string) =>
    deriveChannelContent(promptTemplate, draftMarkdown),
  );
  ipcMain.handle("export:save-png-cards", async (_event, defaultBaseName: string, dataUrls: string[]) => {
    if (!Array.isArray(dataUrls) || dataUrls.length === 0) return null;
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const targetDir = result.filePaths[0];
    const safeBase = (defaultBaseName || "cards").replace(/[\\/:*?"<>|]/g, " ").trim() || "cards";
    for (let index = 0; index < dataUrls.length; index += 1) {
      const base64 = dataUrls[index].replace(/^data:image\/png;base64,/i, "");
      const fileName = `${safeBase}-${String(index + 1).padStart(2, "0")}.png`;
      await fs.writeFile(path.join(targetDir, fileName), Buffer.from(base64, "base64"));
    }
    return targetDir;
  });
}

async function requireWorkspace(): Promise<WorkspaceInfo> {
  const workspace = await getWorkspace();
  if (!workspace) throw new Error("Choose a workspace first.");
  return workspace;
}

app.whenReady().then(async () => {
  app.setAppUserModelId("dev.writingagent.desktop");
  pluginHost = new PluginHost({
    onChanged: () => {
      mainWindow?.webContents.send("plugins:changed");
    },
  });
  agent = new DraftOneAgent(async () => {
    const workspace = await requireWorkspace();
    return { workspace, emit: (event) => mainWindow?.webContents.send("agent:event", event) };
  }, pluginHost);
  registerIpc();
  const initialWorkspace = await getWorkspace();
  watchWorkspace(initialWorkspace);
  await pluginHost.loadPlugins(initialWorkspace);
  await createConfiguredWindow();
});

app.on("before-quit", () => { workspaceWatcher?.close(); void pluginHost?.dispose(); void agent?.dispose(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) void createConfiguredWindow(); });
