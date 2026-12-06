import {
  Check,
  Circle,
  CircleAlert,
  FilePlus2,
  FileText,
  History,
  ListTree,
  LoaderCircle,
  Plus,
  RotateCcw,
  Share,
  X,
} from "lucide-react";
import { diffLines } from "diff";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PluginSelectionAction } from "../shared/plugin-types";
import type {
  DocumentMeta,
  DocumentSnapshot,
  DocumentSnapshotSummary,
  DraftSelection,
  DraftStage,
  MarkdownFile,
  PendingDraftEdit,
  SnapshotReason,
  StyleFeedbackInput,
} from "../shared/types";
import { relocateDraftChanges } from "../shared/draft-changes";
import { extractOutline, parseFrontmatter } from "../shared/frontmatter";
import { useLanguage } from "./i18n";
import { MarkdownEditor } from "./MarkdownEditor";
import {
  documentWithoutFrontmatter,
  readingMinutes,
  replaceBodyPreservingFrontmatter,
  wordCount,
  type SaveState,
} from "./document";

interface Props {
  activeDraft: MarkdownFile | null;
  draftText: string;
  draftRevision: number;
  saveState: SaveState;
  agentToggle: ReactNode;
  openDraftMenu: (x: number, y: number, file: MarkdownFile) => void;
  showWordCount: boolean;
  canExport?: boolean;
  proposals: PendingDraftEdit[];
  reviewing: string | null;
  saveActiveDraft: () => void;
  openDraft: (file: MarkdownFile) => void;
  createDraft: () => void;
  onUpdateMeta: (patch: Partial<DocumentMeta>) => void;
  onOpenExport: () => void;
  onPublishDraft: (file: MarkdownFile) => void;
  onRestoreSnapshot?: (snapshotId: string) => Promise<void>;
  activeSelection?: DraftSelection | null;
  selectionActions?: PluginSelectionAction[];
  running?: boolean;
  onRunSelectionAction?: (action: PluginSelectionAction, selection: DraftSelection) => void;
  forbiddenWords?: string[];
  activeStyleName?: string | null;
  styleFeedback?: StyleFeedbackInput | null;
  onRememberStyleFeedback?: () => Promise<string | void>;
  onDismissStyleFeedback?: () => void;
  resolvePendingEdit: (edit: PendingDraftEdit, index: number | null, accept: boolean) => void;
  setSelectedText: (selection: DraftSelection | null) => void;
  setDraftComposing: (composing: boolean) => void;
  setError: (error: string) => void;
  pasteImage: (file: File, path?: string) => Promise<string>;
  updateDraftText: (text: string) => void;
}

export function DraftPane({
  activeDraft,
  draftText,
  draftRevision,
  saveState,
  agentToggle,
  openDraftMenu,
  showWordCount,
  canExport = true,
  proposals,
  reviewing,
  saveActiveDraft,
  openDraft,
  createDraft,
  onUpdateMeta,
  onOpenExport,
  onPublishDraft,
  onRestoreSnapshot,
  activeSelection = null,
  selectionActions = [],
  running = false,
  onRunSelectionAction,
  forbiddenWords,
  activeStyleName,
  styleFeedback,
  onRememberStyleFeedback,
  onDismissStyleFeedback,
  resolvePendingEdit,
  setSelectedText,
  setDraftComposing,
  setError,
  pasteImage,
  updateDraftText,
}: Props) {
  const t = useLanguage();
  const [proposalId, setProposalId] = useState("");
  const [showOutline, setShowOutline] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [snapshots, setSnapshots] = useState<DocumentSnapshotSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState("");
  const [selectedSnapshot, setSelectedSnapshot] = useState<DocumentSnapshot | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [rememberingFeedback, setRememberingFeedback] = useState(false);
  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetInput, setTargetInput] = useState("");
  const editorContainerRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => parseFrontmatter(draftText), [draftText]);
  const meta = parsed.meta;
  const stage: DraftStage = meta.stage ?? activeDraft?.stage ?? "drafting";
  const tags = meta.tags ?? activeDraft?.tags ?? [];
  const targetWords = meta.targetWords ?? activeDraft?.targetWords ?? 0;

  const editorMarkdown = useMemo(() => documentWithoutFrontmatter(draftText), [draftText]);
  const words = useMemo(() => wordCount(draftText), [draftText]);
  const minutes = useMemo(() => readingMinutes(words), [words]);
  const outline = useMemo(() => extractOutline(draftText), [draftText]);

  const draftProposals = proposals.filter((edit) => edit.path === activeDraft?.path);
  const proposal = draftProposals.find((edit) => edit.id === proposalId) ?? draftProposals.at(-1);
  const relocated = useMemo(
    () => (proposal ? relocateDraftChanges(proposal, draftText) : []),
    [proposal, draftText],
  );
  const validCount = relocated.filter((item) => !item.stale).length;
  const staleCount = relocated.length - validCount;
  const allStale = Boolean(proposal && relocated.length > 0 && validCount === 0);
  const resolve = useRef(resolvePendingEdit);
  resolve.current = resolvePendingEdit;

  const review = useMemo(
    () =>
      proposal && validCount > 0
        ? {
            edit: proposal,
            currentContent: draftText,
            disabled: Boolean(reviewing),
            acceptLabel: t("Accept"),
            rejectLabel: t("Reject"),
            removalLabel: t("Remove this passage"),
            insertionLabel: t("Proposed insertion"),
            onResolve: (index: number, accept: boolean) => resolve.current(proposal, index, accept),
          }
        : undefined,
    [proposal, validCount, draftText, reviewing, t],
  );

  const commitTag = () => {
    const clean = tagInput.trim().replace(/^#+/, "");
    setTagInput("");
    setAddingTag(false);
    if (!clean) return;
    if (tags.some((item) => item.toLocaleLowerCase() === clean.toLocaleLowerCase())) return;
    onUpdateMeta({ tags: [...tags, clean] });
  };

  const commitTarget = () => {
    const num = Number(targetInput.trim());
    setEditingTarget(false);
    if (!targetInput.trim() || !Number.isFinite(num) || num <= 0) {
      if (targetWords > 0) onUpdateMeta({ targetWords: undefined });
      return;
    }
    onUpdateMeta({ targetWords: Math.round(num) });
  };

  const scrollToHeading = (headingIndex: number) => {
    const headings = editorContainerRef.current?.querySelectorAll(".ProseMirror h1, .ProseMirror h2, .ProseMirror h3");
    const target = headings?.[headingIndex];
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  useEffect(() => {
    if (!showHistory || !activeDraft) {
      setSnapshots([]);
      setSelectedSnapshotId("");
      setSelectedSnapshot(null);
      return;
    }
    let active = true;
    setHistoryLoading(true);
    void (window.draftOne.listSnapshots?.(activeDraft.path) ?? Promise.resolve([]))
      .then((list) => {
        if (!active) return;
        setSnapshots(list);
        setSelectedSnapshotId((prev) => (list.some((item) => item.id === prev) ? prev : list[0]?.id ?? ""));
      })
      .catch((cause) => {
        if (active) setError(String(cause));
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showHistory, activeDraft?.path, draftRevision, saveState]);

  useEffect(() => {
    if (!showHistory || !activeDraft || !selectedSnapshotId) {
      setSelectedSnapshot(null);
      return;
    }
    let active = true;
    void window.draftOne
      .readSnapshot?.(activeDraft.path, selectedSnapshotId)
      .then((snapshot) => {
        if (active) setSelectedSnapshot(snapshot);
      })
      .catch((cause) => {
        if (active) setError(String(cause));
      });
    return () => {
      active = false;
    };
  }, [showHistory, activeDraft?.path, selectedSnapshotId]);

  const reasonLabel = (reason: SnapshotReason) => {
    switch (reason) {
      case "pre-ai":
        return t("Before AI edit");
      case "pre-restore":
        return t("Before restore");
      case "publish":
        return t("Published");
      case "autosave":
        return t("Snapshot");
      default:
        return t("Saved");
    }
  };

  const formatSnapshotTime = (ts: number) => {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const historyDiff = useMemo(() => {
    if (!selectedSnapshot) return [];
    return diffLines(draftText.replace(/\r\n/g, "\n"), selectedSnapshot.content.replace(/\r\n/g, "\n"));
  }, [draftText, selectedSnapshot]);

  return (
    <section className="draft-pane">
      <div className="pane-header">
        <div
          className="pane-title"
          onContextMenu={(event) => {
            if (!activeDraft) return;
            event.preventDefault();
            if (!reviewing) openDraftMenu(event.clientX, event.clientY, activeDraft);
          }}
        >
          {activeDraft ? (
            <select
              className="stage-pill-select"
              aria-label={t("Draft stage")}
              value={stage}
              disabled={Boolean(reviewing)}
              onChange={(event) => onUpdateMeta({ stage: event.target.value as DraftStage })}
            >
              <option value="idea">{t("Idea")}</option>
              <option value="drafting">{t("Drafting")}</option>
              <option value="review">{t("In review")}</option>
              <option value="ready">{t("Ready")}</option>
            </select>
          ) : (
            <FileText size={15} />
          )}
          <span>{activeDraft?.title || t("Draft")}</span>
        </div>

        <div className="pane-actions">
          {activeDraft && showWordCount && (
            editingTarget ? (
              <form
                className="target-words-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  commitTarget();
                }}
              >
                <input
                  autoFocus
                  type="number"
                  min={0}
                  max={200000}
                  aria-label={t("Target words")}
                  placeholder={t("Target words")}
                  value={targetInput}
                  onChange={(event) => setTargetInput(event.target.value)}
                  onBlur={commitTarget}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setEditingTarget(false);
                  }}
                />
              </form>
            ) : (
              <button
                type="button"
                className="word-count word-count-button"
                aria-label={t("Word count")}
                title={t("Set target")}
                onClick={() => {
                  setTargetInput(targetWords ? String(targetWords) : "");
                  setEditingTarget(true);
                }}
              >
                {targetWords > 0
                  ? `${words.toLocaleString()} / ${targetWords.toLocaleString()} ${t("words")}`
                  : `${words} ${t("words")}`}
                {minutes > 0 ? ` · ${minutes} ${t("min")}` : ""}
              </button>
            )
          )}
          {activeDraft && (
            <>
              <button
                className={`icon-button save-indicator ${saveState}`}
                aria-label={
                  saveState === "saving"
                    ? t("Saving draft")
                    : saveState === "error"
                      ? t("Draft not saved")
                      : saveState === "dirty"
                        ? t("Save draft")
                        : t("Draft saved")
                }
                title={
                  saveState === "saving"
                    ? t("Saving…")
                    : saveState === "error"
                      ? t("Not saved — click to retry")
                      : saveState === "dirty"
                        ? t("Unsaved changes · Ctrl+S")
                        : t("Saved · Ctrl+S")
                }
                onClick={() => void saveActiveDraft()}
                disabled={saveState === "saving"}
              >
                {saveState === "saving" ? (
                  <LoaderCircle className="spin" size={15} />
                ) : saveState === "error" ? (
                  <CircleAlert size={15} />
                ) : saveState === "dirty" ? (
                  <Circle size={15} />
                ) : (
                  <Check size={15} />
                )}
              </button>
              {saveState === "error" && (
                <button
                  className="icon-button"
                  title={t("Reload draft from disk")}
                  onClick={() => void openDraft(activeDraft)}
                >
                  <RotateCcw size={15} />
                </button>
              )}
              <button
                type="button"
                className={`icon-button ${showOutline ? "active" : ""}`}
                aria-label={t("Outline")}
                aria-pressed={showOutline}
                title={t("Outline")}
                onClick={() => setShowOutline((value) => !value)}
              >
                <ListTree size={15} />
              </button>
              <button
                type="button"
                className={`icon-button ${showHistory ? "active" : ""}`}
                aria-label={t("Version history")}
                aria-pressed={showHistory}
                title={t("Version history")}
                onClick={() => setShowHistory((value) => !value)}
              >
                <History size={15} />
              </button>
              {canExport && (
                <button
                  type="button"
                  className="ghost-text-button"
                  aria-label={t("Export")}
                  onClick={onOpenExport}
                >
                  <Share size={13} />
                  <span>{t("Export")}</span>
                </button>
              )}
              <button
                type="button"
                className="ghost-text-button"
                aria-label={t("Publish")}
                disabled={Boolean(reviewing)}
                onClick={() => onPublishDraft(activeDraft)}
              >
                {t("Publish")}
              </button>
            </>
          )}
          {agentToggle}
        </div>
      </div>

      {proposal && (
        <div className="draft-review-bar">
          <span>
            {allStale
              ? t("Draft changed. Ask the Agent to regenerate these edits.")
              : staleCount > 0
                ? t("{valid} proposed changes ({stale} skipped after edit)")
                    .replace("{valid}", String(validCount))
                    .replace("{stale}", String(staleCount))
                : t("{count} proposed changes").replace("{count}", String(validCount))}
          </span>
          {draftProposals.length > 1 && (
            <select
              aria-label={t("Proposed changes")}
              value={proposal.id}
              onChange={(event) => setProposalId(event.target.value)}
            >
              {draftProposals.map((edit, index) => (
                <option key={edit.id} value={edit.id}>
                  {t("Proposal")} {index + 1}
                </option>
              ))}
            </select>
          )}
          <button className="subtle-button" disabled={!!reviewing || allStale} onClick={() => resolvePendingEdit(proposal, null, true)}>
            {t("Accept all")}
          </button>
          <button className="subtle-button" disabled={!!reviewing} onClick={() => resolvePendingEdit(proposal, null, false)}>
            {t("Reject all")}
          </button>
        </div>
      )}

      {activeStyleName && styleFeedback && (
        <div className="style-feedback-bar" role="status">
          <span>{t('Save this preference to style "{style}"?').replace("{style}", activeStyleName)}</span>
          <div className="style-feedback-actions">
            <button
              type="button"
              className="subtle-button"
              disabled={rememberingFeedback}
              onClick={() => {
                if (!onRememberStyleFeedback) return;
                setRememberingFeedback(true);
                void onRememberStyleFeedback()
                  .then(() => {
                    setFeedbackSaved(true);
                    window.setTimeout(() => {
                      setFeedbackSaved(false);
                      onDismissStyleFeedback?.();
                    }, 1200);
                  })
                  .finally(() => setRememberingFeedback(false));
              }}
            >
              {feedbackSaved ? t("Saved to style") : rememberingFeedback ? t("Saving…") : t("Remember in style")}
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t("Dismiss")}
              onClick={() => onDismissStyleFeedback?.()}
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {activeDraft ? (
        <div className={`draft-body-split ${showOutline ? "with-outline" : ""} ${showHistory ? "with-history" : ""}`}>
          {showOutline && (
            <aside className="draft-outline" aria-label={t("Outline")}>
              <div className="outline-heading">{t("Outline")}</div>
              <nav className="outline-list">
                {outline.map((item) => (
                  <button
                    key={`${item.index}-${item.text}`}
                    type="button"
                    className={`outline-item level-${item.level}`}
                    onClick={() => scrollToHeading(item.index)}
                  >
                    {item.text}
                  </button>
                ))}
                {!outline.length && <div className="outline-empty">{t("No headings yet")}</div>}
              </nav>
            </aside>
          )}
          <div className="draft-editor-column" ref={editorContainerRef}>
            <div className="doc-tags-bar">
              {tags.map((tag) => (
                <span key={tag} className="doc-tag-chip">
                  #{tag}
                  <button
                    type="button"
                    aria-label={`${t("Delete")} #${tag}`}
                    onClick={() => onUpdateMeta({ tags: tags.filter((item) => item !== tag) })}
                  >
                    ×
                  </button>
                </span>
              ))}
              {addingTag ? (
                <form
                  className="doc-tag-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    commitTag();
                  }}
                >
                  <input
                    autoFocus
                    aria-label={t("Add tag")}
                    placeholder={t("Add tag")}
                    value={tagInput}
                    onChange={(event) => setTagInput(event.target.value)}
                    onBlur={commitTag}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setTagInput("");
                        setAddingTag(false);
                      }
                    }}
                  />
                </form>
              ) : (
                <button
                  type="button"
                  className="doc-tag-add"
                  aria-label={t("Add tag")}
                  onClick={() => setAddingTag(true)}
                >
                  <Plus size={11} />
                  {tags.length === 0 ? t("Add tag") : ""}
                </button>
              )}
            </div>
            {activeSelection && selectionActions.length > 0 && !reviewing && (
              <div className="selection-action-bar" role="toolbar" aria-label={t("Selection actions")}>
                {selectionActions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className="selection-action-pill"
                    disabled={running}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onRunSelectionAction?.(action, activeSelection)}
                  >
                    {t(action.label)}
                  </button>
                ))}
              </div>
            )}
            <MarkdownEditor
              key={draftRevision}
              value={editorMarkdown}
              readOnly={reviewing === activeDraft.path}
              review={review}
              forbiddenWords={forbiddenWords}
              documentPath={activeDraft.path}
              onSelectionChange={setSelectedText}
              onImageError={setError}
              onImagePaste={(file) => pasteImage(file, activeDraft?.path)}
              onCompositionChange={setDraftComposing}
              onChange={(nextBody) => updateDraftText(replaceBodyPreservingFrontmatter(draftText, nextBody))}
            />
          </div>
          {showHistory && (
            <aside className="draft-history-drawer" aria-label={t("Version history")}>
              <div className="history-drawer-header">
                <span>{t("Version history")}</span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("Close history")}
                  onClick={() => setShowHistory(false)}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="history-snapshot-list">
                {historyLoading && !snapshots.length ? (
                  <div className="outline-empty">{t("Loading…")}</div>
                ) : snapshots.length ? (
                  snapshots.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`history-snapshot-item ${selectedSnapshotId === item.id ? "selected" : ""}`}
                      onClick={() => setSelectedSnapshotId(item.id)}
                    >
                      <div className="history-item-top">
                        <span className="history-reason">{reasonLabel(item.reason)}</span>
                        <time>{formatSnapshotTime(item.createdAt)}</time>
                      </div>
                      <div className="history-item-meta">
                        {item.wordCount.toLocaleString()} {t("words")}
                        {item.summary ? ` · ${item.summary}` : ""}
                      </div>
                    </button>
                  ))
                ) : (
                  <div className="outline-empty">{t("No snapshots yet")}</div>
                )}
              </div>
              {selectedSnapshot && (
                <div className="history-preview-pane">
                  <div className="history-preview-diff">
                    {historyDiff.map((part, idx) => (
                      <pre
                        key={idx}
                        className={`history-diff-chunk ${
                          part.added ? "added" : part.removed ? "removed" : "context"
                        }`}
                      >
                        {part.value}
                      </pre>
                    ))}
                  </div>
                  <div className="history-preview-actions">
                    <button
                      type="button"
                      className="primary-button"
                      disabled={restoring || Boolean(reviewing)}
                      onClick={() => {
                        if (!onRestoreSnapshot) return;
                        setRestoring(true);
                        void onRestoreSnapshot(selectedSnapshot.id)
                          .then(() => setShowHistory(false))
                          .finally(() => setRestoring(false));
                      }}
                    >
                      <RotateCcw size={13} /> {t("Restore version")}
                    </button>
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>
      ) : (
        <div className="editor-empty">
          <FilePlus2 size={19} />
          <span>{t("Create a draft to start writing")}</span>
          <button className="subtle-button" onClick={() => void createDraft()}>
            {t("New draft")}
          </button>
        </div>
      )}
    </section>
  );
}
