import {
  Check,
  Circle,
  CircleAlert,
  FilePlus2,
  FileText,
  ListTree,
  LoaderCircle,
  Plus,
  RotateCcw,
  Share,
} from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import type { DocumentMeta, DraftSelection, DraftStage, MarkdownFile, PendingDraftEdit } from "../shared/types";
import { draftChanges } from "../shared/draft-changes";
import { extractOutline, parseFrontmatter } from "../shared/frontmatter";
import { useLanguage } from "./i18n";
import { MarkdownEditor } from "./MarkdownEditor";
import {
  documentBody,
  documentWithoutFrontmatter,
  readingMinutes,
  replaceBodyPreservingFrontmatter,
  sameDocument,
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
  proposals: PendingDraftEdit[];
  reviewing: string | null;
  saveActiveDraft: () => void;
  openDraft: (file: MarkdownFile) => void;
  createDraft: () => void;
  onUpdateMeta: (patch: Partial<DocumentMeta>) => void;
  onOpenExport: () => void;
  onPublishDraft: (file: MarkdownFile) => void;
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
  proposals,
  reviewing,
  saveActiveDraft,
  openDraft,
  createDraft,
  onUpdateMeta,
  onOpenExport,
  onPublishDraft,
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
  const stale = Boolean(proposal && !sameDocument(draftText, proposal.originalContent));
  const count = useMemo(() => (proposal ? draftChanges(proposal).length : 0), [proposal]);
  const resolve = useRef(resolvePendingEdit);
  resolve.current = resolvePendingEdit;

  const review = useMemo(
    () =>
      proposal && !stale
        ? {
            edit: proposal,
            disabled: Boolean(reviewing),
            acceptLabel: t("Accept"),
            rejectLabel: t("Reject"),
            removalLabel: t("Remove this passage"),
            insertionLabel: t("Proposed insertion"),
            onResolve: (index: number, accept: boolean) => resolve.current(proposal, index, accept),
          }
        : undefined,
    [proposal, stale, reviewing, t],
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
                className="ghost-text-button"
                aria-label={t("Export")}
                onClick={onOpenExport}
              >
                <Share size={13} />
                <span>{t("Export")}</span>
              </button>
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
            {stale
              ? t("Draft changed. Ask the Agent to regenerate these edits.")
              : t("{count} proposed changes").replace("{count}", String(count))}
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
          <button className="subtle-button" disabled={!!reviewing || stale} onClick={() => resolvePendingEdit(proposal, null, true)}>
            {t("Accept all")}
          </button>
          <button className="subtle-button" disabled={!!reviewing} onClick={() => resolvePendingEdit(proposal, null, false)}>
            {t("Reject all")}
          </button>
        </div>
      )}

      {activeDraft ? (
        <div className={`draft-body-split ${showOutline ? "with-outline" : ""}`}>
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
            <MarkdownEditor
              key={draftRevision}
              value={editorMarkdown}
              readOnly={reviewing === activeDraft.path}
              review={review}
              documentPath={activeDraft.path}
              onSelectionChange={setSelectedText}
              onImageError={setError}
              onImagePaste={(file) => pasteImage(file, activeDraft?.path)}
              onCompositionChange={setDraftComposing}
              onChange={(nextBody) => updateDraftText(replaceBodyPreservingFrontmatter(draftText, nextBody))}
            />
          </div>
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
