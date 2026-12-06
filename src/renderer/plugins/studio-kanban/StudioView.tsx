import { useMemo, useState } from "react";
import { Plus, Sparkles, X } from "lucide-react";
import type { DraftStage, MarkdownFile, TopicBriefCard } from "../../../shared/types";
import { useLanguage } from "../../i18n";

export type StudioFilter = "all" | "week" | "review" | "materials";

interface Props {
  files: MarkdownFile[];
  filter: StudioFilter;
  workflowEnabled?: boolean;
  onGenerateBrief?: () => Promise<TopicBriefCard[]>;
  onCreateIdeaFromBrief?: (card: TopicBriefCard) => Promise<void>;
  onCreateDraft: () => void;
  onQuickCapture: (text: string) => Promise<void>;
  onOpenDraft: (file: MarkdownFile) => void;
  onOpenLibraryFile: (file: MarkdownFile) => void;
  onUpdateStage: (file: MarkdownFile, stage: DraftStage) => void;
}

function formatDate(value: number): string {
  const date = new Date(value);
  return `${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function draftStage(file: MarkdownFile): DraftStage {
  return file.stage || "drafting";
}

export function StudioView({
  files,
  filter,
  workflowEnabled = false,
  onGenerateBrief,
  onCreateIdeaFromBrief,
  onCreateDraft,
  onQuickCapture,
  onOpenDraft,
  onOpenLibraryFile,
  onUpdateStage,
}: Props) {
  const t = useLanguage();
  const [capture, setCapture] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [captureSaved, setCaptureSaved] = useState(false);
  const [briefCards, setBriefCards] = useState<TopicBriefCard[]>([]);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [creatingBriefIndex, setCreatingBriefIndex] = useState<number | null>(null);

  const weekAgo = useMemo(() => Date.now() - 7 * 24 * 60 * 60 * 1000, []);
  const drafts = useMemo(() => files.filter((f) => f.collection === "drafts"), [files]);
  const published = useMemo(() => files.filter((f) => f.collection === "published"), [files]);
  const materials = useMemo(() => files.filter((f) => f.collection === "library"), [files]);

  const weeklyWords = useMemo(
    () =>
      files
        .filter((f) => f.modifiedAt >= weekAgo)
        .reduce((sum, f) => sum + (f.wordCount ?? 0), 0),
    [files, weekAgo],
  );

  const visibleDrafts = useMemo(() => {
    if (filter === "week") return drafts.filter((f) => f.modifiedAt >= weekAgo);
    if (filter === "review") return drafts.filter((f) => f.stage === "review" || f.stage === "ready");
    return drafts;
  }, [drafts, filter, weekAgo]);

  const ideaDrafts = useMemo(() => visibleDrafts.filter((f) => draftStage(f) === "idea"), [visibleDrafts]);
  const activeDrafts = useMemo(() => visibleDrafts.filter((f) => draftStage(f) === "drafting"), [visibleDrafts]);
  const reviewDrafts = useMemo(
    () => visibleDrafts.filter((f) => draftStage(f) === "review" || draftStage(f) === "ready"),
    [visibleDrafts],
  );
  const recentPublished = useMemo(
    () => (filter === "week" ? published.filter((f) => f.modifiedAt >= weekAgo) : published).slice(0, 8),
    [published, filter, weekAgo],
  );

  const submitCapture = async () => {
    const text = capture.trim();
    if (!text || capturing) return;
    setCapturing(true);
    try {
      await onQuickCapture(text);
      setCapture("");
      setCaptureSaved(true);
      window.setTimeout(() => setCaptureSaved(false), 1800);
    } finally {
      setCapturing(false);
    }
  };

  const handleGenerateBrief = async () => {
    if (!onGenerateBrief || briefLoading) return;
    setBriefLoading(true);
    setBriefError(null);
    try {
      const cards = await onGenerateBrief();
      setBriefCards(cards);
      if (cards.length === 0) {
        setBriefError(t("No recent notes found to synthesize a topic brief."));
      }
    } catch (cause) {
      setBriefError(String(cause));
    } finally {
      setBriefLoading(false);
    }
  };

  const handleStartIdea = async (card: TopicBriefCard, index: number) => {
    if (!onCreateIdeaFromBrief || creatingBriefIndex !== null) return;
    setCreatingBriefIndex(index);
    setBriefError(null);
    try {
      await onCreateIdeaFromBrief(card);
    } catch (cause) {
      setBriefError(String(cause));
    } finally {
      setCreatingBriefIndex(null);
    }
  };

  return (
    <div className="studio-view">
      <div className="studio-container">
        <header className="studio-header">
          <h1>{t("Studio")}</h1>
          <div className="studio-header-right">
            <span className="studio-metrics">
              {t("This week")} {weeklyWords.toLocaleString()} {t("words")} · {drafts.length} {t("active")} · {published.length} {t("published count")}
            </span>
            {workflowEnabled && onGenerateBrief && (
              <button
                className="subtle-button"
                disabled={briefLoading}
                onClick={() => void handleGenerateBrief()}
              >
                <Sparkles size={14} /> {briefLoading ? t("Generating brief...") : t("Topic brief")}
              </button>
            )}
            <button className="primary-button" onClick={() => void onCreateDraft()}>
              <Plus size={14} /> {t("New draft")}
            </button>
          </div>
        </header>

        <form
          className="quick-capture-bar"
          onSubmit={(event) => {
            event.preventDefault();
            void submitCapture();
          }}
        >
          <Plus size={15} />
          <input
            aria-label={t("Quick capture placeholder")}
            placeholder={t("Quick capture placeholder")}
            value={capture}
            disabled={capturing}
            onChange={(event) => setCapture(event.target.value)}
          />
          {captureSaved && <span className="capture-status">{t("Captured to library")}</span>}
        </form>

        {briefError && (
          <div className="topic-brief-notice">
            <span>{briefError}</span>
            <button className="icon-button" aria-label={t("Close")} onClick={() => setBriefError(null)}>
              <X size={14} />
            </button>
          </div>
        )}

        {briefCards.length > 0 && (
          <section className="topic-brief-panel" aria-label={t("Topic brief")}>
            <div className="topic-brief-head">
              <div className="topic-brief-title">
                <Sparkles size={14} />
                <span>{t("Topic brief")}</span>
              </div>
              <button className="icon-button" aria-label={t("Close")} onClick={() => setBriefCards([])}>
                <X size={14} />
              </button>
            </div>
            <div className="topic-brief-grid">
              {briefCards.map((card, index) => (
                <article key={`${card.title}-${index}`} className="topic-brief-card">
                  <h4>{card.title}</h4>
                  {card.angle && <p className="topic-brief-angle">{card.angle}</p>}
                  {card.outline.length > 0 && (
                    <ul className="topic-brief-outline">
                      {card.outline.map((point, pointIndex) => (
                        <li key={pointIndex}>{point}</li>
                      ))}
                    </ul>
                  )}
                  {card.sourcePaths.length > 0 && (
                    <div className="topic-brief-sources">
                      {card.sourcePaths.map((sourcePath) => (
                        <span key={sourcePath} className="topic-brief-source" title={sourcePath}>
                          {sourcePath.split(/[\\/]/).pop() || sourcePath}
                        </span>
                      ))}
                    </div>
                  )}
                  {onCreateIdeaFromBrief && (
                    <button
                      className="subtle-button topic-brief-cta"
                      disabled={creatingBriefIndex === index}
                      onClick={() => void handleStartIdea(card, index)}
                    >
                      <Plus size={13} /> {creatingBriefIndex === index ? t("Creating draft...") : t("Start idea draft")}
                    </button>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {filter === "materials" ? (
          <section className="studio-materials-grid" aria-label={t("Materials")}>
            {materials.map((file) => (
              <button key={file.path} className="studio-card" onClick={() => void onOpenLibraryFile(file)}>
                <div className="studio-card-title">{file.title}</div>
                {file.excerpt && <p className="studio-card-excerpt">{file.excerpt}</p>}
                <div className="studio-card-footer">
                  <span className="studio-card-tags">
                    {(file.tags || []).slice(0, 3).map((tag) => `#${tag}`).join("  ")}
                  </span>
                  <time>{formatDate(file.modifiedAt)}</time>
                </div>
              </button>
            ))}
            {!materials.length && <div className="list-empty">{t("No items")}</div>}
          </section>
        ) : (
          <div className="studio-columns">
            <section className="studio-column">
              <div className="studio-column-head">
                <span>{t("Idea")}</span>
                <span>{ideaDrafts.length}</span>
              </div>
              <div className="studio-card-list">
                {ideaDrafts.map((file) => (
                  <DraftCard key={file.path} file={file} onOpen={onOpenDraft} onUpdateStage={onUpdateStage} />
                ))}
                {!ideaDrafts.length && <div className="studio-empty">{t("No items")}</div>}
              </div>
            </section>

            <section className="studio-column">
              <div className="studio-column-head">
                <span>{t("Drafting")}</span>
                <span>{activeDrafts.length}</span>
              </div>
              <div className="studio-card-list">
                {activeDrafts.map((file) => (
                  <DraftCard key={file.path} file={file} onOpen={onOpenDraft} onUpdateStage={onUpdateStage} />
                ))}
                {!activeDrafts.length && <div className="studio-empty">{t("No items")}</div>}
              </div>
            </section>

            <section className="studio-column">
              <div className="studio-column-head">
                <span>{t("Review & Ready")}</span>
                <span>{reviewDrafts.length}</span>
              </div>
              <div className="studio-card-list">
                {reviewDrafts.map((file) => (
                  <DraftCard key={file.path} file={file} onOpen={onOpenDraft} onUpdateStage={onUpdateStage} />
                ))}
                {!reviewDrafts.length && <div className="studio-empty">{t("No items")}</div>}
              </div>
            </section>

            <section className="studio-column">
              <div className="studio-column-head">
                <span>{t("Recently published")}</span>
                <span>{published.length}</span>
              </div>
              <div className="studio-card-list">
                {recentPublished.map((file) => (
                  <button key={file.path} className="studio-card compact" onClick={() => void onOpenLibraryFile(file)}>
                    <div className="studio-card-title">{file.title}</div>
                    <div className="studio-card-footer">
                      <span>
                        {(file.tags?.length ? file.tags.slice(0, 2).map((tag) => `#${tag}`).join(" ") + " · " : "")}
                        {(file.wordCount ?? 0).toLocaleString()} {t("words")}
                      </span>
                      <time>{formatDate(file.modifiedAt)}</time>
                    </div>
                  </button>
                ))}
                {!recentPublished.length && <div className="studio-empty">{t("No items")}</div>}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function DraftCard({
  file,
  onOpen,
  onUpdateStage,
}: {
  file: MarkdownFile;
  onOpen: (file: MarkdownFile) => void;
  onUpdateStage: (file: MarkdownFile, stage: DraftStage) => void;
}) {
  const t = useLanguage();
  const words = file.wordCount ?? 0;
  const target = file.targetWords ?? 0;
  const pct = target > 0 ? Math.min(100, Math.round((words / target) * 100)) : 0;
  const stage = draftStage(file);

  return (
    <article className="studio-card" onClick={() => onOpen(file)}>
      <div className="studio-card-head">
        <div className="studio-card-title">{file.title}</div>
        <select
          className="studio-stage-select"
          aria-label={`${t("Draft stage")} · ${file.title}`}
          value={stage}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => {
            event.stopPropagation();
            onUpdateStage(file, event.target.value as DraftStage);
          }}
        >
          <option value="idea">{t("Idea")}</option>
          <option value="drafting">{t("Drafting")}</option>
          <option value="review">{t("In review")}</option>
          <option value="ready">{t("Ready")}</option>
        </select>
      </div>
      {(file.tags?.length || file.platform) ? (
        <div className="studio-card-tags">
          {(file.tags || []).slice(0, 3).map((tag) => `#${tag}`).join("  ")}
          {file.platform ? `${file.tags?.length ? "  ·  " : ""}${file.platform}` : ""}
        </div>
      ) : null}
      <div className="studio-card-footer">
        <span>
          {target > 0 ? `${words.toLocaleString()} / ${target.toLocaleString()} ${t("words")}` : `${words.toLocaleString()} ${t("words")}`}
        </span>
        <time>{formatDate(file.modifiedAt)}</time>
      </div>
      {target > 0 && (
        <div className="studio-progress" aria-hidden="true">
          <div className={`studio-progress-fill ${stage === "ready" || pct >= 100 ? "complete" : ""}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </article>
  );
}
