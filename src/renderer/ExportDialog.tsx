import { useMemo, useState } from "react";
import { Check, Copy, Download, Send, X } from "lucide-react";
import type { ExportTheme } from "../shared/types";
import { buildStandaloneHtml, renderStyledHtml, stripFrontmatterForExport } from "./export-formatter";
import { useLanguage } from "./i18n";

type ExportTab = "format" | "adapt";
type AdaptTarget = "wechat" | "xiaohongshu" | "thread";

interface Props {
  title: string;
  markdown: string;
  onClose: () => void;
  onExportFile: (defaultName: string, content: string, format: "md" | "html") => Promise<string | null>;
  onAdaptWithAgent: (prompt: string) => void;
}

const ADAPT_PROMPTS: Record<AdaptTarget, string> = {
  wechat: "请基于当前草稿，给出 5 个克制、有信息增量的微信公众号候选标题，以及一段 60 字以内的推荐语/摘要。不要修改原草稿。",
  xiaohongshu: "请基于当前草稿，改写为一篇适合小红书发布的图文笔记：包含 3 个候选标题、高信息密度的分段正文（每段 2-3 行）以及 5 个精准话题标签。不要修改原草稿。",
  thread: "请基于当前草稿，提炼为一组 4-6 条连贯的即刻/X 短帖串，每条控制在 140 字以内，首条直奔核心判断。不要修改原草稿。",
};

export function ExportDialog({ title, markdown, onClose, onExportFile, onAdaptWithAgent }: Props) {
  const t = useLanguage();
  const [tab, setTab] = useState<ExportTab>("format");
  const [theme, setTheme] = useState<ExportTheme>("paper");
  const [adaptTarget, setAdaptTarget] = useState<AdaptTarget>("wechat");
  const [status, setStatus] = useState("");

  const styledHtml = useMemo(() => renderStyledHtml(markdown, theme), [markdown, theme]);
  const plainMarkdown = useMemo(() => stripFrontmatterForExport(markdown), [markdown]);

  const showTempStatus = (label: string) => {
    setStatus(label);
    window.setTimeout(() => setStatus(""), 2000);
  };

  const copyRichText = async () => {
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const htmlBlob = new Blob([styledHtml], { type: "text/html" });
        const textBlob = new Blob([plainMarkdown], { type: "text/plain" });
        await navigator.clipboard.write([
          new ClipboardItem({ "text/html": htmlBlob, "text/plain": textBlob }),
        ]);
      } else {
        await navigator.clipboard.writeText(styledHtml);
      }
      showTempStatus(t("Copied"));
    } catch {
      try {
        await navigator.clipboard.writeText(plainMarkdown);
        showTempStatus(t("Copied"));
      } catch {
        showTempStatus(t("Could not copy reply"));
      }
    }
  };

  const exportMarkdown = async () => {
    const saved = await onExportFile(title || "draft", plainMarkdown, "md");
    if (saved) showTempStatus(t("Exported"));
  };

  const exportHtml = async () => {
    const html = buildStandaloneHtml(title || "Draft One", markdown, theme);
    const saved = await onExportFile(title || "draft", html, "html");
    if (saved) showTempStatus(t("Exported"));
  };

  return (
    <div
      className="dialog-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="sheet-dialog export-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("Export & Distribute")}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      >
        <header className="sheet-header">
          <h2>{t("Export & Distribute")}</h2>
          <div className="mode-segmented sheet-segmented" role="group" aria-label={t("Export & Distribute")}>
            <button
              type="button"
              className={`segment-button ${tab === "format" ? "selected" : ""}`}
              aria-pressed={tab === "format"}
              onClick={() => setTab("format")}
            >
              {t("Formatted export")}
            </button>
            <button
              type="button"
              className={`segment-button ${tab === "adapt" ? "selected" : ""}`}
              aria-pressed={tab === "adapt"}
              onClick={() => setTab("adapt")}
            >
              {t("Platform adaptation")}
            </button>
          </div>
          <button type="button" className="icon-button" aria-label={t("Cancel")} onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        {tab === "format" ? (
          <>
            <div className="export-theme-row" role="group" aria-label={t("Theme")}>
              {([
                ["paper", t("Paper Ink")],
                ["charcoal", t("Editorial Charcoal")],
                ["sage", t("Quiet Sage")],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`pill-choice ${theme === id ? "selected" : ""}`}
                  aria-pressed={theme === id}
                  onClick={() => setTheme(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="export-preview-stage">
              <div className="export-paper-preview" dangerouslySetInnerHTML={{ __html: styledHtml }} />
            </div>
            <footer className="sheet-footer">
              <div className="sheet-footer-left">
                <button type="button" className="subtle-button" onClick={() => void exportMarkdown()}>
                  <Download size={13} /> {t("Export .md")}
                </button>
                <button type="button" className="subtle-button" onClick={() => void exportHtml()}>
                  <Download size={13} /> {t("Export .html")}
                </button>
                {status && <span className="sheet-status" role="status">{status}</span>}
              </div>
              <button type="button" className="primary-button" onClick={() => void copyRichText()}>
                {status === t("Copied") ? <Check size={14} /> : <Copy size={14} />}
                {t("Copy rich text (WeChat)")}
              </button>
            </footer>
          </>
        ) : (
          <div className="export-adapt-body">
            <div className="adapt-target-grid">
              {([
                ["wechat", t("WeChat titles & summary")],
                ["xiaohongshu", t("Xiaohongshu note")],
                ["thread", t("Short thread")],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`adapt-target-card ${adaptTarget === key ? "selected" : ""}`}
                  aria-pressed={adaptTarget === key}
                  onClick={() => setAdaptTarget(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="adapt-preview-box">{ADAPT_PROMPTS[adaptTarget]}</div>
            <footer className="sheet-footer">
              <span />
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  onAdaptWithAgent(ADAPT_PROMPTS[adaptTarget]);
                  onClose();
                }}
              >
                <Send size={13} /> {t("Send to assistant")}
              </button>
            </footer>
          </div>
        )}
      </section>
    </div>
  );
}
