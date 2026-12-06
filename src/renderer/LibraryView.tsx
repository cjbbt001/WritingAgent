import { AtSign, BookOpen, Check, Circle, CircleAlert, LoaderCircle, PenLine, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { DocumentMeta, MarkdownFile } from "../shared/types";
import { parseFrontmatter, stripFrontmatter } from "../shared/frontmatter";
import { useLanguage } from "./i18n";
import { MarkdownEditor } from "./MarkdownEditor";
import { documentBody, withTitle, wordCount, type SaveState } from "./document";

interface Props {
  selectedArticle: MarkdownFile | null;
  articleText: string;
  articleRevision: number;
  articleSaveState: SaveState;
  selectedCollection: MarkdownFile["collection"];
  reviewing: string | null;
  error: string;
  showWordCount: boolean;
  collectionCount: number;
  isPinned: boolean;
  onTogglePin: (path: string) => void;
  onUpdateMeta: (patch: Partial<DocumentMeta>) => void;
  setArticleComposing: (composing: boolean) => void;
  updateArticleText: (text: string) => void;
  saveArticle: () => void;
  publish: (file: MarkdownFile) => void;
  continueWriting: () => void;
  deleteSelected: () => void;
  setError: (error: string) => void;
  pasteImage: (file: File, path?: string) => Promise<string>;
}

export function LibraryView({
  selectedArticle,
  articleText,
  articleRevision,
  articleSaveState,
  selectedCollection,
  reviewing,
  error,
  showWordCount,
  collectionCount,
  isPinned,
  onTogglePin,
  onUpdateMeta,
  setArticleComposing,
  updateArticleText,
  saveArticle,
  publish,
  continueWriting,
  deleteSelected,
  setError,
  pasteImage,
}: Props) {
  const t = useLanguage();
  const [addingTag, setAddingTag] = useState(false);
  const [tagInput, setTagInput] = useState("");

  const parsed = useMemo(() => parseFrontmatter(articleText), [articleText]);
  const tags = parsed.meta.tags ?? selectedArticle?.tags ?? [];
  const rawTitle = stripFrontmatter(articleText).match(/^#[ \t]*([^\n]*)/)?.[1] || "";
  const isReadOnly = Boolean(selectedArticle?.readOnly) || reviewing === selectedArticle?.path;
  const externalOnly = Boolean(selectedArticle?.readOnly);

  const commitTag = () => {
    const clean = tagInput.trim().replace(/^#+/, "");
    setTagInput("");
    setAddingTag(false);
    if (!clean) return;
    if (tags.some((item) => item.toLocaleLowerCase() === clean.toLocaleLowerCase())) return;
    onUpdateMeta({ tags: [...tags, clean] });
  };

  return (
    <div className="library-content">
      <div className="article-header">
        <div className="article-kicker">
          {selectedArticle
            ? externalOnly
              ? `${t("EXTERNAL")} · ${selectedArticle.sourceLabel || t("Read-only")}`
              : selectedCollection === "library"
                ? t("MATERIAL")
                : t(selectedCollection === "drafts" ? "DRAFTS" : "Published")
            : t("MARKDOWN LIBRARY")}
        </div>
        {selectedArticle ? (
          <input
            className="article-title-input"
            readOnly={isReadOnly}
            onCompositionStart={() => setArticleComposing(true)}
            onCompositionEnd={() => setArticleComposing(false)}
            aria-label={t("Document title")}
            value={rawTitle}
            placeholder={t("Untitled")}
            onChange={(event) => {
              if (externalOnly) return;
              updateArticleText(withTitle(articleText, event.target.value));
            }}
          />
        ) : (
          <h1>{t("Select a note")}</h1>
        )}
        {selectedArticle && (
          <>
            <div className="article-actions">
              {showWordCount && (
                <span className="word-count">
                  {wordCount(articleText)} {t("words")}
                </span>
              )}
              {!externalOnly && (
                <button
                  className={`icon-button library-save-status ${articleSaveState}`}
                  aria-label={
                    articleSaveState === "dirty"
                      ? t("Save document")
                      : articleSaveState === "saved"
                        ? t("Document saved")
                        : t("Save document")
                  }
                  onClick={saveArticle}
                  title={
                    articleSaveState === "saving"
                      ? t("Saving…")
                      : articleSaveState === "error"
                        ? t("Not saved")
                        : articleSaveState === "dirty"
                          ? t("Unsaved changes · Ctrl+S")
                          : t("Saved")
                  }
                >
                  {articleSaveState === "saving" ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : articleSaveState === "error" ? (
                    <CircleAlert size={15} />
                  ) : articleSaveState === "dirty" ? (
                    <Circle size={15} />
                  ) : (
                    <Check size={15} />
                  )}
                </button>
              )}
              {selectedArticle.collection !== "drafts" && (
                <button
                  type="button"
                  className={`subtle-button ${isPinned ? "is-active" : ""}`}
                  aria-pressed={isPinned}
                  onClick={() => onTogglePin(selectedArticle.path)}
                >
                  <AtSign size={13} /> {isPinned ? t("Pinned to context") : t("Pin to context")}
                </button>
              )}
              {!externalOnly && selectedArticle.collection !== "published" && (
                <button className="subtle-button" onClick={() => void publish(selectedArticle)}>
                  <Check size={14} /> {t("Mark published")}
                </button>
              )}
              {!externalOnly && selectedArticle.collection === "drafts" && (
                <button className="subtle-button" onClick={continueWriting}>
                  <PenLine size={14} /> {t("Continue writing")}
                </button>
              )}
              {!externalOnly && (
                <button
                  className="icon-button delete-button"
                  title={t("Delete")}
                  onClick={() => void deleteSelected()}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
            {(tags.length > 0 || !externalOnly) && (
              <div className="doc-tags-bar library-tags-bar">
                {tags.map((tag) => (
                  <span key={tag} className="doc-tag-chip">
                    #{tag}
                    {!externalOnly && (
                      <button
                        type="button"
                        aria-label={`${t("Delete")} #${tag}`}
                        onClick={() => onUpdateMeta({ tags: tags.filter((item) => item !== tag) })}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
                {!externalOnly && (addingTag ? (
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
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {error && <div className="library-error">{error}</div>}
      {selectedArticle ? (
        <div className="article-body">
          <MarkdownEditor
            key={articleRevision}
            value={documentBody(articleText)}
            readOnly={isReadOnly}
            documentPath={selectedArticle.path}
            onImageError={setError}
            onImagePaste={(file) => pasteImage(file, selectedArticle?.path)}
            onCompositionChange={setArticleComposing}
            onChange={(body) => {
              if (externalOnly) return;
              const title = rawTitle || selectedArticle.title;
              const prefix = parsed.rawFrontmatter;
              const combined = prefix ? `${prefix.endsWith("\n\n") ? prefix : `${prefix}\n`}# ${title}\n\n${body}` : `# ${title}\n\n${body}`;
              updateArticleText(combined);
            }}
          />
        </div>
      ) : (
        <div className="library-welcome">
          <div className="library-welcome-title">
            <BookOpen size={17} />
            {collectionCount} {t("notes")}
          </div>
        </div>
      )}
    </div>
  );
}
