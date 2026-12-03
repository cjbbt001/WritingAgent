import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import type { MarkdownFile, WritingStyle } from "../shared/types";
import { useLanguage } from "./i18n";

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
    styles.map((item) => ({ ...item, referencePaths: [...item.referencePaths] })),
  );
  const [selectedId, setSelectedId] = useState<string>(() => activeStyleId || styles[0]?.id || "");
  const [saving, setSaving] = useState(false);

  const selected = list.find((item) => item.id === selectedId) ?? list[0] ?? null;
  const selectableSamples = libraryFiles.filter(
    (file) => file.collection !== "drafts" && !selected?.referencePaths.includes(file.path),
  );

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
                className={`sidebar-row ${selected?.id === item.id ? "selected" : ""}`}
                onClick={() => setSelectedId(item.id)}
              >
                <span>{item.name || t("Untitled")}</span>
              </button>
            ))}
            <button type="button" className="sidebar-row muted-action" onClick={addStyle}>
              <Plus size={13} />
              <span>{t("New style")}</span>
            </button>
          </aside>

          <div className="styles-editor-pane">
            {selected ? (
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
