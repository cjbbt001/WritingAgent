import {
  BookOpen,
  Check,
  FilePlus2,
  FileText,
  FolderOpen,
  MessageSquarePlus,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import type { AppMode, ChatSessionSummary, LibrarySort, MarkdownFile, WritingStyle } from "../shared/types";
import type { StudioFilter } from "./plugins/studio-kanban/StudioView";
import { FileTree } from "./FileTree";
import { formatCompactCount } from "./document";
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
  studioEnabled?: boolean;
  stylePluginEnabled?: boolean;
  studioFilter: StudioFilter;
  setStudioFilter: (filter: StudioFilter) => void;
  styles: WritingStyle[];
  activeStyleId: string | null;
  onSelectStyle: (styleId: string | null) => void;
  onOpenStyles: () => void;
  sessions: ChatSessionSummary[];
  selectedSessionId: string | undefined;
  activeDraftPath: string | undefined;
  files: MarkdownFile[];
  filteredFiles: MarkdownFile[];
  search: string;
  selectedCollection: MarkdownFile["collection"];
  selectedTag: string;
  availableTags: string[];
  librarySort: LibrarySort;
  selectedArticlePath: string | undefined;
  switchMode: (mode: AppMode) => void;
  createSession: () => void;
  createDraft: () => void;
  selectSession: (session: ChatSessionSummary) => void;
  selectDraft: (file: MarkdownFile) => void;
  selectCollection: (collection: MarkdownFile["collection"]) => void;
  selectTag: (tag: string) => void;
  setLibrarySort: (sort: LibrarySort) => void;
  selectArticle: (file: MarkdownFile) => void;
  setSearch: (search: string) => void;
  chooseWorkspace: () => void;
  openSettings: () => void;
  setContextMenu: (menu: { x: number; y: number; file?: MarkdownFile }) => void;
  setSessionMenu: (menu: { x: number; y: number; session: ChatSessionSummary }) => void;
}

export function WorkspaceSidebar({
  workspacePath,
  mode,
  studioEnabled = true,
  stylePluginEnabled = true,
  studioFilter,
  setStudioFilter,
  styles,
  activeStyleId,
  onSelectStyle,
  onOpenStyles,
  sessions,
  selectedSessionId,
  activeDraftPath,
  files,
  filteredFiles,
  search,
  selectedCollection,
  selectedTag,
  availableTags,
  librarySort,
  selectedArticlePath,
  switchMode,
  createSession,
  createDraft,
  selectSession,
  selectDraft,
  selectCollection,
  selectTag,
  setLibrarySort,
  selectArticle,
  setSearch,
  chooseWorkspace,
  openSettings,
  setContextMenu,
  setSessionMenu,
}: Props) {
  const t = useLanguage();
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const weekCount = files.filter((file) => file.modifiedAt >= weekAgo).length;
  const reviewCount = files.filter(
    (file) => file.collection === "drafts" && (file.stage === "review" || file.stage === "ready"),
  ).length;
  const materialCount = files.filter((file) => file.collection === "library").length;

  return (
    <aside className="workspace-sidebar">
      <div className="sidebar-section-heading">
        <span className="sidebar-mode-label sr-only">
          {mode === "studio" ? t("Studio") : mode === "writing" ? t("Writing") : t("Library")}
        </span>
        <div className="mode-segmented" role="group" aria-label={t("Workspace mode")}>
          {studioEnabled && (
            <button
              type="button"
              className={`segment-button ${mode === "studio" ? "selected" : ""}`}
              aria-label={t("Studio mode")}
              aria-pressed={mode === "studio"}
              onClick={() => void switchMode("studio")}
            >
              {t("Studio")}
            </button>
          )}
          <button
            type="button"
            className={`segment-button ${mode === "writing" ? "selected" : ""}`}
            aria-label={t("Writing mode")}
            aria-pressed={mode === "writing"}
            onClick={() => void switchMode("writing")}
          >
            {t("Writing")}
          </button>
          <button
            type="button"
            className={`segment-button ${mode === "library" ? "selected" : ""}`}
            aria-label={t("Library mode")}
            aria-pressed={mode === "library"}
            onClick={() => void switchMode("library")}
          >
            {t("Library")}
          </button>
        </div>
      </div>

      {mode === "studio" ? (
        <>
          <div className="sidebar-section-label">{t("Views")}</div>
          <div className="collection-nav">
            {([
              ["all", t("All documents"), files.length],
              ["week", t("Active this week"), weekCount],
              ["review", t("Review & Ready"), reviewCount],
              ["materials", t("Materials"), materialCount],
            ] as const).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                className={`collection-button ${studioFilter === key ? "selected" : ""}`}
                onClick={() => setStudioFilter(key)}
              >
                <span className="collection-name">{label}</span>
                <span className="collection-count">{count}</span>
              </button>
            ))}
          </div>
          {stylePluginEnabled && (
            <>
              <div className="sidebar-section-label">{t("Writing styles")}</div>
              <div className="sidebar-list">
                {styles.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    className={`sidebar-row ${activeStyleId === style.id ? "selected" : ""}`}
                    onClick={() => onSelectStyle(activeStyleId === style.id ? null : style.id)}
                  >
                    <span>{style.name}</span>
                    {style.platform && <em className="sidebar-row-meta" aria-hidden="true">{style.platform.split(/[·\s]/)[0]}</em>}
                  </button>
                ))}
                <button type="button" className="sidebar-row muted-action" onClick={onOpenStyles}>
                  <span>+ {t("Style presets")}</span>
                </button>
              </div>
            </>
          )}
        </>
      ) : mode === "writing" ? (
        <>
          <div className="sidebar-create-actions" role="group" aria-label={t("Create")}>
            <button className="sidebar-action" onClick={() => void createSession()}>
              <MessageSquarePlus size={14} />
              <span>{t("New session")}</span>
            </button>
            <button className="sidebar-action" onClick={() => void createDraft()}>
              <FilePlus2 size={14} />
              <span>{t("New draft")}</span>
            </button>
          </div>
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
                    data-stage={file.stage || "drafting"}
                    onClick={() => void selectDraft(file)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setContextMenu({ x: event.clientX, y: event.clientY, file });
                    }}
                  >
                    <i className={`stage-dot stage-${file.stage || "drafting"}`} aria-hidden="true" />
                    <span>{file.title}</span>
                    {typeof file.wordCount === "number" && file.wordCount > 0 && (
                      <em className="sidebar-word-count" aria-hidden="true">{formatCompactCount(file.wordCount)}</em>
                    )}
                    <RowDate value={file.modifiedAt} />
                  </button>
                ))}
              {!files.some((file) => file.collection === "drafts") && (
                <div className="list-empty">{t("No drafts yet")}</div>
              )}
            </div>
          </section>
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
                    <BookOpen size={15} />
                  ) : collection === "drafts" ? (
                    <FileText size={15} />
                  ) : (
                    <Check size={15} />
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
            <Search size={14} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("Search library")}
            />
          </label>
          <div className="library-filters-row">
            <div className="library-tag-pills">
              {availableTags.length > 0 && (
                <>
                  <button
                    type="button"
                    className={`tag-filter-pill ${!selectedTag ? "selected" : ""}`}
                    onClick={() => selectTag("")}
                  >
                    {t("All")}
                  </button>
                  {availableTags.slice(0, 6).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={`tag-filter-pill ${selectedTag === tag ? "selected" : ""}`}
                      onClick={() => selectTag(selectedTag === tag ? "" : tag)}
                    >
                      #{tag}
                    </button>
                  ))}
                </>
              )}
            </div>
            <select
              className="library-sort-select"
              aria-label={t("Sort")}
              value={librarySort}
              onChange={(event) => setLibrarySort(event.target.value as LibrarySort)}
            >
              <option value="modified">{t("Recently modified")}</option>
              <option value="title">{t("Title")}</option>
              <option value="words">{t("Word count sort")}</option>
            </select>
          </div>
          <div
            className="file-list"
            onContextMenu={(event) => {
              event.preventDefault();
              setContextMenu({ x: event.clientX, y: event.clientY });
            }}
          >
            <FileTree
              files={filteredFiles}
              expanded={Boolean(search.trim() || selectedTag)}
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
                  <FileText size={14} />
                  <span>
                    <strong>{file.title}</strong>
                    {search.trim() && file.matchSnippet && (
                      <em className="file-match-snippet">{file.matchSnippet}</em>
                    )}
                  </span>
                  <RowDate value={file.modifiedAt} />
                </button>
              )}
            />
            {!filteredFiles.length && (
              <div className="list-empty">{search || selectedTag ? t("No matching notes") : t("No Markdown files yet")}</div>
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
          <FolderOpen size={15} />
          <span>{workspacePath.split(/[\\/]/).filter(Boolean).at(-1)}</span>
        </button>
        <button
          type="button"
          className="icon-button sidebar-settings-button"
          title={t("Settings")}
          aria-label={t("Settings")}
          onClick={openSettings}
        >
          <Settings size={15} />
        </button>
      </div>
    </aside>
  );
}
