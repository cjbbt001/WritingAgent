import { Check, Circle, CircleAlert, FilePlus2, FileText, LoaderCircle, RotateCcw } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import type { DraftSelection, MarkdownFile, PendingDraftEdit } from "../shared/types";
import { useLanguage } from "./i18n";
import { MarkdownEditor } from "./MarkdownEditor";
import { draftChanges } from "../shared/draft-changes";
import { wordCount, documentBody, sameDocument, type SaveState } from "./document";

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
  resolvePendingEdit,
  setSelectedText,
  setDraftComposing,
  setError,
  pasteImage,
  updateDraftText,
}: Props) {
  const t = useLanguage();
  const [proposalId, setProposalId] = useState("");
  const draftProposals = proposals.filter((edit) => edit.path === activeDraft?.path);
  const proposal = draftProposals.find((edit) => edit.id === proposalId) ?? draftProposals.at(-1);
  const stale = Boolean(proposal && !sameDocument(draftText, proposal.originalContent));
  const count = useMemo(() => proposal ? draftChanges(proposal).length : 0, [proposal]);
  const resolve = useRef(resolvePendingEdit);
  resolve.current = resolvePendingEdit;
  const review = useMemo(() => proposal && !stale ? {
    edit: proposal,
    disabled: Boolean(reviewing),
    acceptLabel: t("Accept"),
    rejectLabel: t("Reject"),
    removalLabel: t("Remove this passage"),
    insertionLabel: t("Proposed insertion"),
    onResolve: (index: number, accept: boolean) => resolve.current(proposal, index, accept),
  } : undefined, [proposal, stale, reviewing, t]);
  return (
    <section className="draft-pane">
      <div className="pane-header">
        <div className="pane-title" onContextMenu={(event) => {
          if (!activeDraft) return;
          event.preventDefault();
          if (!reviewing) openDraftMenu(event.clientX, event.clientY, activeDraft);
        }}>
          <FileText size={16} />
          <span>{activeDraft?.title || t("Draft")}</span>
        </div>
        <div className="pane-actions">
          {activeDraft && showWordCount && (
            <span className="word-count" aria-label={t("Word count")}>
              {wordCount(documentBody(draftText))} {t("words")}
            </span>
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
                  <LoaderCircle className="spin" size={16} />
                ) : saveState === "error" ? (
                  <CircleAlert size={16} />
                ) : saveState === "dirty" ? (
                  <Circle size={16} />
                ) : (
                  <Check size={16} />
                )}
              </button>
              {saveState === "error" && (
                <button
                  className="icon-button"
                  title={t("Reload draft from disk")}
                  onClick={() => void openDraft(activeDraft)}
                >
                  <RotateCcw size={16} />
                </button>
              )}
            </>
          )}
          {agentToggle}
        </div>
      </div>
      {proposal && (
        <div className="draft-review-bar">
          <span>{stale ? t("Draft changed. Ask the Agent to regenerate these edits.") : t("{count} proposed changes").replace("{count}", String(count))}</span>
          {draftProposals.length > 1 && (
            <select aria-label={t("Proposed changes")} value={proposal.id} onChange={(event) => setProposalId(event.target.value)}>
              {draftProposals.map((edit, index) => <option key={edit.id} value={edit.id}>{t("Proposal")} {index + 1}</option>)}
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
        <MarkdownEditor
          key={draftRevision}
          value={draftText}
          readOnly={reviewing === activeDraft.path}
          review={review}
          documentPath={activeDraft.path}
          onSelectionChange={setSelectedText}
          onImageError={setError}
          onImagePaste={(file) => pasteImage(file, activeDraft?.path)}
          onCompositionChange={setDraftComposing}
          onChange={updateDraftText}
        />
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
