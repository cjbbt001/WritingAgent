import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen, Check, ChevronDown, FilePlus2, FileText, FolderOpen, LibraryBig,
  LoaderCircle, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, PenLine,
  Search, Send, Settings, Square, Trash2, Save, RotateCcw,
} from "lucide-react";
import type { AgentEvent, AgentMessage, AppMode, ChatSessionSummary, MarkdownFile, ModelSummary, ThinkingLevel, WorkspaceInfo } from "../shared/types";
import { MarkdownEditor } from "./MarkdownEditor";
import { SettingsDialog } from "./SettingsDialog";
import ReactMarkdown from "react-markdown";

interface ChatTurn extends AgentMessage { id: string }

function asTurns(messages: AgentMessage[]): ChatTurn[] {
  return messages.map((message, index) => ({ ...message, text: message.role === "user" ? message.text.split("\n\n<writing-context>")[0].trim() : message.text, id: `${index}-${message.role}` }));
}

function formatDate(value: number): string {
  const date = new Date(value);
  return `${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function App() {
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [mode, setMode] = useState<AppMode>("writing");
  const [files, setFiles] = useState<MarkdownFile[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [session, setSession] = useState<ChatSessionSummary | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [streamText, setStreamText] = useState("");
  const [toolLabel, setToolLabel] = useState("");
  const [running, setRunning] = useState(false);
  const [input, setInput] = useState("");
  const [activeDraft, setActiveDraft] = useState<MarkdownFile | null>(null);
  const [draftText, setDraftText] = useState("");
  const [selectedCollection, setSelectedCollection] = useState<MarkdownFile["collection"]>("library");
  const [selectedArticle, setSelectedArticle] = useState<MarkdownFile | null>(null);
  const [articleText, setArticleText] = useState("");
  const [search, setSearch] = useState("");
  const [showAgent, setShowAgent] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [error, setError] = useState("");
  const endOfChat = useRef<HTMLDivElement>(null);
  const streamingText = useRef("");
  const sending = useRef(false);
  const savedDraftText = useRef("");
  const [draftRevision, setDraftRevision] = useState(0);
  const [modelSummary, setModelSummary] = useState<ModelSummary | null>(null);
  const [renameValue, setRenameValue] = useState<string | null>(null);
  const liveDraft = useRef({ file: activeDraft, text: draftText });
  liveDraft.current = { file: activeDraft, text: draftText };

  const refreshFiles = useCallback(async () => {
    try { setFiles(await window.writingAgent.listMarkdown()); }
    catch { setFiles([]); }
  }, []);

  const refreshSessions = useCallback(async () => {
    const result = await window.writingAgent.listSessions();
    setSessions(result);
    if (result.length && !session) setSession(result[0]);
  }, [session]);

  useEffect(() => {
    void window.writingAgent.getModelSummary().then(setModelSummary);
    void window.writingAgent.getWorkspace().then(async (current) => {
      setWorkspace(current);
      if (current) {
        const [nextFiles, nextSessions] = await Promise.all([window.writingAgent.listMarkdown(), window.writingAgent.listSessions()]);
        setFiles(nextFiles); setSessions(nextSessions);
        if (nextSessions.length) setSession(nextSessions[0]);
      }
    });
    return window.writingAgent.onWorkspaceChanged(() => { void refreshFiles(); });
  }, [refreshFiles]);

  useEffect(() => {
    if (!session) { setTurns([]); return; }
    if (sending.current) return;
    let active = true;
    void window.writingAgent.getMessages(session.id).then((messages) => { if (active) setTurns(asTurns(messages)); }).catch((cause) => setError(String(cause)));
    if (session.draftPath) {
      const linked = files.find((file) => file.path === session.draftPath);
      if (linked?.collection === "drafts") void openDraft(linked);
      else { setActiveDraft(null); setDraftText(""); }
    } else { setActiveDraft(null); setDraftText(""); }
    return () => { active = false; };
  }, [session?.id]);

  useEffect(() => {
    endOfChat.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns, streamText, toolLabel]);

  useEffect(() => window.writingAgent.onAgentEvent((event: AgentEvent) => {
    if (event.type === "text") { streamingText.current += event.text; setStreamText(streamingText.current); }
    if (event.type === "tool-start") setToolLabel(event.toolName === "search_library" ? "Searching the library" : event.toolName.replaceAll("_", " "));
    if (event.type === "tool-end") { setToolLabel(""); if (event.error) setError(event.error); }
    if (event.type === "error") setError(event.message);
    if (event.type === "draft-created") {
      void refreshFiles().then(async () => {
        const file = (await window.writingAgent.listMarkdown()).find((item) => item.path === event.path);
        if (file) void openDraft(file);
      });
    }
    if (event.type === "done") {
      setRunning(false); setToolLabel("");
      const completedText = streamingText.current;
      streamingText.current = "";
      setStreamText("");
      if (completedText) setTurns((current) => [...current, { id: crypto.randomUUID(), role: "assistant", text: completedText }]);
      sending.current = false;
      void refreshSessions(); void refreshFiles();
    }
  }), [refreshFiles, refreshSessions]);

  useEffect(() => {
    if (!activeDraft || draftText === savedDraftText.current) return;
    const filePath = activeDraft.path;
    const expected = savedDraftText.current;
    setSaveState("saving");
    const timeout = window.setTimeout(() => {
      void window.writingAgent.saveDraft(filePath, draftText, expected).then(() => {
        savedDraftText.current = draftText; setSaveState("saved");
      }).catch((cause) => { setSaveState("error"); setError(cause instanceof Error ? cause.message : "Could not save draft."); });
    }, 450);
    return () => window.clearTimeout(timeout);
  }, [activeDraft?.path, draftText]);

  const openDraft = async (file: MarkdownFile) => {
    try {
      if (liveDraft.current.file?.path !== file.path) await flushDraft();
      const content = await window.writingAgent.readMarkdown(file.path);
      savedDraftText.current = content;
      setActiveDraft(file); setDraftText(content); setSaveState("saved"); setError(""); setDraftRevision((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open this draft."); }
  };

  useEffect(() => {
    const current = liveDraft.current;
    if (!current.file) return;
    let active = true;
    void window.writingAgent.readMarkdown(current.file.path).then((content) => {
      if (!active || liveDraft.current.file?.path !== current.file?.path || content === savedDraftText.current) return;
      if (liveDraft.current.text !== savedDraftText.current) {
        setError("This draft changed outside the editor. Reload it before saving."); setSaveState("error");
        return;
      }
      savedDraftText.current = content; setDraftText(content); setDraftRevision((value) => value + 1);
    }).catch(() => {
      if (active) { setActiveDraft(null); setDraftText(""); setError("The open draft was moved or deleted outside the editor."); }
    });
    return () => { active = false; };
  }, [files]);

  useEffect(() => {
    if (!selectedArticle) return;
    let active = true;
    void window.writingAgent.readMarkdown(selectedArticle.path).then((text) => { if (active) setArticleText(text); }).catch(() => { if (active) { setSelectedArticle(null); setArticleText(""); } });
    return () => { active = false; };
  }, [files, selectedArticle?.path]);

  const createDraft = async () => {
    if (sending.current) return;
    try { await flushDraft(); }
    catch (cause) { setError(String(cause)); return; }
    const file = await window.writingAgent.createDraft("Untitled");
    await openDraft(file); setMode("writing");
    if (session) await window.writingAgent.attachDraft(session.id, file.path);
    await refreshFiles();
  };

  const createSession = async () => {
    if (sending.current) return;
    try { await flushDraft(); }
    catch (cause) { setError(String(cause)); return; }
    const created = await window.writingAgent.createSession();
    setSession(created); setTurns([]); setStreamText(""); setError(""); setActiveDraft(null); setDraftText("");
    setSessions((current) => [created, ...current]);
  };

  const selectSession = async (value: ChatSessionSummary) => {
    if (sending.current) return;
    try { await flushDraft(); setSession(value); setStreamText(""); setError(""); }
    catch (cause) { setError(String(cause)); }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending.current) return;
    sending.current = true;
    setRunning(true);
    try {
    let current = session;
    if (!current) current = await window.writingAgent.createSession();
    if (activeDraft) {
      await window.writingAgent.saveDraft(activeDraft.path, draftText, savedDraftText.current);
      savedDraftText.current = draftText;
      await window.writingAgent.attachDraft(current.id, activeDraft.path);
    }
    if (!session) { setSession(current); setSessions((items) => [current!, ...items]); }
    setInput(""); setError(""); setRunning(true); setToolLabel(""); streamingText.current = ""; setStreamText("");
    setTurns((items) => [...items, { id: crypto.randomUUID(), role: "user", text }]);
    await window.writingAgent.sendMessage(current.id, text);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The agent could not start."); setRunning(false); sending.current = false; }
  };

  const selectArticle = async (file: MarkdownFile) => {
    try { setSelectedArticle(file); setArticleText(await window.writingAgent.readMarkdown(file.path)); }
    catch (cause) { setError(String(cause)); }
  };

  const openSource = async (href: string) => {
    try {
      const url = new URL(href, `https://library.local/library/${activeDraft?.path || "drafts/Untitled.md"}`);
      if (url.origin !== "https://library.local" || !url.pathname.startsWith("/library/")) return;
      const sourcePath = decodeURIComponent(url.pathname.slice("/library/".length));
      const file = files.find((item) => item.path === sourcePath);
      if (!file) { setError("This source file was moved or no longer exists."); return; }
      setSelectedCollection(file.collection); setMode("library"); await selectArticle(file);
    } catch { setError("Could not open the source link."); }
  };

  const publish = async (fileToPublish: MarkdownFile) => {
    if (fileToPublish.collection !== "drafts") return;
    try {
      if (activeDraft?.path === fileToPublish.path) await window.writingAgent.saveDraft(fileToPublish.path, draftText);
      const published = await window.writingAgent.publishDraft(fileToPublish.path);
      if (session?.draftPath === fileToPublish.path) await window.writingAgent.attachDraft(session.id, null);
      if (activeDraft?.path === fileToPublish.path) { setActiveDraft(null); setDraftText(""); }
      setSelectedCollection("published");
      await refreshFiles(); await selectArticle(published);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not publish draft."); }
  };

  const deleteSelected = async () => {
    if (!selectedArticle) return;
    const file = selectedArticle;
    if (!window.confirm(`Delete "${file.title}"? This cannot be undone.`)) return;
    try {
      await window.writingAgent.deleteMarkdown(file.path);
      if (file.collection === "drafts" && session?.draftPath === file.path) await window.writingAgent.attachDraft(session.id, null);
      setSelectedArticle(null); setArticleText(""); setActiveDraft((draft) => draft?.path === file.path ? null : draft);
      await refreshFiles();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete this file."); }
  };

  const renameSelected = async () => {
    if (!selectedArticle || !renameValue?.trim()) return;
    const previousPath = selectedArticle.path;
    try {
      const renamed = await window.writingAgent.renameMarkdown(previousPath, renameValue);
      setRenameValue(null); setSelectedArticle(renamed);
      if (activeDraft?.path === previousPath) await openDraft(renamed);
      await refreshFiles(); await refreshSessions();
    } catch (cause) { setError(String(cause)); }
  };

  const setThinking = async (level: ThinkingLevel) => {
    try {
      await window.writingAgent.setThinkingLevel(level);
      setModelSummary((current) => current ? { ...current, thinkingLevel: level } : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update thinking level."); }
  };

  const changeModel = async (model: string) => {
    if (!model || model === modelSummary?.model) return;
    try {
      await window.writingAgent.setModel(model, session?.id || null);
      setModelSummary((current) => current ? { ...current, model } : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not change model."); }
  };

  const closeSettings = async () => {
    setShowSettings(false);
    const nextModel = await window.writingAgent.getModelSummary();
    if (modelSummary && nextModel.model !== modelSummary.model) {
      await window.writingAgent.setModel(nextModel.model, session?.id || null);
    }
    setModelSummary(nextModel);
  };

  const saveActiveDraft = async () => {
    if (!activeDraft) return;
    setSaveState("saving");
    try { await window.writingAgent.saveDraft(activeDraft.path, draftText, savedDraftText.current); savedDraftText.current = draftText; setSaveState("saved"); await refreshFiles(); }
    catch (cause) { setSaveState("error"); setError(String(cause)); }
  };

  async function flushDraft() {
    const current = liveDraft.current;
    if (!current.file || current.text === savedDraftText.current) return;
    await window.writingAgent.saveDraft(current.file.path, current.text, savedDraftText.current);
    savedDraftText.current = current.text;
    setSaveState("saved");
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void saveActiveDraft(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [activeDraft, draftText]);

  const chooseWorkspace = async () => {
    if (sending.current) return;
    try { await flushDraft(); }
    catch (cause) { setError(String(cause)); return; }
    const chosen = await window.writingAgent.chooseWorkspace();
    if (!chosen) return;
    setWorkspace(chosen); setActiveDraft(null); setSelectedArticle(null); setSession(null); setTurns([]);
    const [nextFiles, nextSessions] = await Promise.all([window.writingAgent.listMarkdown(), window.writingAgent.listSessions()]);
    setFiles(nextFiles); setSessions(nextSessions); if (nextSessions.length) setSession(nextSessions[0]);
  };

  const [filteredFiles, setFilteredFiles] = useState<MarkdownFile[]>([]);

  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => {
      void window.writingAgent.searchMarkdown(search, selectedCollection).then((results) => {
        if (active) setFilteredFiles(results);
      }).catch(() => { if (active) setFilteredFiles([]); });
    }, 120);
    return () => { active = false; window.clearTimeout(timeout); };
  }, [files, selectedCollection, search, workspace?.path]);

  return <div className="app-shell">
    <header className="titlebar"><div className="app-mark"><PenLine size={17} /></div><span className="app-name">Writing Agent</span></header>
    {!workspace ? <main className="setup-screen"><div className="setup-icon"><BookOpen size={22} /></div><h1>Start with a library</h1><p>Choose a folder for your Markdown library and drafts.</p><button className="primary-button setup-button" onClick={() => void chooseWorkspace()}><FolderOpen size={15} /> Choose workspace folder</button></main> : <>
      <div className="workspace-layout">
        <nav className="activity-rail" aria-label="Workspace tools">
          <div className="rail-spacer" />
          <button className="rail-button" title="Model settings" onClick={() => setShowSettings(true)}><Settings size={18} /></button>
        </nav>
        {!sidebarCollapsed && <aside className="workspace-sidebar">
          <div className="sidebar-section-heading">
            <span className="sidebar-mode-label">{mode === "writing" ? "Writing" : "Library"}</span>
            <div className="mode-switch" role="group" aria-label="Workspace mode">
              <button className={`icon-button mode-button ${mode === "writing" ? "selected" : ""}`} title="Writing" aria-label="Writing mode" aria-pressed={mode === "writing"} onClick={() => setMode("writing")}><PenLine size={17} /></button>
              <button className={`icon-button mode-button ${mode === "library" ? "selected" : ""}`} title="Library" aria-label="Library mode" aria-pressed={mode === "library"} onClick={() => setMode("library")}><LibraryBig size={17} /></button>
            </div>
          </div>
          {mode === "writing" ? <><button className="sidebar-action" onClick={() => void createSession()}><MessageSquarePlus size={16} /><span>New session</span></button><button className="sidebar-action" onClick={() => void createDraft()}><FilePlus2 size={16} /><span>New draft</span></button><div className="sidebar-section-label">SESSIONS</div><div className="sidebar-list">{sessions.map((item) => <button key={item.id} className={`sidebar-row ${session?.id === item.id ? "selected" : ""}`} onClick={() => void selectSession(item)}><span>{item.title?.split("\n\n<writing-context>")[0] || "New session"}</span><time>{formatDate(item.updatedAt)}</time></button>)}</div></> : <><div className="library-location-row"><div className="library-location">{workspace.libraryPath}</div><button className="icon-button small" title="Refresh library" onClick={() => void refreshFiles()}><LoaderCircle size={16} /></button></div><div className="collection-nav">{(["library", "drafts", "published"] as const).map((collection) => <button key={collection} className={`collection-button ${selectedCollection === collection ? "selected" : ""}`} onClick={() => { setSelectedCollection(collection); setSearch(""); setSelectedArticle(null); setArticleText(""); }}><span className="collection-name">{collection === "library" ? <BookOpen size={16} /> : collection === "drafts" ? <FileText size={16} /> : <Check size={16} />}{collection === "library" ? "Materials" : collection === "drafts" ? "Drafts" : "Published"}</span><span className="collection-count">{files.filter((file) => file.collection === collection).length}</span></button>)}</div><label className="library-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search library" /><kbd>Ctrl K</kbd></label><div className="file-list">{filteredFiles.map((file) => <button key={file.path} className={`file-row ${selectedArticle?.path === file.path ? "selected" : ""}`} onClick={() => void selectArticle(file)}><FileText size={15} /><span><strong>{file.title}</strong><small>{file.excerpt || file.path}</small></span></button>)}{!filteredFiles.length && <div className="list-empty">{search ? "No matching notes" : "No Markdown files yet"}</div>}</div></>}
        </aside>}
        <main className={`main-view ${mode === "writing" ? "writing-view" : "library-view"}`}>
          <div className="view-toolbar"><button className="icon-button" title={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"} onClick={() => setSidebarCollapsed(!sidebarCollapsed)}>{sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button><div className="breadcrumb"><span>{mode === "writing" ? "Writing" : "Library"}</span><span className="crumb-divider">/</span><strong>{mode === "writing" ? session?.title?.split("\n\n<writing-context>")[0] || "New session" : selectedArticle?.title || (selectedCollection === "library" ? "Materials" : selectedCollection)}</strong></div><div className="toolbar-spacer" />{mode === "writing" ? <button className={`icon-button agent-toggle ${showAgent ? "selected" : ""}`} title={showAgent ? "Hide Agent" : "Show Agent"} aria-label={showAgent ? "Hide Agent" : "Show Agent"} aria-pressed={showAgent} onClick={() => setShowAgent(!showAgent)}>{showAgent ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}</button> : <><button className="subtle-button" onClick={() => void createDraft()}><FilePlus2 size={15} /> New draft</button><span className="file-count">{filteredFiles.length} notes</span></>}</div>
          {mode === "writing" ? <div className={`writing-columns ${showAgent ? "with-agent" : ""}`}>
            <section className="draft-pane"><div className="pane-header"><div className="pane-title"><FileText size={16} /><span>{activeDraft?.title || "Draft"}</span></div><div className="pane-actions"><span className={`save-indicator ${saveState}`}>{saveState === "saving" ? "Saving" : saveState === "error" ? "Not saved" : "Saved"}</span>{activeDraft && saveState === "error" && <button className="icon-button" title="Reload draft from disk" onClick={() => void openDraft(activeDraft)}><RotateCcw size={16} /></button>}{activeDraft && <button className="icon-button" title="Save draft (Ctrl+S)" onClick={() => void saveActiveDraft()}><Save size={16} /></button>}</div></div>{activeDraft ? <MarkdownEditor key={`${activeDraft.path}-${draftRevision}`} value={draftText} onChange={setDraftText} /> : <div className="editor-empty"><FilePlus2 size={19} /><span>Create a draft to start writing</span><button className="subtle-button" onClick={() => void createDraft()}>New draft</button></div>}</section>
            <section className="chat-pane" hidden={!showAgent} aria-label="Writing Agent conversation"><div className="agent-pane-header"><span>Writing Agent</span>{running && <span className="agent-running">Working</span>}</div><div className="conversation-scroll">
              {!turns.length && !running ? <div className="conversation-empty"><span className="empty-glyph"><PenLine size={19} /></span><h1>What are you working on?</h1><p>Ask about an idea, or have the agent find material from your library.</p><div className="prompt-suggestions"><button onClick={() => setInput("Search my library for notes related to ")}>Search the library</button><button onClick={() => setInput("Help me outline a draft about ")}>Shape an outline</button></div></div> : <div className="turn-list">{turns.map((turn) => <article key={turn.id} className={`turn ${turn.role}`}><div className="turn-role">{turn.role === "user" ? "You" : "Writing Agent"}</div><div className="turn-content"><ReactMarkdown skipHtml components={{ a: ({ href, children }) => <a href={href} onClick={(event) => { event.preventDefault(); if (href) void openSource(href); }}>{children}</a> }}>{turn.text}</ReactMarkdown></div></article>)}{(running || streamText) && <article className="turn assistant"><div className="turn-role">Writing Agent</div>{toolLabel && <div className="tool-activity"><span className="activity-dot" />{toolLabel}</div>}<div className="turn-content"><ReactMarkdown skipHtml>{streamText}</ReactMarkdown><span className="stream-caret" /></div></article>}{error && <div className="inline-error">{error}</div>}<div ref={endOfChat} /></div>}
            </div><div className="composer-wrap"><div className="composer-workspace"><button title={workspace.path} disabled={running} onClick={() => void chooseWorkspace()}><FolderOpen size={16} /><span>{workspace.path.split(/[\\/]/).filter(Boolean).at(-1)}</span><ChevronDown size={13} /></button></div><div className="composer"><textarea rows={1} value={input} onChange={(event) => { setInput(event.target.value); event.currentTarget.style.height = "auto"; event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 180)}px`; }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder="Message Writing Agent" aria-label="Message Writing Agent" /><div className="composer-footer"><div className="composer-controls"><span className="composer-hint">{activeDraft ? activeDraft.title : ""}</span></div><div className="composer-actions">{!running && <><label className="composer-select-wrap" title="Select model"><select className="composer-select model-select" aria-label="Model" value={modelSummary?.model || "deepseek-flash"} onChange={(event) => { if (event.target.value === "__configure__") setShowSettings(true); else void changeModel(event.target.value); }}>{[...new Set([modelSummary?.model || "deepseek-flash", ...(modelSummary?.availableModels || [])])].map((id) => <option key={id} value={id}>{id}</option>)}<option value="__configure__">Configure model ID…</option></select></label><label className="composer-select-wrap" title="Thinking strength"><select className="composer-select thinking-select" aria-label="Thinking strength" value={modelSummary?.thinkingLevel || "medium"} onChange={(event) => void setThinking(event.target.value as ThinkingLevel)}><option value="off">Off</option><option value="minimal">Minimal</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="xhigh">Extra high</option><option value="max">Max</option></select></label></>}{running ? <button className="send-button stop" title="Stop response" onClick={() => void window.writingAgent.stopAgent()}><Square size={14} fill="currentColor" /></button> : <button className="send-button" title="Send message" disabled={!input.trim()} onClick={() => void send()}><Send size={16} /></button>}</div></div></div></div></section>
          </div> : <div className="library-content"><div className="article-header"><div><div className="article-kicker">{selectedArticle ? selectedCollection === "library" ? "MATERIAL" : selectedCollection.toUpperCase() : "MARKDOWN LIBRARY"}</div><h1>{selectedArticle?.title || "Select a note"}</h1></div>{selectedArticle && <div className="article-actions"><span>{selectedArticle.path}</span>{selectedArticle.collection === "drafts" && <button className="subtle-button" onClick={() => void publish(selectedArticle)}><Check size={15} /> Mark published</button>}{selectedArticle.collection === "drafts" && <button className="subtle-button" onClick={() => { setMode("writing"); void openDraft(selectedArticle); }}><PenLine size={15} /> Continue writing</button>}<button className="subtle-button" onClick={() => { setRenameValue(selectedArticle.name.replace(/\.md$/i, "")); setError(""); }}>Rename</button><button className="icon-button delete-button" title="Delete Markdown file" onClick={() => void deleteSelected()}><Trash2 size={16} /></button></div>}</div>{error && mode === "library" && <div className="library-error">{error}</div>}{selectedArticle ? <div className="article-body"><MarkdownEditor key={selectedArticle.path} value={articleText.replace(/^#\s+.+(?:\r?\n|$)/, "").trimStart()} onChange={() => undefined} readOnly /></div> : <div className="library-welcome"><div className="library-welcome-title"><BookOpen size={18} />{files.filter((file) => file.collection === selectedCollection).length} notes</div><p>{selectedCollection === "library" ? "Your Markdown materials are ready when you are." : selectedCollection === "drafts" ? "Drafts created in Writing appear here." : "Published writing is collected here."}</p></div>}</div>}
        </main>
      </div>
    </>}
    {renameValue !== null && <div className="dialog-scrim"><form className="settings-dialog" role="dialog" aria-label="Rename Markdown file" onSubmit={(event) => { event.preventDefault(); void renameSelected(); }}><h2>Rename file</h2><input className="text-field" aria-label="File name" autoFocus value={renameValue} onChange={(event) => setRenameValue(event.target.value)} /><div className="dialog-footer"><span className="settings-status">{error}</span><button type="button" className="subtle-button" onClick={() => setRenameValue(null)}>Cancel</button><button type="submit" className="primary-button">Rename</button></div></form></div>}
    {showSettings && <SettingsDialog onClose={() => void closeSettings()} />}
  </div>;
}

export default App;
