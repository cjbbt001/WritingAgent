import { useCallback, useEffect, useRef, useState } from "react";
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
  MarkdownFile,
  ModelSummary,
  PendingDraftEdit,
  DraftSelection,
  ThinkingLevel,
  UiPreferences,
  WorkspaceInfo,
} from "../shared/types";
import { LanguageContext, translate } from "./i18n";
import { SettingsDialog, type SettingsPage } from "./SettingsDialog";
import { documentBody, documentTitle, sameDocument, withTitle, type SaveState } from "./document";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { DraftPane } from "./DraftPane";
import { ChatPane } from "./ChatPane";
import { LibraryView } from "./LibraryView";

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

  const send = async () => {
    const text = input.trim();
    if (!text || running || sending.current || startingSession.current || reviewInFlight.current || switchingModel || composition.current.draft) return;
    if (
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
      if (selectionReference && (selectionReference.path !== liveDraft.current.file?.path || !sameDocument(await window.draftOne.readMarkdown(selectionReference.path), selectionReference.document))) {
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
      setInput("");
      setError("");
      loadingHistory.current = null;
      setTurns((items) => [...items, { id: crypto.randomUUID(), role: "user", text }]);
      setSelectionReference(null);
      const selection = selectionReference && { text: selectionReference.text, before: selectionReference.before, after: selectionReference.after };
      sending.current = false;
      await window.draftOne.sendMessage(current.id, text, selection || undefined, uiPreferences?.draftEditMode ?? "review", path, workspace?.path);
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
    } catch (cause) {
      setError(String(cause));
    }
  };

  function updateDraftText(text: string) {
    liveDraft.current.text = text;
    setDraftText(text);
    setSaveState(sameDocument(text, savedDraftText.current) ? "saved" : "dirty");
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
          if (accept && activeWorkspace) {
            const draft = liveDraft.current;
            const article = liveArticle.current;
            if (
              (draft.file?.path === edit.path &&
                (composition.current.draft || !sameDocument(draft.text, edit.originalContent))) ||
              (article.file?.path === edit.path && (composition.current.article || article.dirty))
            ) {
              throw new Error("The draft changed. Save your edits and ask the agent to regenerate the proposal.");
            }
          }
          const result = automatic
            ? await window.draftOne.reviewDraftEdit(edit.sessionId, edit.id, edit.revision ?? 0, index, accept, edit.workspacePath)
            : await window.draftOne.reviewDraftEdit(edit.sessionId, edit.id, edit.revision ?? 0, index, accept);
          setPendingEdits((current) => current.flatMap((item) =>
            item.id === edit.id ? (result.pending ? [result.pending] : []) : [item]));
          if (!result.saved || currentView.current.workspace?.path !== edit.workspacePath) return;
          const { file: saved, content } = result.saved;
          if (liveDraft.current.file?.path === edit.path) {
            savedDraftText.current = content;
            liveDraft.current = { file: saved, text: content };
            setActiveDraft(saved);
            setDraftText(content);
            setSelectionReference(null);
            setSaveState("saved");
          }
          if (liveArticle.current.file?.path === edit.path) {
            savedArticleText.current = content;
            liveArticle.current = { file: saved, text: content, dirty: false };
            setSelectedArticle(saved);
            setArticleText(content);
            setArticleDirty(false);
            setArticleSaveState("saved");
          }
          setFiles((items) => items.map((file) => (file.path === edit.path ? saved : file)));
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
      if (!current.file || !current.dirty) return;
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

  return (
    <LanguageContext.Provider value={uiPreferences?.language || "en"}>
      <div className="app-shell">
        <header className="titlebar" inert={settingsPage !== null}>
          {workspace && (
            <button
              className="icon-button"
              title={t(sidebarCollapsed ? "Show sidebar" : "Hide sidebar")}
              aria-pressed={!sidebarCollapsed}
              onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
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
              <nav className="activity-rail" aria-label={t("Workspace tools")}>
                <div className="rail-spacer" />
                <button className="rail-button" title={t("Settings")} onClick={() => setSettingsPage("general")}>
                  <Settings size={18} />
                </button>
              </nav>
              {!sidebarCollapsed && (
                <WorkspaceSidebar
                  workspacePath={workspace.path}
                  mode={mode}
                  sessions={sessions}
                  selectedSessionId={session?.id}
                  activeDraftPath={activeDraft?.path}
                  files={files}
                  filteredFiles={filteredFiles}
                  search={search}
                  selectedCollection={selectedCollection}
                  selectedArticlePath={selectedArticle?.path}
                  switchMode={switchMode}
                  createSession={createSession}
                  createDraft={createDraft}
                  selectSession={selectSession}
                  selectDraft={selectDraft}
                  selectCollection={selectCollection}
                  selectArticle={selectArticle}
                  setSearch={setSearch}
                  chooseWorkspace={chooseWorkspace}
                  setContextMenu={(menu) => { setSessionMenu(null); setContextMenu(menu); }}
                  setSessionMenu={(menu) => { setContextMenu(null); setSessionMenu(menu); }}
                />
              )}
              <main className={`main-view ${mode === "writing" ? "writing-view" : "library-view"}`}>
                {mode === "library" && (
                  <div className="view-toolbar">
                    <span className="pane-title">
                      {t({ library: "Materials", drafts: "Drafts", published: "Published" }[selectedCollection])}
                    </span>
                    <div className="toolbar-spacer" />
                    <button className="subtle-button" onClick={() => void newLibraryFile()}>
                      <FilePlus2 size={15} /> {t("New")}
                    </button>
                    <span className="file-count">
                      {filteredFiles.length} {t("notes")}
                    </span>
                  </div>
                )}
                {mode === "writing" ? (
                  <div className={`writing-columns ${showAgent ? "with-agent" : ""}`}>
                    <DraftPane
                      activeDraft={activeDraft}
                      draftText={draftText}
                      draftRevision={draftRevision}
                      saveState={saveState}
                      agentToggle={!showAgent && (
                        <button className="icon-button" title={t("Show Agent")} aria-label={t("Show Agent")} onClick={() => setShowAgent(true)}>
                          <PanelRightOpen size={17} />
                        </button>
                      )}
                      openDraftMenu={(x, y, file) => { setSessionMenu(null); setContextMenu({ x, y, file }); }}
                      showWordCount={uiPreferences?.showWordCount ?? true}
                      proposals={pendingEdits.filter(
                        (edit) => edit.workspacePath === workspace.path && edit.sessionId === session?.id,
                      )}
                      reviewing={reviewing}
                      saveActiveDraft={saveActiveDraft}
                      openDraft={openDraft}
                      createDraft={createDraft}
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
                      draftText={draftText}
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
                      send={send}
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
            {contextMenu.file && (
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
        {settingsPage && (
          <SettingsDialog
            initialPage={settingsPage}
            onPreferencesChange={setUiPreferences}
            onClose={() => void closeSettings()}
          />
        )}
      </div>
    </LanguageContext.Provider>
  );
}

export default App;
