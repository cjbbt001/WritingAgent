import {
  BookOpen,
  Check,
  FilePlus2,
  FileText,
  FolderOpen,
  LibraryBig,
  MessageSquarePlus,
  PenLine,
  Search,
} from "lucide-react";
import type { AppMode, ChatSessionSummary, MarkdownFile } from "../shared/types";
import { FileTree } from "./FileTree";
import { useLanguage } from "./i18n";
function formatDate(value: number): string {
  const date = new Date(value);
  return `${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function RowDate({ value }: { value: number }) {
  const date = new Date(value);
  return <time dateTime={date.toISOString()} title={date.toLocaleString()} aria-hidden="true">{formatDate(value)}</time>;
}

interface Props {
  workspacePath: string;
  mode: AppMode;
  sessions: ChatSessionSummary[];
  selectedSessionId: string | undefined;
  activeDraftPath: string | undefined;
  files: MarkdownFile[];
  filteredFiles: MarkdownFile[];
  search: string;
  selectedCollection: MarkdownFile["collection"];
  selectedArticlePath: string | undefined;
  switchMode: (mode: AppMode) => void;
  createSession: () => void;
  createDraft: () => void;
  selectSession: (session: ChatSessionSummary) => void;
  selectDraft: (file: MarkdownFile) => void;
  selectCollection: (collection: MarkdownFile["collection"]) => void;
  selectArticle: (file: MarkdownFile) => void;
  setSearch: (search: string) => void;
  chooseWorkspace: () => void;
  setContextMenu: (menu: { x: number; y: number; file?: MarkdownFile }) => void;
  setSessionMenu: (menu: { x: number; y: number; session: ChatSessionSummary }) => void;
}

export function WorkspaceSidebar({
  workspacePath,
  mode,
  sessions,
  selectedSessionId,
  activeDraftPath,
  files,
  filteredFiles,
  search,
  selectedCollection,
  selectedArticlePath,
  switchMode,
  createSession,
  createDraft,
  selectSession,
  selectDraft,
  selectCollection,
  selectArticle,
  setSearch,
  chooseWorkspace,
  setContextMenu,
  setSessionMenu,
}: Props) {
  const t = useLanguage();
  return (
    <aside className="workspace-sidebar">
      <div className="sidebar-section-heading">
        <span className="sidebar-mode-label">{mode === "writing" ? t("Writing") : t("Library")}</span>
        <div className="mode-switch" role="group" aria-label={t("Workspace mode")}>
          <button
            className={`icon-button mode-button ${mode === "writing" ? "selected" : ""}`}
            title={t("Writing")}
            aria-label={t("Writing mode")}
            aria-pressed={mode === "writing"}
            onClick={() => void switchMode("writing")}
          >
            <PenLine size={17} />
          </button>
          <button
            className={`icon-button mode-button ${mode === "library" ? "selected" : ""}`}
            title={t("Library")}
            aria-label={t("Library mode")}
            aria-pressed={mode === "library"}
            onClick={() => void switchMode("library")}
          >
            <LibraryBig size={17} />
          </button>
        </div>
      </div>
      {mode === "writing" ? (
        <>
          <div className="sidebar-create-actions" role="group" aria-label={t("Create")}>
            <button className="sidebar-action" onClick={() => void createSession()}>
              <MessageSquarePlus size={16} />
              <span>{t("New session")}</span>
            </button>
            <button className="sidebar-action" onClick={() => void createDraft()}>
              <FilePlus2 size={16} />
              <span>{t("New draft")}</span>
            </button>
          </div>
          <section className="sidebar-group sessions-group" aria-label={t("Sessions")}>
            <div className="sidebar-section-label">{t("SESSIONS")}</div>
            <div className="sidebar-list">
              {sessions.map((item) => (
                <button
                  key={item.id}
                  className={`sidebar-row ${selectedSessionId === item.id ? "selected" : ""}`}
                  onClick={() => void selectSession(item)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setSessionMenu({ x: event.clientX, y: event.clientY, session: item });
                  }}
                >
                  <span>{item.title?.split("\n\n<writing-context>")[0] || t("New session")}</span>
                  <RowDate value={item.updatedAt} />
                </button>
              ))}
            </div>
          </section>
          <section className="sidebar-group drafts-group" aria-label={t("Drafts")}>
            <div className="sidebar-section-label">{t("DRAFTS")}</div>
            <div className="sidebar-list">
              {files
                .filter((file) => file.collection === "drafts")
                .map((file) => (
                  <button
                    key={file.path}
                    aria-pressed={activeDraftPath === file.path}
                    className={`sidebar-row draft-row ${activeDraftPath === file.path ? "selected" : ""}`}
                    onClick={() => void selectDraft(file)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setContextMenu({ x: event.clientX, y: event.clientY, file });
                    }}
                  >
                    <span>{file.title}</span>
                    <RowDate value={file.modifiedAt} />
                  </button>
                ))}
              {!files.some((file) => file.collection === "drafts") && (
                <div className="list-empty">{t("No drafts yet")}</div>
              )}
            </div>
          </section>
        </>
      ) : (
        <>
          <div className="collection-nav">
            {(["library", "drafts", "published"] as const).map((collection) => (
              <button
                key={collection}
                className={`collection-button ${selectedCollection === collection ? "selected" : ""}`}
                onClick={() => void selectCollection(collection)}
              >
                <span className="collection-name">
                  {collection === "library" ? (
                    <BookOpen size={16} />
                  ) : collection === "drafts" ? (
                    <FileText size={16} />
                  ) : (
                    <Check size={16} />
                  )}
                  {collection === "library" ? t("Materials") : collection === "drafts" ? t("Drafts") : t("Published")}
                </span>
                <span className="collection-count">
                  {files.filter((file) => file.collection === collection).length}
                </span>
              </button>
            ))}
          </div>
          <label className="library-search">
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("Search library")}
            />
            <kbd>Ctrl K</kbd>
          </label>
          <div
            className="file-list"
            onContextMenu={(event) => {
              event.preventDefault();
              setContextMenu({ x: event.clientX, y: event.clientY });
            }}
          >
            <FileTree
              files={filteredFiles}
              expanded={Boolean(search.trim())}
              renderFile={(file) => (
                <button
                  key={file.path}
                  className={`file-row ${selectedArticlePath === file.path ? "selected" : ""}`}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setContextMenu({ x: event.clientX, y: event.clientY, file });
                  }}
                  onClick={() => void selectArticle(file)}
                >
                  <FileText size={15} />
                  <span>
                    <strong>{file.title}</strong>
                  </span>
                  <RowDate value={file.modifiedAt} />
                </button>
              )}
            />
            {!filteredFiles.length && (
              <div className="list-empty">{search ? t("No matching notes") : t("No Markdown files yet")}</div>
            )}
          </div>
        </>
      )}
      <div className="sidebar-bottom">
        <button
          className="workspace-picker"
          title={workspacePath}
          aria-label={t("Choose workspace")}
          onClick={() => void chooseWorkspace()}
        >
          <FolderOpen size={16} />
          <span>{workspacePath.split(/[\\/]/).filter(Boolean).at(-1)}</span>
        </button>
      </div>
    </aside>
  );
}
