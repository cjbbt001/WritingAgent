import { BookOpen, Check, Circle, CircleAlert, LoaderCircle, PenLine, Trash2 } from "lucide-react";
import type { MarkdownFile } from "../shared/types";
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
  return (
    <div className="library-content">
      <div className="article-header">
        <div className="article-kicker">
          {selectedArticle
            ? selectedCollection === "library"
              ? t("MATERIAL")
              : t(selectedCollection === "drafts" ? "DRAFTS" : "Published")
            : t("MARKDOWN LIBRARY")}
        </div>
        {selectedArticle ? (
          <input
            className="article-title-input"
            readOnly={reviewing === selectedArticle.path}
            onCompositionStart={() => setArticleComposing(true)}
            onCompositionEnd={() => setArticleComposing(false)}
            aria-label={t("Document title")}
            value={articleText.match(/^#[ \t]*([^\n]*)/)?.[1] || ""}
            placeholder={t("Untitled")}
            onChange={(event) => {
              updateArticleText(withTitle(articleText, event.target.value));
            }}
          />
        ) : (
          <h1>{t("Select a note")}</h1>
        )}
        {selectedArticle && (
          <div className="article-actions">
            {showWordCount && (
              <span className="word-count">
                {wordCount(documentBody(articleText))} {t("words")}
              </span>
            )}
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
                <LoaderCircle className="spin" size={16} />
              ) : articleSaveState === "error" ? (
                <CircleAlert size={16} />
              ) : articleSaveState === "dirty" ? (
                <Circle size={16} />
              ) : (
                <Check size={16} />
              )}
            </button>
            {selectedArticle.collection !== "published" && (
              <button className="subtle-button" onClick={() => void publish(selectedArticle)}>
                <Check size={15} /> {t("Mark published")}
              </button>
            )}
            {selectedArticle.collection === "drafts" && (
              <button className="subtle-button" onClick={continueWriting}>
                <PenLine size={15} /> {t("Continue writing")}
              </button>
            )}
            <button
              className="icon-button delete-button"
              title={t("Delete")}
              onClick={() => void deleteSelected()}
            >
              <Trash2 size={16} />
            </button>
          </div>
        )}
      </div>
      {error && <div className="library-error">{error}</div>}
      {selectedArticle ? (
        <div className="article-body">
          <MarkdownEditor
            key={articleRevision}
            value={documentBody(articleText)}
            readOnly={reviewing === selectedArticle.path}
            documentPath={selectedArticle.path}
            onImageError={setError}
            onImagePaste={(file) => pasteImage(file, selectedArticle?.path)}
            onCompositionChange={setArticleComposing}
            onChange={(body) => {
              updateArticleText(
                withTitle(body, articleText.match(/^#[ \t]*([^\n]*)/)?.[1] || selectedArticle.title, false),
              );
            }}
          />
        </div>
      ) : (
        <div className="library-welcome">
          <div className="library-welcome-title">
            <BookOpen size={18} />
            {collectionCount} {t("notes")}
          </div>
          <p>
            {selectedCollection === "library"
              ? t("Your Markdown materials are ready when you are.")
              : selectedCollection === "drafts"
                ? t("Drafts created in Writing appear here.")
                : t("Published writing is collected here.")}
          </p>
        </div>
      )}
    </div>
  );
}
