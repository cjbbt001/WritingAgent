import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Image, Send, Sparkles, X } from "lucide-react";
import type { PluginExporterContribution } from "../../../shared/plugin-types";
import type { ExportTheme } from "../../../shared/types";
import { formatDouyinProse, renderCardToPngDataUrl, splitMarkdownIntoCards } from "./channel-derivatives";
import { buildStandaloneHtml, renderStyledHtml, stripFrontmatterForExport } from "./export-formatter";
import { useLanguage } from "../../i18n";

type ExportTab = "format" | "adapt";

interface Props {
  title: string;
  markdown: string;
  exporters: PluginExporterContribution[];
  onClose: () => void;
  onExportFile: (defaultName: string, content: string, format: "md" | "html") => Promise<string | null>;
  onAdaptWithAgent: (prompt: string) => void;
}

export function ExportDialog({ title, markdown, exporters, onClose, onExportFile, onAdaptWithAgent }: Props) {
  const t = useLanguage();
  const themeExporters = useMemo(
    () => exporters.filter((item) => item.kind === "html-theme"),
    [exporters],
  );
  const adaptExporters = useMemo(
    () => exporters.filter((item) => item.kind !== "html-theme"),
    [exporters],
  );

  const [tab, setTab] = useState<ExportTab>(themeExporters.length ? "format" : "adapt");
  const [themeId, setThemeId] = useState<string>(() => themeExporters[0]?.themeId || themeExporters[0]?.id || "paper");
  const [adaptId, setAdaptId] = useState<string>(() => adaptExporters[0]?.id || "");
  const [derivedOutputs, setDerivedOutputs] = useState<Record<string, string>>({});
  const [derivingId, setDerivingId] = useState<string | null>(null);
  const [exportingPng, setExportingPng] = useState(false);
  const [status, setStatus] = useState("");
  const statusTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(statusTimer.current), []);

  useEffect(() => {
    if (themeExporters.length && !themeExporters.some((item) => (item.themeId || item.id) === themeId)) {
      setThemeId(themeExporters[0].themeId || themeExporters[0].id);
    }
  }, [themeExporters, themeId]);

  useEffect(() => {
    if (adaptExporters.length && !adaptExporters.some((item) => item.id === adaptId)) {
      setAdaptId(adaptExporters[0].id);
    }
  }, [adaptExporters, adaptId]);

  const selectedThemeExporter =
    themeExporters.find((item) => (item.themeId || item.id) === themeId) ?? themeExporters[0] ?? null;
  const activeTheme: ExportTheme =
    themeId === "charcoal" || themeId === "sage" ? themeId : "paper";
  const customCss = selectedThemeExporter?.cssContent;
  const selectedAdapt = adaptExporters.find((item) => item.id === adaptId) ?? adaptExporters[0] ?? null;

  const styledHtml = useMemo(
    () => renderStyledHtml(markdown, activeTheme, customCss),
    [markdown, activeTheme, customCss],
  );
  const plainMarkdown = useMemo(() => stripFrontmatterForExport(markdown), [markdown]);
  const xhsCards = useMemo(() => splitMarkdownIntoCards(markdown), [markdown]);
  const douyinLocalProse = useMemo(() => formatDouyinProse(markdown), [markdown]);

  const showTempStatus = (label: string) => {
    setStatus(label);
    window.clearTimeout(statusTimer.current);
    statusTimer.current = window.setTimeout(() => setStatus(""), 2200);
  };

  const copyPlainText = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      showTempStatus(t("Copied"));
    } catch {
      showTempStatus(t("Could not copy reply"));
    }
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
      await copyPlainText(plainMarkdown);
    }
  };

  const exportMarkdown = async () => {
    const saved = await onExportFile(title || "draft", plainMarkdown, "md");
    if (saved) showTempStatus(t("Exported"));
  };

  const exportHtml = async () => {
    const html = buildStandaloneHtml(title || "Draft One", markdown, activeTheme, customCss);
    const saved = await onExportFile(title || "draft", html, "html");
    if (saved) showTempStatus(t("Exported"));
  };

  const exportXhsPngCards = async () => {
    if (xhsCards.length === 0 || exportingPng) return;
    if (typeof window.draftOne?.exportPngCards !== "function") return;
    setExportingPng(true);
    try {
      const dataUrls = xhsCards.map((card) => renderCardToPngDataUrl(card, title || "Draft One"));
      const dir = await window.draftOne.exportPngCards(title || "cards", dataUrls);
      if (dir) showTempStatus(t("Exported"));
    } catch (cause) {
      showTempStatus(String(cause));
    } finally {
      setExportingPng(false);
    }
  };

  const deriveSelectedChannel = async () => {
    if (!selectedAdapt?.promptTemplate || derivingId) return;
    if (typeof window.draftOne?.deriveChannelContent !== "function") return;
    const id = selectedAdapt.id;
    setDerivingId(id);
    try {
      const output = await window.draftOne.deriveChannelContent(selectedAdapt.promptTemplate, markdown);
      setDerivedOutputs((prev) => ({ ...prev, [id]: output }));
    } catch (cause) {
      showTempStatus(String(cause));
    } finally {
      setDerivingId(null);
    }
  };

  const currentDouyinText =
    selectedAdapt?.kind === "prose-pacing"
      ? (derivedOutputs[selectedAdapt.id] ?? douyinLocalProse)
      : "";
  const cardsTextCopy = xhsCards
    .map((card) => `[${card.index}/${card.total}] ${card.heading}\n${card.body}`.trim())
    .join("\n\n---\n\n");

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
            {themeExporters.length > 0 && (
              <button
                type="button"
                className={`segment-button ${tab === "format" ? "selected" : ""}`}
                aria-pressed={tab === "format"}
                onClick={() => setTab("format")}
              >
                {t("Formatted export")}
              </button>
            )}
            {adaptExporters.length > 0 && (
              <button
                type="button"
                className={`segment-button ${tab === "adapt" ? "selected" : ""}`}
                aria-pressed={tab === "adapt"}
                onClick={() => setTab("adapt")}
              >
                {t("Platform adaptation")}
              </button>
            )}
          </div>
          <button type="button" className="icon-button" aria-label={t("Cancel")} onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        {tab === "format" && themeExporters.length > 0 ? (
          <>
            <div className="export-theme-row" role="group" aria-label={t("Theme")}>
              {themeExporters.map((item) => {
                const key = item.themeId || item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`pill-choice ${themeId === key ? "selected" : ""}`}
                    aria-pressed={themeId === key}
                    onClick={() => setThemeId(key)}
                  >
                    {t(item.name)}
                  </button>
                );
              })}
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
              {adaptExporters.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`adapt-target-card ${selectedAdapt?.id === item.id ? "selected" : ""}`}
                  aria-pressed={selectedAdapt?.id === item.id}
                  onClick={() => setAdaptId(item.id)}
                >
                  {t(item.name)}
                </button>
              ))}
            </div>

            {selectedAdapt?.kind === "card-splitter" ? (
              <>
                <div className="xhs-cards-strip" aria-label={t("Xiaohongshu cards")}>
                  {xhsCards.length > 0 ? (
                    xhsCards.map((card) => (
                      <article key={card.index} className="xhs-card-preview">
                        <div className="xhs-card-head">
                          <span className="xhs-card-title">{card.heading}</span>
                          <span className="xhs-card-page">
                            {card.index}/{card.total}
                          </span>
                        </div>
                        <p className="xhs-card-body">{card.body}</p>
                      </article>
                    ))
                  ) : (
                    <div className="studio-empty">{t("No items")}</div>
                  )}
                </div>
                <footer className="sheet-footer">
                  <div className="sheet-footer-left">
                    <button
                      type="button"
                      className="subtle-button"
                      disabled={xhsCards.length === 0}
                      onClick={() => void copyPlainText(cardsTextCopy)}
                    >
                      <Copy size={13} /> {t("Copy cards text")}
                    </button>
                    <button
                      type="button"
                      className="subtle-button"
                      disabled={xhsCards.length === 0 || exportingPng}
                      onClick={() => void exportXhsPngCards()}
                    >
                      <Image size={13} /> {exportingPng ? t("Exporting PNG…") : t("Export PNG cards")}
                    </button>
                    {status && <span className="sheet-status" role="status">{status}</span>}
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={!selectedAdapt.promptTemplate}
                    onClick={() => {
                      if (!selectedAdapt.promptTemplate) return;
                      onAdaptWithAgent(selectedAdapt.promptTemplate);
                      onClose();
                    }}
                  >
                    <Send size={13} /> {t("Send to assistant")}
                  </button>
                </footer>
              </>
            ) : selectedAdapt?.kind === "prose-pacing" ? (
              <>
                <pre className="douyin-prose-preview">{currentDouyinText || t("No items")}</pre>
                <footer className="sheet-footer">
                  <div className="sheet-footer-left">
                    <button
                      type="button"
                      className="subtle-button"
                      disabled={!currentDouyinText}
                      onClick={() => void copyPlainText(currentDouyinText)}
                    >
                      <Copy size={13} /> {t("Copy prose")}
                    </button>
                    <button
                      type="button"
                      className="subtle-button"
                      disabled={!currentDouyinText}
                      onClick={() => void onExportFile(`${title || "draft"}-douyin`, currentDouyinText, "md").then((saved) => saved && showTempStatus(t("Exported")))}
                    >
                      <Download size={13} /> {t("Export .md")}
                    </button>
                    <button
                      type="button"
                      className="subtle-button"
                      disabled={!selectedAdapt.promptTemplate || derivingId === selectedAdapt.id}
                      onClick={() => void deriveSelectedChannel()}
                    >
                      <Sparkles size={13} /> {derivingId === selectedAdapt.id ? t("Generating…") : t("AI refine")}
                    </button>
                    {status && <span className="sheet-status" role="status">{status}</span>}
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={!selectedAdapt.promptTemplate}
                    onClick={() => {
                      if (!selectedAdapt.promptTemplate) return;
                      onAdaptWithAgent(selectedAdapt.promptTemplate);
                      onClose();
                    }}
                  >
                    <Send size={13} /> {t("Send to assistant")}
                  </button>
                </footer>
              </>
            ) : (
              <>
                <div className="adapt-preview-box">
                  {(selectedAdapt && derivedOutputs[selectedAdapt.id]) || selectedAdapt?.promptTemplate || ""}
                </div>
                <footer className="sheet-footer">
                  <div className="sheet-footer-left">
                    {selectedAdapt && derivedOutputs[selectedAdapt.id] && (
                      <button
                        type="button"
                        className="subtle-button"
                        onClick={() => void copyPlainText(derivedOutputs[selectedAdapt.id])}
                      >
                        <Copy size={13} /> {t("Copy")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="subtle-button"
                      disabled={!selectedAdapt?.promptTemplate || derivingId === selectedAdapt?.id}
                      onClick={() => void deriveSelectedChannel()}
                    >
                      <Sparkles size={13} /> {derivingId === selectedAdapt?.id ? t("Generating…") : t("Generate preview")}
                    </button>
                    {status && <span className="sheet-status" role="status">{status}</span>}
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={!selectedAdapt?.promptTemplate}
                    onClick={() => {
                      if (!selectedAdapt?.promptTemplate) return;
                      onAdaptWithAgent(selectedAdapt.promptTemplate);
                      onClose();
                    }}
                  >
                    <Send size={13} /> {t("Send to assistant")}
                  </button>
                </footer>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
