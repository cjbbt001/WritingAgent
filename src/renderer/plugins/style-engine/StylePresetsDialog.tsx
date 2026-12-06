import { useState } from "react";
import { Plus, Sparkles, Trash2, X } from "lucide-react";
import type { MarkdownFile, WritingStyle } from "../../../shared/types";
import { useLanguage } from "../../i18n";

interface Props {
  styles: WritingStyle[];
  activeStyleId: string | null;
  libraryFiles: MarkdownFile[];
  onSave: (styles: WritingStyle[], activeStyleId: string | null) => Promise<void>;
  onClose: () => void;
}

export function StylePresetsDialog({ styles, activeStyleId, libraryFiles, onSave, onClose }: Props) {
  const t = useLanguage();
  const [list, setList] = useState<WritingStyle[]>(() =>
    styles.map((item) => ({
      ...item,
      forbiddenWords: [...(item.forbiddenWords ?? [])],
      referencePaths: [...item.referencePaths],
    })),
  );
  const [selectedId, setSelectedId] = useState<string>(() => activeStyleId || styles[0]?.id || "");
  const [saving, setSaving] = useState(false);
  const [extractMode, setExtractMode] = useState(false);
  const [extractPaths, setExtractPaths] = useState<string[]>([]);
  const [extractName, setExtractName] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState("");

  const selected = list.find((item) => item.id === selectedId) ?? list[0] ?? null;
  const selectableSamples = libraryFiles.filter(
    (file) => file.collection !== "drafts" && !selected?.referencePaths.includes(file.path),
  );
  const extractCandidates = libraryFiles.filter((file) => file.collection !== "drafts");

  const updateSelected = (patch: Partial<WritingStyle>) => {
    if (!selected) return;
    setList((current) => current.map((item) => (item.id === selected.id ? { ...item, ...patch } : item)));
  };

  const addStyle = () => {
    const created: WritingStyle = {
      id: `style-${Date.now().toString(36)}`,
      name: t("New style"),
      platform: "",
      rules: "",
      referencePaths: [],
    };
    setList((current) => [...current, created]);
    setSelectedId(created.id);
  };

  const deleteSelected = () => {
    if (!selected) return;
    const remaining = list.filter((item) => item.id !== selected.id);
    setList(remaining);
    setSelectedId(remaining[0]?.id || "");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const cleaned = list.filter((item) => item.name.trim());
      const nextActive = activeStyleId && cleaned.some((item) => item.id === activeStyleId) ? activeStyleId : null;
      await onSave(cleaned, nextActive);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleExtract = async () => {
    if (!extractPaths.length || !window.draftOne?.extractStyleFromSamples) return;
    setExtracting(true);
    setExtractError("");
    try {
      const created = await window.draftOne.extractStyleFromSamples(extractPaths, extractName);
      setList((current) => [...current, created]);
      setSelectedId(created.id);
      setExtractMode(false);
      setExtractPaths([]);
      setExtractName("");
    } catch (cause) {
      setExtractError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setExtracting(false);
    }
  };

  return (
    <div
      className="dialog-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="sheet-dialog styles-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("Style presets")}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      >
        <header className="sheet-header">
          <h2>{t("Style presets")}</h2>
          <button type="button" className="icon-button" aria-label={t("Cancel")} onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="styles-body">
          <aside className="styles-list-pane">
            {list.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`sidebar-row ${!extractMode && selected?.id === item.id ? "selected" : ""}`}
                onClick={() => {
                  setExtractMode(false);
                  setSelectedId(item.id);
                }}
              >
                <span>{item.name || t("Untitled")}</span>
              </button>
            ))}
            <button
              type="button"
              className="sidebar-row muted-action"
              onClick={() => {
                setExtractMode(false);
                addStyle();
              }}
            >
              <Plus size={13} />
              <span>{t("New style")}</span>
            </button>
            {typeof window.draftOne?.extractStyleFromSamples === "function" && (
              <button
                type="button"
                className={`sidebar-row muted-action ${extractMode ? "selected" : ""}`}
                onClick={() => {
                  setExtractError("");
                  setExtractMode(true);
                }}
              >
                <Sparkles size={13} />
                <span>{t("Extract from articles")}</span>
              </button>
            )}
          </aside>

          <div className="styles-editor-pane">
            {extractMode ? (
              <div className="style-extract-pane">
                <label className="field-label" htmlFor="extract-style-name">
                  {t("Style name (optional)")}
                </label>
                <input
                  id="extract-style-name"
                  className="text-field"
                  value={extractName}
                  placeholder={t("e.g. Architecture Essay")}
                  onChange={(event) => setExtractName(event.target.value)}
                />
                <label className="field-label">{t("Select 1–5 published or library articles")}</label>
                <div className="style-extract-list">
                  {extractCandidates.map((file) => {
                    const checked = extractPaths.includes(file.path);
                    return (
                      <label key={file.path} className="style-extract-item">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!checked && extractPaths.length >= 5}
                          onChange={(event) => {
                            if (event.target.checked) setExtractPaths((prev) => [...prev, file.path].slice(0, 5));
                            else setExtractPaths((prev) => prev.filter((p) => p !== file.path));
                          }}
                        />
                        <span>{file.title}</span>
                        <small>{file.path}</small>
                      </label>
                    );
                  })}
                  {!extractCandidates.length && <div className="list-empty">{t("No items")}</div>}
                </div>
                {extractError && <p className="plugin-error">{extractError}</p>}
                <div className="style-extract-actions">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={extracting || !extractPaths.length}
                    onClick={() => void handleExtract()}
                  >
                    <Sparkles size={13} /> {extracting ? t("Extracting…") : t("Extract style draft")}
                  </button>
                </div>
              </div>
            ) : selected ? (
              <>
                <label className="field-label" htmlFor="style-name">
                  {t("Style name")}
                </label>
                <input
                  id="style-name"
                  className="text-field"
                  value={selected.name}
                  onChange={(event) => updateSelected({ name: event.target.value })}
                />

                <label className="field-label" htmlFor="style-platform">
                  {t("Target platform")}
                </label>
                <input
                  id="style-platform"
                  className="text-field"
                  value={selected.platform}
                  onChange={(event) => updateSelected({ platform: event.target.value })}
                />

                <label className="field-label" htmlFor="style-rules">
                  {t("Voice & rules")}
                </label>
                <textarea
                  id="style-rules"
                  className="style-rules-textarea"
                  rows={5}
                  value={selected.rules}
                  onChange={(event) => updateSelected({ rules: event.target.value })}
                />

                <label className="field-label" htmlFor="style-forbidden">
                  {t("Forbidden words (comma-separated)")}
                </label>
                <input
                  id="style-forbidden"
                  className="text-field"
                  value={(selected.forbiddenWords ?? []).join(", ")}
                  placeholder={t("e.g. empower, synergy, in conclusion")}
                  onChange={(event) =>
                    updateSelected({
                      forbiddenWords: event.target.value
                        .split(/[,，\n]/)
                        .map((item) => item.trim())
                        .filter(Boolean),
                    })
                  }
                />

                <label className="field-label" htmlFor="style-sample-select">
                  {t("Reference samples")}
                </label>
                <div className="style-samples-box">
                  {selected.referencePaths.map((refPath) => (
                    <span key={refPath} className="pinned-context-pill">
                      <span>{refPath}</span>
                      <button
                        type="button"
                        aria-label={`${t("Delete")} ${refPath}`}
                        onClick={() =>
                          updateSelected({
                            referencePaths: selected.referencePaths.filter((item) => item !== refPath),
                          })
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {selectableSamples.length > 0 && selected.referencePaths.length < 3 && (
                    <select
                      id="style-sample-select"
                      className="text-field style-sample-select"
                      value=""
                      onChange={(event) => {
                        if (!event.target.value) return;
                        updateSelected({
                          referencePaths: [...selected.referencePaths, event.target.value],
                        });
                      }}
                    >
                      <option value="">+ {t("Add sample")}</option>
                      {selectableSamples.map((file) => (
                        <option key={file.path} value={file.path}>
                          {file.title} ({file.path})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </>
            ) : (
              <div className="list-empty">{t("No items")}</div>
            )}
          </div>
        </div>

        <footer className="sheet-footer">
          <div>
            {selected && (
              <button type="button" className="subtle-button" onClick={deleteSelected}>
                <Trash2 size={13} /> {t("Delete")}
              </button>
            )}
          </div>
          <div className="sheet-footer-right">
            <button type="button" className="subtle-button" onClick={onClose}>
              {t("Cancel")}
            </button>
            <button type="button" className="primary-button" disabled={saving} onClick={() => void handleSave()}>
              {t("Save style")}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
