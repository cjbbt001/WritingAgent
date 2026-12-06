import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  FilePlus2,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Settings,
  Trash2,
} from "lucide-react";
import type {
  AgentEvent,
  AgentMessage,
  AppMode,
  ChatSessionSummary,
  DocumentMeta,
  DraftStage,
  LibrarySort,
  MarkdownFile,
  ModelSummary,
  PendingDraftEdit,
  DraftSelection,
  StyleFeedbackInput,
  ThinkingLevel,
  TopicBriefCard,
  UiPreferences,
  WorkspaceInfo,
  WritingStyle,
} from "../shared/types";
import { relocateDraftChanges } from "../shared/draft-changes";
import { parseFrontmatter } from "../shared/frontmatter";
import { LanguageContext, translate } from "./i18n";
import { SettingsDialog, type SettingsPage } from "./SettingsDialog";
import { documentBody, documentTitle, sameDocument, withTitle, type SaveState } from "./document";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { DraftPane } from "./DraftPane";
import { ChatPane } from "./ChatPane";
import { LibraryView } from "./LibraryView";
import { StudioView, type StudioFilter } from "./plugins/studio-kanban/StudioView";
import { ExportDialog } from "./plugins/channel-distributors/ExportDialog";
import { StylePresetsDialog } from "./plugins/style-engine/StylePresetsDialog";
import { usePlugins } from "./plugin-registry";

interface ChatTurn extends AgentMessage {
  id: string;
}

function asTurns(messages: AgentMessage[]): ChatTurn[] {
  return messages.map((message, index) => ({
    ...message,
    text: message.role === "user" ? message.text.split("\n\n<writing-context>")[0].trim() : message.text,
    id: `${index}-${message.role}`,
  }));
}

type LiveResponse = Pick<AgentMessage, "model" | "thinkingLevel"> & {
  text: string;
  thinking: string;
  tool: string;
  draftPath: string | null;
};

function App() {
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [mode, setMode] = useState<AppMode>("writing");
  const [files, setFiles] = useState<MarkdownFile[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [session, setSession] = useState<ChatSessionSummary | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const streams = useRef(new Map<string, LiveResponse>());
  const loadingHistory = useRef<string | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [responses, setResponses] = useState<Record<string, LiveResponse>>({});
  const displayed = session ? responses[session.id] : undefined;
  const running = Boolean(displayed);
  const currentView = useRef({ workspace, session });
  currentView.current = { workspace, session };
  const [reviewing, setReviewing] = useState<string | null>(null);
  const reviewInFlight = useRef(false);
  const [pendingEdits, setPendingEdits] = useState<PendingDraftEdit[]>([]);
  const [styleFeedbackCandidate, setStyleFeedbackCandidate] = useState<{ path: string; payload: StyleFeedbackInput } | null>(null);
  const [lastAcceptedHunk, setLastAcceptedHunk] = useState<{ path: string; aiText: string } | null>(null);
  const [selectionReference, setSelectionReference] = useState<{
    path: string;
    text: string;
    before: string;
    after: string;
    document: string;
  } | null>(null);
  const [quickSearch, setQuickSearch] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickIndex, setQuickIndex] = useState(0);
  const [uiPreferences, setUiPreferences] = useState<UiPreferences | null>(null);
  const t = (label: string) => translate(uiPreferences?.language || "en", label);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const [input, setInput] = useState("");
  const [activeDraft, setActiveDraft] = useState<MarkdownFile | null>(null);
  const [draftText, setDraftText] = useState("");
  const [selectedCollection, setSelectedCollection] = useState<MarkdownFile["collection"]>("library");
  const [selectedArticle, setSelectedArticle] = useState<MarkdownFile | null>(null);
  const [articleText, setArticleText] = useState("");
  const [search, setSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [librarySort, setLibrarySort] = useState<LibrarySort>("modified");
  const [studioFilter, setStudioFilter] = useState<StudioFilter>("all");
  const [pinnedPaths, setPinnedPaths] = useState<string[]>([]);
  const [showExport, setShowExport] = useState(false);
  const [showStyles, setShowStyles] = useState(false);
  const [showAgent, setShowAgent] = useState(true);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState("");
  const endOfChat = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const startingSession = useRef(false);
  const savedDraftText = useRef("");
  const [draftComposing, setDraftComposing] = useState(false);
  const [articleComposing, setArticleComposing] = useState(false);
  const composition = useRef({ draft: false, article: false });
  composition.current = { draft: draftComposing, article: articleComposing };
  const [articleRevision, setArticleRevision] = useState(0);
  const [draftRevision, setDraftRevision] = useState(0);
  const draftOpenRequest = useRef(0);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [modelSummary, setModelSummary] = useState<ModelSummary | null>(null);
  const pluginSlots = usePlugins(workspace?.path);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; file?: MarkdownFile } | null>(null);
  const [sessionAction, setSessionAction] = useState<{ target: ChatSessionSummary; kind: "rename" | "delete" } | null>(
    null,
  );
  const [sessionTitle, setSessionTitle] = useState("");
  const [sessionActionBusy, setSessionActionBusy] = useState(false);
  const [sessionMenu, setSessionMenu] = useState<{ x: number; y: number; session: ChatSessionSummary } | null>(null);
  const [articleDirty, setArticleDirty] = useState(false);
  const [articleSaveState, setArticleSaveState] = useState<SaveState>("saved");
  const savedArticleText = useRef("");
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const mutating = useRef(0);
  const liveArticle = useRef({ file: selectedArticle, text: articleText, dirty: articleDirty });
  liveArticle.current = { file: selectedArticle, text: articleText, dirty: articleDirty };
  const liveDraft = useRef({ file: activeDraft, text: draftText });
  liveDraft.current = { file: activeDraft, text: draftText };

  useEffect(() => {
    if (!uiPreferences) return;
    document.documentElement.lang = uiPreferences.language;
    document.documentElement.style.setProperty("--editor-font-size", uiPreferences.editorFontSize + "px");
    document.documentElement.style.setProperty("--agent-font-size", (uiPreferences.agentFontSize ?? 15) + "px");
    document.documentElement.style.setProperty("--editor-line-height", String(uiPreferences.editorLineHeight));
    document.documentElement.style.setProperty(
      "--editor-max-width",
      { narrow: "680px", medium: "840px", wide: "1040px" }[uiPreferences.editorWidth],
    );
  }, [uiPreferences]);

  const theme = uiPreferences?.theme;
  useEffect(() => {
    if (!theme) return;
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      const resolved = theme === "system" ? (system.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = resolved;
      void window.draftOne.setWindowTheme(resolved).catch((cause) => setError(String(cause)));
    };
    applyTheme();
    if (theme !== "system") return;
    system.addEventListener("change", applyTheme);
    return () => system.removeEventListener("change", applyTheme);
  }, [theme]);

  useEffect(() => {
    if (!workspace) return;
    let active = true;
    void window.draftOne
      .listDraftEdits()
      .then((edits) => {
        if (active)
          setPendingEdits((current) => [
            ...edits.filter((edit) => !current.some((item) => item.id === edit.id)),
            ...current,
          ]);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
    };
  }, [workspace?.path]);

  const refreshFiles = useCallback(async () => {
    try {
      setFiles(await window.draftOne.listMarkdown());
    } catch {
      setFiles([]);
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    const workspacePath = currentView.current.workspace?.path;
    const result = await window.draftOne.listSessions();
    if (currentView.current.workspace?.path !== workspacePath) return;
    setSessions(result);
    setSession((current) => current ? result.find((item) => item.id === current.id) ?? current : result[0] ?? null);
  }, []);

  useEffect(() => {
    void window.draftOne.getModelSummary().then(setModelSummary);
    void window.draftOne
      .getAppSettings()
      .then((settings) => setUiPreferences(settings.ui))
      .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    void window.draftOne.getWorkspace().then(async (current) => {
      setWorkspace(current);
      if (current) {
        const [nextFiles, nextSessions] = await Promise.all([
          window.draftOne.listMarkdown(),
          window.draftOne.listSessions(),
        ]);
        setFiles(nextFiles);
        setSessions(nextSessions);
        if (nextSessions.length) setSession(nextSessions[0]);
      }
    });
    return window.draftOne.onWorkspaceChanged(() => {
      void refreshFiles();
    });
  }, [refreshFiles]);

  useEffect(() => {
    if (!session) {
      setTurns([]);
      return;
    }
    let active = true;
    loadingHistory.current = session.id;
    void window.draftOne
      .getMessages(session.id)
      .then((messages) => {
        if (active && loadingHistory.current === session.id) {
          loadingHistory.current = null;
          setTurns(asTurns(messages));
        }
      })
      .catch((cause) => {
        if (active) {
          loadingHistory.current = null;
          setError(String(cause));
        }
      });
    return () => {
      active = false;
    };
  }, [session?.id, historyRefresh]);

  useEffect(() => {
    if (!session) return;
    draftOpenRequest.current++;
    if (session.draftPath) {
      const linked = files.find((file) => file.path === session.draftPath);
      if (linked?.collection === "drafts") {
        if (liveDraft.current.file?.path !== linked.path) void openDraft(linked);
      }
      else {
        setActiveDraft(null);
        setDraftText("");
      }
    } else {
      setActiveDraft(null);
      setDraftText("");
    }
  }, [session?.id]);

  useEffect(() => {
    endOfChat.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns, displayed?.text, displayed?.tool]);

  const processAgentEvent = useRef<(event: AgentEvent) => void>(() => {});
  processAgentEvent.current = (event) => {
    const view = currentView.current;
    const workspaceMatches = !event.workspacePath || event.workspacePath === view.workspace?.path;
    const sessionId = event.sessionId ?? view.session?.id;
    const visible = workspaceMatches && sessionId === view.session?.id;

    if (event.type === "draft-edit-proposed") {
      setPendingEdits((current) => [...current.filter((edit) => edit.id !== event.edit.id), event.edit]);
      if (event.autoApply) void resolvePendingEdit(event.edit, null, true, true);
      return;
    }
    if (event.type === "session-titled") {
      if (workspaceMatches) {
        const applyTitle = (item: ChatSessionSummary) =>
          item.id === event.sessionId ? { ...item, title: event.title } : item;
        setSessions((current) => current.map(applyTitle));
        setSession((current) => current && applyTitle(current));
      }
      return;
    }
    if (event.type === "draft-created") {
      if (workspaceMatches) {
        const original = streams.current.get(sessionId ?? "")?.draftPath;
        if (visible && (liveDraft.current.file?.path ?? null) === original && mode === "writing") {
          void window.draftOne.listMarkdown().then((items) => {
            if (currentView.current.workspace?.path !== view.workspace?.path) return;
            setFiles(items);
            const file = items.find((item) => item.path === event.path);
            if (file && currentView.current.session?.id === sessionId &&
                (liveDraft.current.file?.path ?? null) === original &&
                sameDocument(liveDraft.current.text, savedDraftText.current)) void openDraft(file);
          }).catch(() => {});
        } else void refreshFiles();
      }
      return;
    }
    if (!sessionId) return;
    const response = streams.current.get(sessionId);
    if (!response) return;
    if (event.type === "done") {
      streams.current.delete(sessionId);
      setResponses(Object.fromEntries(streams.current));
      if (visible && loadingHistory.current === sessionId) {
        loadingHistory.current = null;
        setHistoryRefresh((value) => value + 1);
      } else if (visible && (response.text || response.thinking)) {
        setTurns((current) => [...current, {
          id: crypto.randomUUID(), role: "assistant",
          text: response.text, thinking: response.thinking,
          model: response.model, thinkingLevel: response.thinkingLevel,
        }]);
      }
      if (workspaceMatches) {
        void refreshSessions();
        void refreshFiles();
      }
      return;
    }
    switch (event.type) {
      case "response-start":
        response.model = event.model;
        response.thinkingLevel = event.thinkingLevel;
        break;
      case "text": response.text += event.text; break;
      case "thinking": response.thinking += event.text; break;
      case "tool-start":
        response.tool = event.toolName === "search_library" ? "Searching the library" : event.toolName.replaceAll("_", " ");
        break;
      case "tool-end":
        response.tool = "";
        if (visible && event.error) setError(event.error);
        break;
      case "error":
        if (visible) setError(event.message);
        break;
    }
    setResponses(Object.fromEntries([...streams.current].map(([id, run]) => [id, { ...run }])));
  };
  useEffect(() => window.draftOne.onAgentEvent((event) => processAgentEvent.current(event)), []);

  const draftTitle = documentTitle(draftText);
  const articleTitle = documentTitle(articleText);

  useEffect(() => {
    if (!activeDraft || draftComposing || !draftTitle || draftTitle === documentTitle(savedDraftText.current)) return;
    const timeout = window.setTimeout(() => {
      void flushDraft(true).catch((cause) => {
        setSaveState("error");
        setError(String(cause));
      });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [activeDraft?.path, draftTitle, draftComposing]);

  useEffect(() => {
    if (!uiPreferences?.autoSaveMinutes) return;
    const interval = window.setInterval(
      () => {
        if (composition.current.draft || composition.current.article) return;
        void flushDraft()
          .then(() => flushArticle())
          .catch((cause) => setError(String(cause)));
      },
      uiPreferences.autoSaveMinutes * 60 * 1000,
    );
    return () => window.clearInterval(interval);
  }, [uiPreferences?.autoSaveMinutes]);

  const openDraft = async (file: MarkdownFile) => {
    const request = ++draftOpenRequest.current;
    const workspacePath = currentView.current.workspace?.path;
    const isCurrent = () => draftOpenRequest.current === request && currentView.current.workspace?.path === workspacePath;
    try {
      if (liveDraft.current.file?.path !== file.path) await flushDraft();
      if (!isCurrent()) return false;
      const content = await window.draftOne.readMarkdown(file.path);
      if (!isCurrent()) return false;
      savedDraftText.current = content;
      setSelectionReference(null);
      setActiveDraft(file);
      setDraftText(content);
      setSaveState("saved");
      setError("");
      setDraftRevision((value) => value + 1);
      return true;
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : "Could not open this draft.");
      return false;
    }
  };

  useEffect(() => {
    const current = liveDraft.current;
    if (!current.file || mutating.current) return;
    let active = true;
    void window.draftOne
      .readMarkdown(current.file.path)
      .then((content) => {
        if (
          !active ||
          mutating.current ||
          liveDraft.current.file?.path !== current.file?.path ||
          content === savedDraftText.current
        )
          return;
        if (!sameDocument(liveDraft.current.text, savedDraftText.current)) {
          setError("This draft changed outside the editor. Reload it before saving.");
          setSaveState("error");
          return;
        }
        savedDraftText.current = content;
        setDraftText(content);
        setDraftRevision((value) => value + 1);
      })
      .catch(() => {
        if (active && !mutating.current && liveDraft.current.file?.path === current.file?.path) {
          setActiveDraft(null);
          setDraftText("");
          setError("The open draft was moved or deleted outside the editor.");
        }
      });
    return () => {
      active = false;
    };
  }, [files]);

  useEffect(() => {
    const current = liveArticle.current;
    if (!current.file || mutating.current) return;
    let active = true;
    void window.draftOne
      .readMarkdown(current.file.path)
      .then((text) => {
        if (
          !active ||
          mutating.current ||
          liveArticle.current.file?.path !== current.file?.path ||
          text === savedArticleText.current
        )
          return;
        if (liveArticle.current.dirty) {
          setArticleSaveState("error");
          setError("This file changed outside the editor. Save conflicts must be resolved before switching.");
          return;
        }
        savedArticleText.current = text;
        setArticleText(withTitle(text, current.file!.title));
      })
      .catch(() => {
        if (active && !mutating.current) setError("This file was moved or deleted outside the editor.");
      });
    return () => {
      active = false;
    };
  }, [files]);

  useEffect(() => {
    if (
      !selectedArticle ||
      articleComposing ||
      !articleTitle ||
      articleTitle === documentTitle(savedArticleText.current)
    )
      return;
    const timeout = window.setTimeout(() => {
      void flushArticle(true).catch((cause) => {
        setArticleSaveState("error");
        setError(String(cause));
      });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [selectedArticle?.path, articleTitle, articleComposing]);

  useEffect(() => {
    if (!contextMenu && !sessionMenu) return;
    const close = () => {
      setContextMenu(null);
      setSessionMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu, sessionMenu]);

  const selectDraft = async (file: MarkdownFile) => {
    if (reviewInFlight.current || !(await openDraft(file))) return;
    if (session) {
      try {
        await window.draftOne.attachDraft(session.id, file.path);
        setSession((current) => (current?.id === session.id ? { ...current, draftPath: file.path } : current));
        setSessions((current) =>
          current.map((item) => (item.id === session.id ? { ...item, draftPath: file.path } : item)),
        );
      } catch (cause) {
        setError(String(cause));
      }
    }
  };

  const createDraft = async () => {
    if (reviewInFlight.current) return;
    try {
      await flushDraft();
    } catch (cause) {
      setError(String(cause));
      return;
    }
    const file = await window.draftOne.createDraft("Untitled");
    await openDraft(file);
    setMode("writing");
    if (session) await window.draftOne.attachDraft(session.id, file.path);
    await refreshFiles();
  };

  const createSession = async () => {
    if (startingSession.current || reviewInFlight.current || composition.current.draft) return;
    startingSession.current = true;
    try {
      await flushDraft();
      const draftPath = liveDraft.current.file?.path ?? null;
      const created = await window.draftOne.createSession();
      if (draftPath) await window.draftOne.attachDraft(created.id, draftPath);
      const nextSession = { ...created, ...(draftPath ? { draftPath } : {}) };
      setSession(nextSession);
      setTurns([]);
      setError("");
      setInput("");
      setSelectionReference(null);
      setSessions((current) => [nextSession, ...current]);
      requestAnimationFrame(() => composerInput.current?.focus());
    } catch (cause) {
      setError(String(cause));
    } finally {
      startingSession.current = false;
    }
  };

  const selectSession = async (value: ChatSessionSummary) => {
    if (reviewInFlight.current) return;
    try {
      await flushDraft();
      if (session?.id !== value.id) {
        setTurns([]);
        setSelectionReference(null);
      }
      setSession(value);
      setError("");
    } catch (cause) {
      setError(String(cause));
    }
  };

  const send = async (overrideText?: string, explicitSelection?: DraftSelection) => {
    const text = (overrideText ?? input).trim();
    if (!text || running || sending.current || startingSession.current || reviewInFlight.current || switchingModel || composition.current.draft) return;
    if (
      !overrideText &&
      !explicitSelection &&
      selectionReference &&
      (selectionReference.path !== liveDraft.current.file?.path ||
        !sameDocument(liveDraft.current.text, selectionReference.document))
    ) {
      setSelectionReference(null);
      setError(t("The selected passage changed. Select it again before sending."));
      return;
    }
    sending.current = true;
    let requestSessionId: string | undefined;
    try {
      let current = session;
      if (!current) current = await window.draftOne.createSession();
      await flushDraft();
      if (!overrideText && !explicitSelection && selectionReference && (selectionReference.path !== liveDraft.current.file?.path || !sameDocument(await window.draftOne.readMarkdown(selectionReference.path), selectionReference.document))) {
        throw new Error(t("The selected passage changed. Select it again before sending."));
      }
      if (currentView.current.workspace?.path !== workspace?.path || currentView.current.session?.id !== session?.id) {
        return;
      }
      const path = liveDraft.current.file?.path ?? null;
      await window.draftOne.attachDraft(current.id, path);
      if (currentView.current.workspace?.path !== workspace?.path || currentView.current.session?.id !== session?.id) {
        return;
      }
      requestSessionId = current.id;
      const response = { text: "", thinking: "", tool: "", draftPath: path, model: modelSummary?.model, thinkingLevel: modelSummary?.thinkingLevel };
      streams.current.set(current.id, response);
      setResponses(Object.fromEntries(streams.current));
      if (!session) {
        current = { ...current, draftPath: path ?? undefined };
        setSession(current);
        setSessions((items) => [current!, ...items]);
        currentView.current = { workspace, session: current };
      }
      if (!overrideText) setInput("");
      setError("");
      loadingHistory.current = null;
      setTurns((items) => [...items, { id: crypto.randomUUID(), role: "user", text }]);
      const selection = explicitSelection ?? (!overrideText && selectionReference
        ? { text: selectionReference.text, before: selectionReference.before, after: selectionReference.after }
        : undefined);
      if (!overrideText || explicitSelection) setSelectionReference(null);
      sending.current = false;
      const validPins = pinnedPaths.filter((item) => item !== path && files.some((file) => file.path === item));
      if (validPins.length > 0) {
        await window.draftOne.sendMessage(current.id, text, selection, uiPreferences?.draftEditMode ?? "review", path, workspace?.path, validPins);
      } else {
        await window.draftOne.sendMessage(current.id, text, selection, uiPreferences?.draftEditMode ?? "review", path, workspace?.path);
      }
    } catch (cause) {
      if (requestSessionId) {
        streams.current.delete(requestSessionId);
        setResponses(Object.fromEntries(streams.current));
      }
      if (currentView.current.session?.id === (requestSessionId ?? session?.id))
        setError(cause instanceof Error ? cause.message : "The agent could not start.");
    } finally {
      if (!requestSessionId) sending.current = false;
    }
  };

  const selectArticle = async (file: MarkdownFile) => {
    try {
      await flushArticle();
      await flushDraft();
      const text = await window.draftOne.readMarkdown(file.path);
      savedArticleText.current = text;
      setArticleRevision((value) => value + 1);
      setSelectedArticle(file);
      setArticleText(withTitle(text, file.title));
      setArticleDirty(false);
      setArticleSaveState("saved");
      setError("");
    } catch (cause) {
      setError(String(cause));
    }
  };

  const switchMode = async (next: AppMode) => {
    if (reviewInFlight.current) return;
    try {
      await flushArticle();
      await flushDraft();
      setSelectionReference(null);
      setMode(next);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const selectCollection = async (collection: MarkdownFile["collection"]) => {
    try {
      await flushArticle();
      setSelectedCollection(collection);
      setSearch("");
      setSelectedTag("");
      setSelectedArticle(null);
      setArticleText("");
      setArticleDirty(false);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const newLibraryFile = async (collection = selectedCollection) => {
    try {
      await flushArticle();
      await flushDraft();
      const created = await window.draftOne.createMarkdown("Untitled", collection);
      setSelectedCollection(collection);
      setSearch("");
      await refreshFiles();
      await selectArticle(created);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const moveFile = async (file: MarkdownFile, collection: MarkdownFile["collection"]) => {
    try {
      await flushArticle();
      await flushDraft();
      const source =
        file.path === selectedArticle?.path
          ? liveArticle.current.file!
          : file.path === activeDraft?.path
            ? liveDraft.current.file!
            : file;
      mutating.current++;
      try {
        const moved = await window.draftOne.moveMarkdown(source.path, collection);
        if (liveDraft.current.file?.path === source.path) {
          setActiveDraft(null);
          liveDraft.current.file = null;
          setDraftText("");
        }
        if (session?.draftPath === source.path || session?.draftPath === file.path)
          setSession((current) =>
            current ? { ...current, draftPath: collection === "drafts" ? moved.path : undefined } : current,
          );
        setSelectedArticle(null);
        liveArticle.current.file = null;
        setArticleDirty(false);
        setSelectedCollection(collection);
        setSearch("");
        await refreshFiles();
        await refreshSessions();
        await selectArticle(moved);
      } finally {
        mutating.current--;
      }
    } catch (cause) {
      setError(String(cause));
    }
  };

  const openSource = async (href: string) => {
    try {
      const url = new URL(href, `https://library.local/library/${activeDraft?.path || "drafts/Untitled.md"}`);
      if (url.origin !== "https://library.local" || !url.pathname.startsWith("/library/")) return;
      const sourcePath = decodeURIComponent(url.pathname.slice("/library/".length));
      const file = files.find((item) => item.path === sourcePath);
      if (!file) {
        setError("This source file was moved or no longer exists.");
        return;
      }
      setSelectedCollection(file.collection);
      setMode("library");
      await selectArticle(file);
    } catch {
      setError("Could not open the source link.");
    }
  };

  const publish = (file: MarkdownFile) => moveFile(file, "published");

  const deleteSelected = async (file = selectedArticle) => {
    if (!file || reviewInFlight.current || composition.current.draft || composition.current.article) return;
    try {
      await flushArticle();
      await flushDraft();
      const source =
        file.path === selectedArticle?.path
          ? liveArticle.current.file!
          : file.path === activeDraft?.path
            ? liveDraft.current.file!
            : file;
      mutating.current++;
      try {
        await window.draftOne.deleteMarkdown(source.path);
        if (liveArticle.current.file?.path === source.path) {
          setSelectedArticle(null);
          liveArticle.current.file = null;
          setArticleText("");
          setArticleDirty(false);
        }
        if (liveDraft.current.file?.path === source.path) {
          setActiveDraft(null);
          liveDraft.current.file = null;
          setDraftText("");
        }
        setSelectionReference((current) => current?.path === file.path || current?.path === source.path ? null : current);
        setPinnedPaths((current) => current.filter((item) => item !== source.path && item !== file.path));
        setPendingEdits((current) => current.filter((edit) => edit.workspacePath !== workspace?.path || (edit.path !== source.path && edit.path !== file.path)));
        if (session?.draftPath === source.path || session?.draftPath === file.path)
          setSession((current) => (current ? { ...current, draftPath: undefined } : current));
        await refreshFiles();
        await refreshSessions();
      } finally {
        mutating.current--;
      }
    } catch (cause) {
      setError(String(cause));
    }
  };

  const setThinking = async (level: ThinkingLevel) => {
    try {
      await window.draftOne.setThinkingLevel(level);
      setModelSummary((current) => (current ? { ...current, thinkingLevel: level } : current));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update thinking level.");
    }
  };

  const changeModel = async (profileId: string, model: string) => {
    setSwitchingModel(true);
    try {
      await window.draftOne.setActiveProfile(profileId, model, session?.id || null);
      setModelSummary(await window.draftOne.getModelSummary());
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSwitchingModel(false);
    }
  };

  const closeSettings = async () => {
    setSettingsPage(null);
    try {
      setModelSummary(await window.draftOne.getModelSummary());
      await pluginSlots.refreshPlugins();
    } catch (cause) {
      setError(String(cause));
    }
  };

  function updateDraftText(text: string) {
    liveDraft.current.text = text;
    setDraftText(text);
    setSaveState(sameDocument(text, savedDraftText.current) ? "saved" : "dirty");
    if (
      lastAcceptedHunk &&
      liveDraft.current.file?.path === lastAcceptedHunk.path &&
      !text.includes(lastAcceptedHunk.aiText)
    ) {
      setStyleFeedbackCandidate({
        path: lastAcceptedHunk.path,
        payload: {
          kind: "edited-after-accept",
          aiText: lastAcceptedHunk.aiText,
          userText: text.slice(0, 1200),
        },
      });
      setLastAcceptedHunk(null);
    }
  }

  const saveActiveArticle = () => {
    void flushArticle().catch((cause) => {
      setArticleSaveState("error");
      setError(String(cause));
    });
  };

  const continueWriting = async () => {
    if (reviewInFlight.current) return;
    try {
      await flushArticle();
      if (!liveArticle.current.file) return;
      setMode("writing");
      await selectDraft(liveArticle.current.file);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const saveActiveDraft = async () => {
    try {
      await flushDraft();
    } catch (cause) {
      setSaveState("error");
      setError(String(cause));
    }
  };

  const restoreDraftSnapshot = async (snapshotId: string) => {
    const target = liveDraft.current.file;
    if (!target || reviewInFlight.current || composition.current.draft) return;
    try {
      await enqueueSave(async () => {
        const latest = liveDraft.current.file;
        if (!latest) return;
        mutating.current++;
        try {
          const result = await window.draftOne.restoreSnapshot(latest.path, snapshotId, liveDraft.current.text);
          savedDraftText.current = result.content;
          liveDraft.current = { file: result.file, text: result.content };
          setActiveDraft(result.file);
          setDraftText(result.content);
          setDraftRevision((value) => value + 1);
          setSelectionReference(null);
          setSaveState("saved");
          setError("");
          setFiles((items) => items.map((file) => (file.path === latest.path ? result.file : file)));
          if (result.file.path !== latest.path) {
            setSessions((items) =>
              items.map((item) => (item.draftPath === latest.path ? { ...item, draftPath: result.file.path } : item)),
            );
            setSession((item) => (item?.draftPath === latest.path ? { ...item, draftPath: result.file.path } : item));
          }
        } finally {
          mutating.current--;
        }
      });
    } catch (cause) {
      setError(String(cause));
    }
  };

  const resolvePendingEdit = async (edit: PendingDraftEdit, index: number | null, accept: boolean, automatic = false) => {
    if (
      !automatic && (reviewInFlight.current || edit.workspacePath !== workspace?.path || edit.sessionId !== session?.id)
    )
      return;
    try {
      await enqueueSave(async () => {
        const activeWorkspace = currentView.current.workspace?.path === edit.workspacePath;
        if (!automatic && (!activeWorkspace || currentView.current.session?.id !== edit.sessionId)) return;
        reviewInFlight.current = true;
        if (activeWorkspace) {
          setReviewing(edit.path);
          setError("");
        }
        mutating.current++;
        try {
          let targetPath = edit.path;
          if (accept && activeWorkspace) {
            const draft = liveDraft.current;
            const article = liveArticle.current;
            if (article.file?.path === edit.path && (composition.current.article || article.dirty)) {
              throw new Error("The draft changed. Save your edits and ask the agent to regenerate the proposal.");
            }
            if (draft.file?.path === edit.path) {
              if (composition.current.draft) {
                throw new Error("The draft changed. Save your edits and ask the agent to regenerate the proposal.");
              }
              const relocated = relocateDraftChanges(edit, draft.text);
              const targets = index === null
                ? relocated.filter((item) => !item.stale)
                : relocated[index] && !relocated[index].stale
                  ? [relocated[index]]
                  : [];
              if (!targets.length) {
                throw new Error("The draft changed. Save your edits and ask the agent to regenerate the proposal.");
              }
              if (!sameDocument(draft.text, savedDraftText.current)) {
                const savedManual = await window.draftOne.saveMarkdown(draft.file.path, draft.text, savedDraftText.current);
                savedDraftText.current = draft.text;
                liveDraft.current = { file: savedManual, text: draft.text };
                setActiveDraft(savedManual);
                setSaveState("saved");
                setFiles((items) => items.map((file) => (file.path === draft.file!.path ? savedManual : file)));
                targetPath = savedManual.path;
              }
            }
          }
          const snapshotBeforeReview = liveDraft.current.file?.path === edit.path ? liveDraft.current.text : edit.originalContent;
          const relocatedBefore = relocateDraftChanges(edit, snapshotBeforeReview);
          const targetHunk = index !== null ? relocatedBefore[index] : relocatedBefore.find((item) => !item.stale) ?? relocatedBefore[0];
          const result = automatic
            ? await window.draftOne.reviewDraftEdit(edit.sessionId, edit.id, edit.revision ?? 0, index, accept, edit.workspacePath)
            : await window.draftOne.reviewDraftEdit(edit.sessionId, edit.id, edit.revision ?? 0, index, accept);
          setPendingEdits((current) => current.flatMap((item) =>
            item.id === edit.id ? (result.pending ? [result.pending] : []) : [item]));
          if (!automatic && activeWorkspace) {
            if (!accept && targetHunk?.text.trim()) {
              setStyleFeedbackCandidate({
                path: edit.path,
                payload: {
                  kind: "rejected",
                  originalText: targetHunk.originalText,
                  aiText: targetHunk.text,
                },
              });
            } else if (accept && targetHunk?.text.trim()) {
              setLastAcceptedHunk({
                path: result.saved?.file.path ?? edit.path,
                aiText: targetHunk.text.trim(),
              });
              setStyleFeedbackCandidate(null);
            }
          }
          if (!result.saved || currentView.current.workspace?.path !== edit.workspacePath) return;
          const { file: saved, content } = result.saved;
          if (liveDraft.current.file?.path === targetPath || liveDraft.current.file?.path === edit.path) {
            savedDraftText.current = content;
            liveDraft.current = { file: saved, text: content };
            setActiveDraft(saved);
            setDraftText(content);
            setSelectionReference(null);
            setSaveState("saved");
          }
          if (liveArticle.current.file?.path === targetPath || liveArticle.current.file?.path === edit.path) {
            savedArticleText.current = content;
            liveArticle.current = { file: saved, text: content, dirty: false };
            setSelectedArticle(saved);
            setArticleText(content);
            setArticleDirty(false);
            setArticleSaveState("saved");
          }
          setFiles((items) => items.map((file) => (file.path === targetPath || file.path === edit.path ? saved : file)));
          await refreshSessions();
        } finally {
          mutating.current--;
          reviewInFlight.current = false;
          setReviewing(null);
        }
      });
    } catch (cause) {
      if (currentView.current.workspace?.path === edit.workspacePath) {
        setError(automatic ? "Automatic writing skipped. The changes remain available for review." :
          cause instanceof Error ? cause.message : String(cause));
      }
    }
  };

  const pasteImage = async (file: File, sourcePath?: string) => {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    return window.draftOne.saveImage(data, file.type, sourcePath);
  };

  const selectDraftPassage = (selection: DraftSelection | null) => {
    const { file, text } = liveDraft.current;
    setSelectionReference(selection && file ? { path: file.path, document: text, ...selection } : null);
  };

  function updateArticleText(text: string) {
    const dirty = !sameDocument(text, savedArticleText.current);
    liveArticle.current = { ...liveArticle.current, text, dirty };
    setArticleText(text);
    setArticleDirty(dirty);
    setArticleSaveState(dirty ? "dirty" : "saved");
  }

  function enqueueSave(operation: () => Promise<void>): Promise<void> {
    const next = saveQueue.current.catch(() => {}).then(operation);
    saveQueue.current = next;
    return next;
  }

  function flushDraft(titleOnly = false): Promise<void> {
    return enqueueSave(async () => {
      const current = { ...liveDraft.current };
      if (!current.file || sameDocument(current.text, savedDraftText.current)) return;
      if (composition.current.draft) return;
      const content = titleOnly ? withTitle(savedDraftText.current, documentTitle(current.text)) : current.text;
      if (content === savedDraftText.current) return;
      mutating.current++;
      setSaveState("saving");
      try {
        const saved = await window.draftOne.saveMarkdown(current.file.path, content, savedDraftText.current);
        savedDraftText.current = content;
        liveDraft.current.file = saved;
        setActiveDraft(saved);
        setSaveState(sameDocument(liveDraft.current.text, content) ? "saved" : "dirty");
        setFiles((items) => items.map((file) => (file.path === current.file!.path ? saved : file)));
        setSessions((items) =>
          items.map((item) => (item.draftPath === current.file!.path ? { ...item, draftPath: saved.path } : item)),
        );
        setSession((item) => (item?.draftPath === current.file!.path ? { ...item, draftPath: saved.path } : item));
        if (liveArticle.current.file?.path === current.file.path && !liveArticle.current.dirty) {
          savedArticleText.current = content;
          setSelectedArticle(saved);
          setArticleText(withTitle(content, saved.title));
        }
      } finally {
        mutating.current--;
      }
    });
  }

  function flushArticle(titleOnly = false): Promise<void> {
    return enqueueSave(async () => {
      const current = { ...liveArticle.current };
      if (!current.file || current.file.readOnly || !current.dirty) return;
      if (composition.current.article) return;
      const content = titleOnly ? withTitle(savedArticleText.current, documentTitle(current.text)) : current.text;
      if (content === savedArticleText.current) return;
      mutating.current++;
      setArticleSaveState("saving");
      try {
        const saved = await window.draftOne.saveMarkdown(current.file.path, content, savedArticleText.current);
        savedArticleText.current = content;
        liveArticle.current.file = saved;
        setSelectedArticle(saved);
        const dirty = !sameDocument(liveArticle.current.text, content);
        liveArticle.current.dirty = dirty;
        setArticleDirty(dirty);
        setArticleSaveState(dirty ? "dirty" : "saved");
        setFiles((items) => items.map((file) => (file.path === current.file!.path ? saved : file)));
        setSessions((items) =>
          items.map((item) => (item.draftPath === current.file!.path ? { ...item, draftPath: saved.path } : item)),
        );
        setSession((item) => (item?.draftPath === current.file!.path ? { ...item, draftPath: saved.path } : item));
        if (liveDraft.current.file?.path === current.file.path) {
          savedDraftText.current = content;
          if (liveDraft.current.text === savedArticleText.current || !titleOnly) {
            liveDraft.current = { file: saved, text: content };
            setDraftText(content);
          } else {
            liveDraft.current = { file: saved, text: withTitle(liveDraft.current.text, saved.title) };
            setDraftText(liveDraft.current.text);
          }
          setActiveDraft(saved);
          setSaveState(sameDocument(liveDraft.current.text, content) ? "saved" : "dirty");
        }
      } finally {
        mutating.current--;
      }
    });
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        workspace &&
        !settingsPage &&
        !reviewing &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setQuickSearch(true);
        setQuickQuery("");
        setQuickIndex(0);
      }
      if (quickSearch && event.key === "Escape") setQuickSearch(false);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (mode === "library") void flushArticle().catch((cause) => setError(String(cause)));
        else void saveActiveDraft();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [activeDraft, draftText, mode, quickSearch, workspace, settingsPage, reviewing]);

  const deleteSession = async (target: ChatSessionSummary) => {
    if (sessionActionBusy || reviewInFlight.current) return;
    setSessionActionBusy(true);
    setError("");
    try {
      if (session?.id === target.id) await flushDraft();
      await window.draftOne.deleteSession(target.id);
      const remaining = await window.draftOne.listSessions();
      setSessions(remaining);
      setPendingEdits((current) => current.filter((edit) => edit.sessionId !== target.id));
      if (session?.id === target.id) {
        setTurns([]);
        setSelectionReference(null);
        setSession(remaining[0] || null);
      }
    } catch (error) {
      setError(String(error));
    } finally {
      setSessionActionBusy(false);
    }
  };

  const editSession = async () => {
    if (!sessionAction || sessionActionBusy || reviewInFlight.current) return;
    setSessionActionBusy(true);
    setError("");
    try {
      const renamed = await window.draftOne.renameSession(sessionAction.target.id, sessionTitle);
      setSessions((items) => items.map((item) => (item.id === renamed.id ? renamed : item)));
      setSession((current) => (current?.id === renamed.id ? renamed : current));
      setSessionAction(null);
    } catch (error) {
      setError(String(error));
    } finally {
      setSessionActionBusy(false);
    }
  };

  const quickResults = files
    .filter((file) =>
      (file.title + " " + file.path).toLocaleLowerCase().includes(quickQuery.trim().toLocaleLowerCase()),
    )
    .slice(0, 12);
  const openQuickResult = async (file: MarkdownFile) => {
    if (reviewInFlight.current) return;
    setQuickSearch(false);
    if (file.collection === "drafts") {
      if (reviewInFlight.current) return;
      await switchMode("writing");
      await selectDraft(file);
    } else {
      setMode("library");
      setSelectedCollection(file.collection);
      await selectArticle(file);
    }
  };

  const chooseWorkspace = async () => {
    if (reviewInFlight.current) return;
    try {
      await flushArticle();
      await flushDraft();
    } catch (cause) {
      setError(String(cause));
      return;
    }
    const chosen = await window.draftOne.chooseWorkspace();
    if (!chosen) return;
    setWorkspace(chosen);
    setSelectionReference(null);
    setPinnedPaths([]);
    setActiveDraft(null);
    setSelectedArticle(null);
    setSession(null);
    setTurns([]);
    const [nextFiles, nextSessions] = await Promise.all([
      window.draftOne.listMarkdown(),
      window.draftOne.listSessions(),
    ]);
    setFiles(nextFiles);
    setSessions(nextSessions);
    if (nextSessions.length) setSession(nextSessions[0]);
  };

  const [filteredFiles, setFilteredFiles] = useState<MarkdownFile[]>([]);

  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => {
      void window.draftOne
        .searchMarkdown(search, selectedCollection)
        .then((results) => {
          if (active) setFilteredFiles(results);
        })
        .catch(() => {
          if (active) setFilteredFiles([]);
        });
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [files, selectedCollection, search, workspace?.path]);

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const file of files) {
      if (file.collection !== selectedCollection) continue;
      for (const tag of file.tags || []) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
  }, [files, selectedCollection]);

  const visibleLibraryFiles = useMemo(() => {
    const tagged = selectedTag
      ? filteredFiles.filter((file) => (file.tags || []).includes(selectedTag))
      : filteredFiles;
    if (search.trim()) return tagged;
    const copy = [...tagged];
    if (librarySort === "title") copy.sort((a, b) => a.title.localeCompare(b.title));
    else if (librarySort === "words") copy.sort((a, b) => (b.wordCount ?? 0) - (a.wordCount ?? 0));
    else copy.sort((a, b) => b.modifiedAt - a.modifiedAt);
    return copy;
  }, [filteredFiles, selectedTag, librarySort, search]);

  const pinnedFiles = useMemo(
    () =>
      pinnedPaths
        .filter((item) => item !== activeDraft?.path)
        .map((item) => files.find((file) => file.path === item))
        .filter((file): file is MarkdownFile => Boolean(file)),
    [pinnedPaths, files, activeDraft?.path],
  );

  const pinFile = (filePath: string) => {
    setPinnedPaths((current) => (current.includes(filePath) ? current : [...current, filePath].slice(0, 4)));
  };

  const unpinFile = (filePath: string) => {
    setPinnedPaths((current) => current.filter((item) => item !== filePath));
  };

  const togglePinFile = (filePath: string) => {
    setPinnedPaths((current) =>
      current.includes(filePath) ? current.filter((item) => item !== filePath) : [...current, filePath].slice(0, 4),
    );
  };

  const updateDraftMeta = async (patch: Partial<DocumentMeta>) => {
    const target = liveDraft.current.file;
    if (!target || reviewInFlight.current) return;
    try {
      await flushDraft();
      const latest = liveDraft.current.file;
      if (!latest) return;
      mutating.current++;
      try {
        const result = await window.draftOne.updateDocumentMeta(latest.path, patch);
        savedDraftText.current = result.content;
        liveDraft.current = { file: result.file, text: result.content };
        setActiveDraft(result.file);
        setDraftText(result.content);
        setSaveState("saved");
        setFiles((items) => items.map((item) => (item.path === latest.path ? result.file : item)));
      } finally {
        mutating.current--;
      }
    } catch (cause) {
      setError(String(cause));
    }
  };

  const updateArticleMeta = async (patch: Partial<DocumentMeta>) => {
    const target = liveArticle.current.file;
    if (!target || reviewInFlight.current) return;
    try {
      await flushArticle();
      const latest = liveArticle.current.file;
      if (!latest) return;
      mutating.current++;
      try {
        const result = await window.draftOne.updateDocumentMeta(latest.path, patch);
        savedArticleText.current = result.content;
        liveArticle.current = { file: result.file, text: result.content, dirty: false };
        setSelectedArticle(result.file);
        setArticleText(withTitle(result.content, result.file.title));
        setArticleDirty(false);
        setArticleSaveState("saved");
        setFiles((items) => items.map((item) => (item.path === latest.path ? result.file : item)));
      } finally {
        mutating.current--;
      }
    } catch (cause) {
      setError(String(cause));
    }
  };

  const updateStudioStage = async (file: MarkdownFile, stage: DraftStage) => {
    try {
      if (liveDraft.current.file?.path === file.path) {
        await updateDraftMeta({ stage });
        return;
      }
      const result = await window.draftOne.updateDocumentMeta(file.path, { stage });
      setFiles((items) => items.map((item) => (item.path === file.path ? result.file : item)));
    } catch (cause) {
      setError(String(cause));
    }
  };

  const handleQuickCapture = async (text: string) => {
    try {
      await window.draftOne.quickCapture(text);
      await refreshFiles();
    } catch (cause) {
      setError(String(cause));
    }
  };

  const openFromStudioDraft = async (file: MarkdownFile) => {
    await switchMode("writing");
    await selectDraft(file);
  };

  const openFromStudioLibrary = async (file: MarkdownFile) => {
    await switchMode("library");
    setSelectedCollection(file.collection);
    await selectArticle(file);
  };

  const selectStyle = (styleId: string | null) => {
    void window.draftOne
      .saveUiPreferences({ activeStyleId: styleId })
      .then(setUiPreferences)
      .catch((cause) => setError(String(cause)));
    if (liveDraft.current.file && !reviewInFlight.current && typeof window.draftOne.updateDocumentMeta === "function") {
      void updateDraftMeta({ style: styleId ?? undefined });
    }
  };

  const saveStyles = async (styles: WritingStyle[], activeStyleId: string | null) => {
    try {
      if (window.draftOne.saveWorkspaceStyles) {
        const nextPlugins = await window.draftOne.saveWorkspaceStyles(styles, activeStyleId);
        pluginSlots.setPlugins(nextPlugins);
      }
      const updated = await window.draftOne.saveUiPreferences({ styles, activeStyleId });
      setUiPreferences(updated);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const adaptWithAgent = (prompt: string) => {
    setShowAgent(true);
    void send(prompt);
  };

  const workflowPluginEnabled = pluginSlots.plugins.some(
    (plugin) => plugin.id === "workflow-automation" && plugin.enabled,
  );

  const handleGenerateBrief = async (): Promise<TopicBriefCard[]> => {
    if (typeof window.draftOne?.generateTopicBrief !== "function") return [];
    return window.draftOne.generateTopicBrief(14);
  };

  const handleCreateIdeaFromBrief = async (card: TopicBriefCard) => {
    if (typeof window.draftOne?.createIdeaFromBrief !== "function") return;
    const result = await window.draftOne.createIdeaFromBrief(card);
    await refreshFiles();
    await switchMode("writing");
    setPinnedPaths(result.pinnedPaths.slice(0, 4));
    await selectDraft(result.file);
  };

  const writingStyles = pluginSlots.hasHostApi
    ? (pluginSlots.stylePluginEnabled ? pluginSlots.styles : [])
    : (uiPreferences?.styles ?? pluginSlots.styles);
  const draftBoundStyleId = activeDraft ? (parseFrontmatter(draftText).meta.style ?? activeDraft.style) : undefined;
  const activeStyleId = draftBoundStyleId !== undefined ? (draftBoundStyleId || null) : (uiPreferences?.activeStyleId ?? null);
  const activeStyleObj = writingStyles.find((item) => item.id === activeStyleId) ?? null;

  const rememberStyleFeedback = async () => {
    if (!styleFeedbackCandidate || !activeStyleId || !window.draftOne.learnStyleFeedback) return;
    try {
      const result = await window.draftOne.learnStyleFeedback(activeStyleId, styleFeedbackCandidate.payload);
      pluginSlots.setPlugins(result.plugins);
    } catch (cause) {
      setError(String(cause));
    }
  };

  useEffect(() => {
    if (mode === "studio" && !pluginSlots.studioEnabled) {
      setMode("writing");
    }
  }, [mode, pluginSlots.studioEnabled]);

  return (
    <LanguageContext.Provider value={uiPreferences?.language || "en"}>
      <div className="app-shell">
        <header className="titlebar" inert={settingsPage !== null}>
          {workspace && (
            <>
              <button
                className="icon-button"
                title={t(sidebarCollapsed ? "Show sidebar" : "Hide sidebar")}
                aria-pressed={!sidebarCollapsed}
                onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              >
                {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
              </button>
              <span className="titlebar-brand">Draft One</span>
              {sidebarCollapsed && (
                <button
                  className="icon-button title-settings"
                  title={t("Settings")}
                  aria-label={t("Settings")}
                  onClick={() => setSettingsPage("general")}
                >
                  <Settings size={15} />
                </button>
              )}
            </>
          )}
        </header>
        {!workspace ? (
          <main className="setup-screen" inert={settingsPage !== null}>
            <div className="setup-icon">
              <BookOpen size={22} />
            </div>
            <h1>{t("Start with a library")}</h1>
            <p>{t("Choose a folder for your Markdown library and drafts.")}</p>
            <button className="primary-button setup-button" onClick={() => void chooseWorkspace()}>
              <FolderOpen size={15} /> {t("Choose workspace folder")}
            </button>
          </main>
        ) : (
          <>
            <div className="workspace-layout" inert={settingsPage !== null}>
              {!sidebarCollapsed && (
                <WorkspaceSidebar
                  workspacePath={workspace.path}
                  mode={mode}
                  studioEnabled={pluginSlots.studioEnabled}
                  stylePluginEnabled={pluginSlots.stylePluginEnabled}
                  studioFilter={studioFilter}
                  setStudioFilter={setStudioFilter}
                  styles={writingStyles}
                  activeStyleId={activeStyleId}
                  onSelectStyle={selectStyle}
                  onOpenStyles={() => setShowStyles(true)}
                  sessions={sessions}
                  selectedSessionId={session?.id}
                  activeDraftPath={activeDraft?.path}
                  files={files}
                  filteredFiles={visibleLibraryFiles}
                  search={search}
                  selectedCollection={selectedCollection}
                  selectedTag={selectedTag}
                  availableTags={availableTags}
                  librarySort={librarySort}
                  selectedArticlePath={selectedArticle?.path}
                  switchMode={switchMode}
                  createSession={createSession}
                  createDraft={createDraft}
                  selectSession={selectSession}
                  selectDraft={selectDraft}
                  selectCollection={selectCollection}
                  selectTag={setSelectedTag}
                  setLibrarySort={setLibrarySort}
                  selectArticle={selectArticle}
                  setSearch={setSearch}
                  chooseWorkspace={chooseWorkspace}
                  openSettings={() => setSettingsPage("general")}
                  setContextMenu={(menu) => { setSessionMenu(null); setContextMenu(menu); }}
                  setSessionMenu={(menu) => { setContextMenu(null); setSessionMenu(menu); }}
                />
              )}
              <main className={`main-view ${mode === "writing" ? "writing-view" : mode === "studio" ? "studio-shell" : "library-view"}`}>
                {mode === "library" && (
                  <div className="view-toolbar">
                    <span className="pane-title">
                      {t({ library: "Materials", drafts: "Drafts", published: "Published" }[selectedCollection])}
                    </span>
                    <div className="toolbar-spacer" />
                    <button className="subtle-button" onClick={() => void newLibraryFile()}>
                      <FilePlus2 size={14} /> {t("New")}
                    </button>
                    <span className="file-count">
                      {visibleLibraryFiles.length} {t("notes")}
                    </span>
                  </div>
                )}
                {mode === "studio" && pluginSlots.studioEnabled ? (
                  <StudioView
                    files={files}
                    filter={studioFilter}
                    workflowEnabled={workflowPluginEnabled}
                    onGenerateBrief={handleGenerateBrief}
                    onCreateIdeaFromBrief={handleCreateIdeaFromBrief}
                    onCreateDraft={createDraft}
                    onQuickCapture={handleQuickCapture}
                    onOpenDraft={openFromStudioDraft}
                    onOpenLibraryFile={openFromStudioLibrary}
                    onUpdateStage={updateStudioStage}
                  />
                ) : mode === "writing" ? (
                  <div className={`writing-columns ${showAgent ? "with-agent" : ""}`}>
                    <DraftPane
                      activeDraft={activeDraft}
                      draftText={draftText}
                      draftRevision={draftRevision}
                      saveState={saveState}
                      agentToggle={!showAgent && (
                        <button className="icon-button" title={t("Show Agent")} aria-label={t("Show Agent")} onClick={() => setShowAgent(true)}>
                          <PanelRightOpen size={16} />
                        </button>
                      )}
                      openDraftMenu={(x, y, file) => { setSessionMenu(null); setContextMenu({ x, y, file }); }}
                      showWordCount={uiPreferences?.showWordCount ?? true}
                      canExport={pluginSlots.exporters.length > 0}
                      proposals={pendingEdits.filter(
                        (edit) => edit.workspacePath === workspace.path && edit.sessionId === session?.id,
                      )}
                      reviewing={reviewing}
                      saveActiveDraft={saveActiveDraft}
                      openDraft={openDraft}
                      createDraft={createDraft}
                      onUpdateMeta={(patch) => void updateDraftMeta(patch)}
                      onOpenExport={() => setShowExport(true)}
                      onPublishDraft={(file) => void publish(file)}
                      onRestoreSnapshot={restoreDraftSnapshot}
                      activeSelection={
                        selectionReference && selectionReference.path === activeDraft?.path
                          ? { text: selectionReference.text, before: selectionReference.before, after: selectionReference.after }
                          : null
                      }
                      selectionActions={pluginSlots.selectionActions}
                      running={running}
                      forbiddenWords={pluginSlots.stylePluginEnabled ? activeStyleObj?.forbiddenWords : undefined}
                      activeStyleName={pluginSlots.stylePluginEnabled ? activeStyleObj?.name ?? null : null}
                      styleFeedback={
                        styleFeedbackCandidate && styleFeedbackCandidate.path === activeDraft?.path
                          ? styleFeedbackCandidate.payload
                          : null
                      }
                      onRememberStyleFeedback={rememberStyleFeedback}
                      onDismissStyleFeedback={() => setStyleFeedbackCandidate(null)}
                      onRunSelectionAction={(action, sel) => {
                        const rendered = action.promptTemplate.replaceAll("{{selection}}", sel.text);
                        setShowAgent(true);
                        void send(rendered, sel);
                      }}
                      resolvePendingEdit={resolvePendingEdit}
                      setSelectedText={selectDraftPassage}
                      setDraftComposing={setDraftComposing}
                      setError={setError}
                      pasteImage={pasteImage}
                      updateDraftText={updateDraftText}
                    />
                    <ChatPane
                      showAgent={showAgent}
                      hideAgent={() => setShowAgent(false)}
                      session={session}
                      sessions={sessions}
                      resumeSession={selectSession}
                      openSessionMenu={(x, y, target) => { setContextMenu(null); setSessionMenu({ x, y, session: target }); }}
                      openGeneralSettings={() => setSettingsPage("general")}
                      renameSession={(title) => {
                        if (!session) return;
                        setSessionTitle(title || session.title);
                        setSessionAction({ kind: "rename", target: session });
                      }}
                      turns={turns}
                      running={running}
                      streamText={displayed?.text ?? ""}
                      streamThinking={displayed?.thinking ?? ""}
                      showThinking={uiPreferences?.showThinking !== false}
                      activeResponse={displayed ?? {}}
                      toolLabel={displayed?.tool ?? ""}
                      error={error}
                      endOfChat={endOfChat}
                      activeDraft={activeDraft}
                      allFiles={files}
                      pinnedFiles={pinnedFiles}
                      onPinFile={pinFile}
                      onUnpinFile={unpinFile}
                      styles={writingStyles}
                      activeStyleId={activeStyleId}
                      stylePluginEnabled={pluginSlots.stylePluginEnabled}
                      pluginSlashCommands={pluginSlots.slashCommands}
                      onRunPluginCommand={(prompt) => void send(prompt)}
                      onChangeStyle={selectStyle}
                      onOpenStyles={() => setShowStyles(true)}
                      selectionReference={selectionReference}
                      composerInput={composerInput}
                      input={input}
                      modelSummary={modelSummary}
                      switchingModel={switchingModel}
                      draftEditMode={uiPreferences?.draftEditMode ?? "review"}
                      setDraftEditMode={(draftEditMode) => {
                        void window.draftOne.saveUiPreferences({ draftEditMode }).then(setUiPreferences).catch((cause) => setError(String(cause)));
                      }}
                      setInput={setInput}
                      openSource={openSource}
                      send={() => void send()}
                      setThinking={setThinking}
                      changeModel={changeModel}
                      openSettings={() => setSettingsPage("models")}
                      createSession={createSession}
                      clearSelection={() => setSelectionReference(null)}
                    />
                  </div>
                ) : (
                  <LibraryView
                    selectedArticle={selectedArticle}
                    articleText={articleText}
                    articleRevision={articleRevision}
                    articleSaveState={articleSaveState}
                    selectedCollection={selectedCollection}
                    reviewing={reviewing}
                    error={error}
                    showWordCount={uiPreferences?.showWordCount ?? true}
                    collectionCount={files.filter((file) => file.collection === selectedCollection).length}
                    isPinned={Boolean(selectedArticle && pinnedPaths.includes(selectedArticle.path))}
                    onTogglePin={togglePinFile}
                    onUpdateMeta={(patch) => void updateArticleMeta(patch)}
                    setArticleComposing={setArticleComposing}
                    updateArticleText={updateArticleText}
                    saveArticle={saveActiveArticle}
                    publish={publish}
                    continueWriting={continueWriting}
                    deleteSelected={deleteSelected}
                    setError={setError}
                    pasteImage={pasteImage}
                  />
                )}
              </main>
            </div>
          </>
        )}
        {quickSearch && (
          <div
            className="dialog-scrim quick-search-scrim"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setQuickSearch(false);
            }}
          >
            <section className="quick-search" role="dialog" aria-label={t("Quick search")}>
              <input
                autoFocus
                value={quickQuery}
                onChange={(event) => {
                  setQuickQuery(event.target.value);
                  setQuickIndex(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setQuickIndex((index) => Math.max(0, Math.min(index + 1, quickResults.length - 1)));
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setQuickIndex((index) => Math.max(index - 1, 0));
                  }
                  if (event.key === "Enter" && quickResults[quickIndex]) void openQuickResult(quickResults[quickIndex]);
                  if (event.key === "Escape") setQuickSearch(false);
                }}
                placeholder={t("Search materials, drafts and published files")}
              />
              {!quickResults.length && <div className="list-empty">{t("No matching files")}</div>}
              {quickResults.map((file, index) => (
                <button
                  className={index === quickIndex ? "selected" : ""}
                  key={file.path}
                  onMouseEnter={() => setQuickIndex(index)}
                  onClick={() => void openQuickResult(file)}
                >
                  <span>{file.title}</span>
                  <small>{file.path}</small>
                </button>
              ))}
            </section>
          </div>
        )}
        {sessionMenu && (
          <div
            className="file-context-menu session-context-menu"
            role="menu"
            style={{
              left: Math.min(sessionMenu.x, window.innerWidth - 210),
              top: Math.min(sessionMenu.y, window.innerHeight - 120),
            }}
          >
            {(["rename", "delete"] as const).map((kind) => (
              <button
                key={kind}
                role="menuitem"
                className={kind === "delete" ? "danger" : undefined}
                onClick={() => {
                  const target = sessionMenu.session;
                  setSessionMenu(null);
                  if (kind === "delete") {
                    void deleteSession(target);
                    return;
                  }
                  setSessionTitle(sessionMenu.session.title);
                  setSessionAction({ kind, target });
                }}
              >
                {t(kind === "rename" ? "Rename session" : "Delete")}
              </button>
            ))}
          </div>
        )}
        {sessionAction && (
          <div className="dialog-scrim">
            <form
              className="settings-dialog session-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={t("Rename session")}
              onSubmit={(event) => {
                event.preventDefault();
                void editSession();
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !sessionActionBusy) setSessionAction(null);
              }}
            >
              <h2>
                {t("Rename session")}
              </h2>
              <input
                className="text-field"
                autoFocus
                aria-label={t("Session name")}
                value={sessionTitle}
                onChange={(event) => setSessionTitle(event.target.value)}
              />
              {error && <p role="alert">{error}</p>}
              <div className="dialog-footer">
                <button
                  type="button"
                  className="subtle-button"
                  disabled={sessionActionBusy}
                  onClick={() => setSessionAction(null)}
                >
                  {t("Cancel")}
                </button>
                <button
                  className="primary-button"
                  disabled={sessionActionBusy || !sessionTitle.trim()}
                >
                  {t("Save")}
                </button>
              </div>
            </form>
          </div>
        )}
        {contextMenu && (
          <div
            className="file-context-menu"
            role="menu"
            aria-label={t("File actions")}
            style={{
              left: Math.min(contextMenu.x, window.innerWidth - 210),
              top: Math.min(contextMenu.y, window.innerHeight - (mode === "writing" ? 44 : 280)),
            }}
            onClick={() => setContextMenu(null)}
          >
            {mode === "library" && (
              <button role="menuitem" onClick={() => void newLibraryFile()}>
                <FilePlus2 size={15} />
                {t("New")}
              </button>
            )}
            {contextMenu.file && contextMenu.file.readOnly ? (
              <button role="menuitem" onClick={() => togglePinFile(contextMenu.file!.path)}>
                <Check size={15} />
                {t(pinnedPaths.includes(contextMenu.file.path) ? "Remove reference" : "Pin to context")}
              </button>
            ) : contextMenu.file && (
              <>
                {mode === "library" && (
                  <>
                    <div className="menu-divider" />
                    {contextMenu.file.collection !== "published" && (
                      <button role="menuitem" onClick={() => void moveFile(contextMenu.file!, "published")}>
                        <Check size={15} />
                        {t("Mark published")}
                      </button>
                    )}
                    <div className="menu-label">{t("Move to")}</div>
                    {(["library", "drafts", "published"] as const)
                      .filter((collection) => collection !== contextMenu.file!.collection)
                      .map((collection) => (
                        <button role="menuitem" key={collection} onClick={() => void moveFile(contextMenu.file!, collection)}>
                          <FolderOpen size={15} />
                          {t({ library: "Materials", drafts: "Drafts", published: "Published" }[collection])}
                        </button>
                      ))}
                    <div className="menu-divider" />
                  </>
                )}
                <button className="danger" role="menuitem" onClick={() => void deleteSelected(contextMenu.file!)}>
                  <Trash2 size={15} />
                  {t("Delete")}
                </button>
              </>
            )}
          </div>
        )}
        {showExport && activeDraft && pluginSlots.exporters.length > 0 && (
          <ExportDialog
            title={activeDraft.title}
            markdown={draftText}
            exporters={pluginSlots.exporters}
            onClose={() => setShowExport(false)}
            onExportFile={(name, content, format) => window.draftOne.exportFile(name, content, format)}
            onAdaptWithAgent={adaptWithAgent}
          />
        )}
        {showStyles && pluginSlots.stylePluginEnabled && (
          <StylePresetsDialog
            styles={writingStyles}
            activeStyleId={activeStyleId}
            libraryFiles={files}
            onSave={saveStyles}
            onClose={() => setShowStyles(false)}
          />
        )}
        {settingsPage && (
          <SettingsDialog
            initialPage={settingsPage}
            onPreferencesChange={setUiPreferences}
            onPluginsChange={pluginSlots.setPlugins}
            onClose={() => void closeSettings()}
          />
        )}
      </div>
    </LanguageContext.Provider>
  );
}

export default App;
