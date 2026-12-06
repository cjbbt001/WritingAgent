import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Blocks, Check, Copy, FolderOpen, PenLine, Plus, RefreshCw, Settings2, Unplug, Trash2 } from "lucide-react";
import { translate } from "./i18n";
import type { LoadedPluginSummary } from "../shared/plugin-types";
import { thinkingLevels, type AppSettings, type RemoteModel, type SaveProfileInput, type ThinkingLevelMap, type UiPreferences } from "../shared/types";
import { thinkingLabels } from "./ChatPane";

const pages = {
  general: { label: "General", Icon: Settings2 },
  writing: { label: "Writing", Icon: PenLine },
  models: { label: "APIs & Models", Icon: Unplug },
  plugins: { label: "Plugins", Icon: Blocks },
} as const;

export type SettingsPage = keyof typeof pages;

interface Props {
  onClose: () => void;
  initialPage?: SettingsPage;
  running?: boolean;
  onPreferencesChange?: (ui: UiPreferences) => void;
  onPluginsChange?: (plugins: LoadedPluginSummary[]) => void;
}

function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="setting-row">
      <span>{label}</span>
      <span className="setting-control">{children}</span>
    </label>
  );
}

export function SettingsDialog({ onClose, initialPage = "general", running = false, onPreferencesChange, onPluginsChange }: Props) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [plugins, setPlugins] = useState<LoadedPluginSummary[]>([]);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [profileId, setProfileId] = useState("");
  const [profile, setProfile] = useState<SaveProfileInput | null>(null);
  const [page, setPage] = useState<SettingsPage>(initialPage);
  const content = useRef<HTMLDivElement>(null);
  const [catalog, setCatalog] = useState<RemoteModel[]>([]);
  const [detected, setDetected] = useState<RemoteModel[]>([]);
  const [manualModel, setManualModel] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.draftOne
      .getAppSettings()
      .then((value) => {
        setSettings(value);
        setProfileId(value.activeProfileId);
      })
      .catch((error) => setStatus(String(error)));
  }, []);
  useEffect(() => {
    if (!settings || !profileId) return;
    const summary = settings.profiles.find((item) => item.id === profileId);
    if (!summary) return;
    setCatalog(summary.modelCatalog ?? []);
    setManualModel("");
    setProfile({
      id: summary.id,
      name: summary.name,
      provider: summary.provider,
      baseUrl: summary.baseUrl,
      model: summary.model,
      apiKey: "",
      availableModels: summary.availableModels,
      modelCapabilities: summary.modelCapabilities,
    });
  }, [settings?.profiles, profileId]);
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [page]);
  useEffect(() => {
    if (page !== "plugins" || !window.draftOne?.listPlugins) return;
    let active = true;
    setPluginsLoading(true);
    void window.draftOne
      .listPlugins()
      .then((list) => {
        if (active) setPlugins(list);
      })
      .catch((error) => {
        if (active) setStatus(String(error));
      })
      .finally(() => {
        if (active) setPluginsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page]);

  const t = (text: string) => translate(settings?.ui.language || "en", text);
  const displayStatus = t(status.replace(/^Error invoking remote method .*?: Error: /, ""));
  const updateProfile = (partial: Partial<SaveProfileInput>) =>
    setProfile((current) => (current ? { ...current, ...partial } : current));
  const updateUi = async (partial: Partial<UiPreferences>) => {
    try {
      const ui = await window.draftOne.saveUiPreferences(partial);
      setSettings((current) => (current ? { ...current, ui } : current));
      onPreferencesChange?.(ui);
    } catch (error) {
      setStatus(String(error));
    }
  };
  const saveProfile = async (activate = false) => {
    if (!profile) return;
    setBusy(true);
    setStatus("");
    try {
      const modelCapabilities = selectedModels.flatMap((id) => {
        const saved = profile.modelCapabilities?.find((entry) => entry.id === id);
        const remote = catalog.find((entry) => entry.id === id && entry.thinkingLevelMap);
        const entry = saved?.manual || !remote ? saved : undefined;
        return entry ? [entry] : [];
      });
      const saved = await window.draftOne.saveApiProfile({ ...profile, modelCapabilities, modelCatalog: catalog });
      if (activate) await window.draftOne.setActiveProfile(saved.id, saved.model);
      setSettings(await window.draftOne.getAppSettings());
      setProfileId(saved.id);
      setStatus(t("Saved"));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save profile.");
    } finally {
      setBusy(false);
    }
  };
  const addProfile = (copy = false) => {
    const next: SaveProfileInput = copy && profile
      ? { ...profile, id: undefined, name: profile.name + " " + t("copy"), apiKey: "" }
      : {
          name: "OpenAI-compatible",
          provider: "custom",
          baseUrl: "http://localhost:11434/v1",
          model: "llama3.2",
          apiKey: "",
          availableModels: [],
        };
    setProfile(next);
    setProfileId("");
    if (!copy) setCatalog([]);
    setManualModel("");
    setStatus("");
  };
  const testConnection = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      setStatus(await window.draftOne.testProfileConnection({ ...profile, id: profile.id }));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Connection failed.");
    } finally {
      setBusy(false);
    }
  };
  const fetchModels = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      const remote = await window.draftOne.fetchModelCatalog({
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        profileId: profile.id || "",
      });
      setCatalog(remote);
      setStatus("");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not fetch models.");
    } finally {
      setBusy(false);
    }
  };
  const selectedModels = [...new Set([...(profile?.availableModels ?? []), profile?.model ?? ""].filter(Boolean))];
  const unselectedModels = catalog.map(({ id }) => id).filter((id) => !selectedModels.includes(id));
  const selectedIds = JSON.stringify(selectedModels);
  const endpoint = profile?.baseUrl;
  useEffect(() => {
    let active = true;
    setDetected([]);
    const ids = JSON.parse(selectedIds) as string[];
    if (endpoint && ids.length) {
      void window.draftOne.getModelThinkingMaps(endpoint, ids).then((maps) => {
        if (active) setDetected(maps);
      }).catch(() => {});
    }
    return () => { active = false; };
  }, [endpoint, selectedIds]);

  const setLevelMap = (modelId: string, thinkingLevelMap?: ThinkingLevelMap) => {
    const remaining = (profile?.modelCapabilities ?? []).filter((model) => model.id !== modelId);
    updateProfile({ modelCapabilities: thinkingLevelMap ? [...remaining, { id: modelId, thinkingLevelMap, manual: true }] : remaining });
  };
  const updateModels = (ids: string[], model: string) => {
    updateProfile({ availableModels: ids, model });
  };
  const addModel = (id: string) => {
    const model = id.trim();
    if (!model || !profile || selectedModels.includes(model)) return;
    updateModels([...selectedModels, model], profile.model || model);
    setManualModel("");
  };
  const selectTemplate = (template: string) => {
    const presets = {
      deepseek: {
        name: "DeepSeek",
        provider: "deepseek",
        baseUrl: "https://api.deepseek.com",
        model: "deepseek-flash",
      },
      openai: { name: "OpenAI-compatible", provider: "custom", baseUrl: "", model: "" },
      ollama: { name: "Ollama", provider: "custom", baseUrl: "http://localhost:11434/v1", model: "llama3.2" },
    } as const;
    if (!(template in presets)) return;
    updateProfile({ ...presets[template as keyof typeof presets], apiKey: "", availableModels: [], modelCapabilities: [] });
    setCatalog([]);
  };
  const removeProfile = async () => {
    if (!profile?.id) return;
    setBusy(true);
    try {
      const result = await window.draftOne.deleteApiProfile(profile.id);
      setSettings(result);
      setProfileId(result.activeProfileId);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  };

  const togglePlugin = async (plugin: LoadedPluginSummary, enabled: boolean) => {
    if (!window.draftOne?.setPluginEnabled) return;
    setBusy(true);
    setStatus("");
    try {
      const next = await window.draftOne.setPluginEnabled(plugin.id, enabled);
      setPlugins(next);
      onPluginsChange?.(next);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  };

  const reloadAllPlugins = async () => {
    if (!window.draftOne?.reloadPlugins) return;
    setBusy(true);
    setStatus("");
    try {
      const next = await window.draftOne.reloadPlugins();
      setPlugins(next);
      onPluginsChange?.(next);
      setStatus(t("Plugins reloaded"));
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  };

  const openPluginsFolder = async () => {
    if (!window.draftOne?.openPluginsFolder) return;
    try {
      await window.draftOne.openPluginsFolder();
    } catch (error) {
      setStatus(String(error));
    }
  };

  const updatePluginConfig = async (plugin: LoadedPluginSummary, key: string, value: unknown) => {
    if (!window.draftOne?.savePluginConfig) return;
    setBusy(true);
    try {
      const next = await window.draftOne.savePluginConfig(plugin.id, { ...plugin.config, [key]: value });
      setPlugins(next);
      onPluginsChange?.(next);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="settings-screen"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <aside className="settings-sidebar">
        <header className="dialog-header">
          <button autoFocus className="icon-button" aria-label={t("Close settings")} title={t("Close settings")} onClick={onClose}>
            <ArrowLeft size={17} />
          </button>
          <h2 id="settings-title">{t("Settings")}</h2>
        </header>
        <nav className="settings-tabs" aria-label={t("Settings")}>
          {(Object.keys(pages) as SettingsPage[]).map((id) => {
            const { label, Icon } = pages[id];
            return (
              <button key={id} aria-pressed={page === id} onClick={() => { setPage(id); setStatus(""); }}>
                <Icon size={16} /> {t(label)}
              </button>
            );
          })}
        </nav>
      </aside>
      <div className="settings-detail">
        <div className="settings-scroll" ref={content}>
          <div className="settings-content">
            <h1>{t(pages[page].label)}</h1>
            {!settings ? (
              <p role="status" className="settings-status">{displayStatus || t("Loading settings…")}</p>
            ) : page === "general" ? (
              <section className="settings-group">
                <h3>{t("Appearance")}</h3>
                <SettingRow label={t("Language")}>
                  <select value={settings.ui.language} onChange={(event) => void updateUi({ language: event.target.value as UiPreferences["language"] })}>
                    <option value="zh">中文</option>
                    <option value="en">English</option>
                  </select>
                </SettingRow>
                <SettingRow label={t("Theme")}>
                  <select value={settings.ui.theme} onChange={(event) => void updateUi({ theme: event.target.value as UiPreferences["theme"] })}>
                    <option value="light">{t("Light")}</option>
                    <option value="dark">{t("Dark")}</option>
                    <option value="system">{t("System")}</option>
                  </select>
                </SettingRow>
              </section>
            ) : page === "writing" ? (
              <>
                <section className="settings-group">
                  <h3>{t("Editor")}</h3>
                  <SettingRow label={t("Editor font size")}>
                    <input type="range" min="12" max="24" value={settings.ui.editorFontSize} onChange={(event) => void updateUi({ editorFontSize: Number(event.target.value) })} />
                    <span className="setting-value" aria-hidden="true">{settings.ui.editorFontSize} px</span>
                  </SettingRow>
                  <SettingRow label={t("Line height")}>
                    <input type="range" min="1.3" max="2.2" step="0.1" value={settings.ui.editorLineHeight} onChange={(event) => void updateUi({ editorLineHeight: Number(event.target.value) })} />
                    <span className="setting-value" aria-hidden="true">{settings.ui.editorLineHeight.toFixed(1)}</span>
                  </SettingRow>
                  <SettingRow label={t("Text width")}>
                    <select value={settings.ui.editorWidth} onChange={(event) => void updateUi({ editorWidth: event.target.value as UiPreferences["editorWidth"] })}>
                      <option value="narrow">{t("Narrow")}</option>
                      <option value="medium">{t("Medium")}</option>
                      <option value="wide">{t("Wide")}</option>
                    </select>
                  </SettingRow>
                  <SettingRow label={t("Show word count")}>
                    <input className="settings-switch" type="checkbox" role="switch" checked={settings.ui.showWordCount} onChange={(event) => void updateUi({ showWordCount: event.target.checked })} />
                  </SettingRow>
                  <SettingRow label={t("Agent font size")}>
                    <input type="range" min="12" max="24" value={settings.ui.agentFontSize} onChange={(event) => void updateUi({ agentFontSize: Number(event.target.value) })} />
                    <span className="setting-value" aria-hidden="true">{settings.ui.agentFontSize} px</span>
                  </SettingRow>
                </section>
                <section className="settings-group">
                  <h3>{t("Agent")}</h3>
                  <SettingRow label={t("Session title model")}>
                    <select
                      value={settings.ui.sessionTitleModel ? JSON.stringify([settings.ui.sessionTitleModel.profileId, settings.ui.sessionTitleModel.model]) : ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        const [profileId, model] = value ? JSON.parse(value) as [string, string] : ["", ""];
                        void updateUi({ sessionTitleModel: value ? { profileId, model } : null });
                      }}
                    >
                      <option value="">{t("Current conversation model")}</option>
                      {settings.profiles.map((profile) => {
                        const selected = settings.ui.sessionTitleModel;
                        const models = [...new Set([profile.model, ...profile.availableModels, ...(selected?.profileId === profile.id ? [selected.model] : [])])];
                        return (
                          <optgroup key={profile.id} label={profile.name}>
                            {models.map((model) => <option key={model} value={JSON.stringify([profile.id, model])}>{model}</option>)}
                          </optgroup>
                        );
                      })}
                    </select>
                  </SettingRow>
                </section>
                <section className="settings-group">
                  <h3>{t("Saving")}</h3>
                  <SettingRow label={t("Auto-save interval")}>
                    <select value={settings.ui.autoSaveMinutes} onChange={(event) => void updateUi({ autoSaveMinutes: Number(event.target.value) })}>
                      <option value="0">{t("Off")}</option>
                      <option value="1">{t("1 minute")}</option>
                      <option value="5">{t("5 minutes")}</option>
                      <option value="10">{t("10 minutes")}</option>
                    </select>
                  </SettingRow>
                </section>
              </>
            ) : page === "plugins" ? (
              <div className="plugins-settings">
                <div className="plugins-toolbar">
                  <button type="button" className="subtle-button" disabled={busy} onClick={() => void reloadAllPlugins()}>
                    <RefreshCw size={14} /> {t("Reload plugins")}
                  </button>
                  <button type="button" className="subtle-button" disabled={busy} onClick={() => void openPluginsFolder()}>
                    <FolderOpen size={14} /> {t("Open plugins folder")}
                  </button>
                </div>
                {pluginsLoading && !plugins.length ? (
                  <p className="settings-status">{t("Loading…")}</p>
                ) : !plugins.length ? (
                  <p className="settings-status">{t("No plugins found")}</p>
                ) : (
                  <div className="plugins-list">
                    {plugins.map((plugin) => (
                      <article key={plugin.id} className={`plugin-card ${plugin.enabled ? "is-enabled" : "is-disabled"}`}>
                        <div className="plugin-card-head">
                          <div className="plugin-card-title-row">
                            <strong>{plugin.name}</strong>
                            <span className="plugin-version">v{plugin.version}</span>
                            <span className={`plugin-source-badge source-${plugin.source}`}>
                              {t(plugin.source === "workspace" ? "Workspace" : plugin.source === "user" ? "User" : "Built-in")}
                            </span>
                            {plugin.overridesBuiltin && (
                              <span className="plugin-override-badge">{t("Overrides built-in")}</span>
                            )}
                          </div>
                          <input
                            className="settings-switch"
                            type="checkbox"
                            role="switch"
                            aria-label={plugin.name}
                            checked={plugin.enabled}
                            disabled={busy}
                            onChange={(event) => void togglePlugin(plugin, event.target.checked)}
                          />
                        </div>
                        <p className="plugin-description">{plugin.description}</p>
                        {plugin.slotBadges.length > 0 && (
                          <div className="plugin-slots-row">
                            {plugin.slotBadges.map((slot) => (
                              <span key={slot} className="plugin-slot-pill">
                                {slot}
                              </span>
                            ))}
                          </div>
                        )}
                        {plugin.error && <p className="plugin-error">{plugin.error}</p>}
                        {plugin.enabled && plugin.configSchema && Object.keys(plugin.configSchema).length > 0 && (
                          <div className="plugin-config-fields">
                            {Object.entries(plugin.configSchema).map(([key, field]) => {
                              const value = plugin.config[key];
                              if (field.type === "boolean") {
                                return (
                                  <label key={key} className="plugin-config-row">
                                    <span>{field.label}</span>
                                    <input
                                      className="settings-switch"
                                      type="checkbox"
                                      role="switch"
                                      checked={Boolean(value)}
                                      onChange={(event) => void updatePluginConfig(plugin, key, event.target.checked)}
                                    />
                                  </label>
                                );
                              }
                              if (field.type === "string[]") {
                                const arr = Array.isArray(value) ? value.map(String) : [];
                                const textValue = arr.join("\n");
                                return (
                                  <div key={key} className="plugin-config-block">
                                    <div className="plugin-config-header">
                                      <label className="field-label">{t(field.label)}</label>
                                      {plugin.id === "external-sources" && window.draftOne?.chooseDirectory && (
                                        <button
                                          type="button"
                                          className="subtle-button plugin-add-folder"
                                          onClick={() => {
                                            void window.draftOne.chooseDirectory().then((dir) => {
                                              if (!dir) return;
                                              if (!arr.includes(dir)) void updatePluginConfig(plugin, key, [...arr, dir]);
                                            });
                                          }}
                                        >
                                          <FolderOpen size={13} /> {t("Add folder")}
                                        </button>
                                      )}
                                    </div>
                                    <textarea
                                      key={textValue}
                                      className="style-rules-textarea"
                                      rows={3}
                                      defaultValue={textValue}
                                      onBlur={(event) =>
                                        void updatePluginConfig(
                                          plugin,
                                          key,
                                          event.target.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
                                        )
                                      }
                                    />
                                  </div>
                                );
                              }
                              return (
                                <div key={key} className="plugin-config-block">
                                  <label className="field-label">{field.label}</label>
                                  <input
                                    className="text-field"
                                    defaultValue={typeof value === "string" ? value : ""}
                                    onBlur={(event) => void updatePluginConfig(plugin, key, event.target.value)}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            ) : profile && (
              <div className="settings-models">
                <div className="profile-toolbar">
                  <select
                    aria-label={t("Profile")}
                    className="text-field"
                    value={profileId}
                    disabled={busy || running}
                    onChange={(event) => { setProfileId(event.target.value); setStatus(""); }}
                  >
                    {!profileId && <option value="">{t("New profile (unsaved)")}</option>}
                    {settings.profiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                  <button className="subtle-button" disabled={busy || running} onClick={() => addProfile()}>
                    <Plus size={15} /> {t("New profile")}
                  </button>
                  <div className="profile-toolbar-spacer" />
                  <button className="subtle-button" disabled={busy || running} onClick={() => addProfile(true)}>
                    <Copy size={14} /> {t("Duplicate")}
                  </button>
                  {settings.profiles.length > 1 && profile.id && (
                    <button className="subtle-button" disabled={busy || running} onClick={() => void removeProfile()}>
                      <Trash2 size={14} /> {t("Delete")}
                    </button>
                  )}
                </div>
                <fieldset className="profile-editor" disabled={busy || running}>
                  <section className="profile-section">
                    <h3>{t("Profile")}</h3>
                    <div className="profile-fields">
                      <label className="field-label" htmlFor="template">
                        {t("Template")}
                      </label>
                      <select
                        id="template"
                        className="text-field"
                        value=""
                        onChange={(event) => selectTemplate(event.target.value)}
                      >
                        <option value="">—</option>
                        <option value="deepseek">DeepSeek</option>
                        <option value="openai">{t("OpenAI-compatible")}</option>
                        <option value="ollama">{t("Local Ollama")}</option>
                      </select>
                      <label className="field-label" htmlFor="profile-name">
                        {t("Profile name")}
                      </label>
                      <input
                        id="profile-name"
                        className="text-field"
                        value={profile.name}
                        onChange={(event) => updateProfile({ name: event.target.value })}
                      />
                    </div>
                  </section>
                  <section className="profile-section">
                    <h3>{t("Connection")}</h3>
                    <div className="profile-fields">
                      <label className="field-label" htmlFor="endpoint-type">{t("Endpoint type")}</label>
                      <select
                        id="endpoint-type"
                        className="text-field"
                        value={profile.provider}
                        onChange={(event) => updateProfile({ provider: event.target.value as SaveProfileInput["provider"] })}
                      >
                        <option value="deepseek">DeepSeek</option>
                        <option value="custom">{t("OpenAI-compatible")}</option>
                      </select>
                      <label className="field-label" htmlFor="base-url">
                        {t("Base URL")}
                      </label>
                      <input
                        id="base-url"
                        className="text-field"
                        value={profile.baseUrl}
                        onChange={(event) => {
                          setCatalog([]);
                          updateProfile({ baseUrl: event.target.value, modelCapabilities: [] });
                        }}
                      />
                      <label className="field-label" htmlFor="profile-key">
                        {t("API key")}
                      </label>
                      <input
                        id="profile-key"
                        className="text-field"
                        autoComplete="off"
                        type="password"
                        value={profile.apiKey}
                        onChange={(event) => updateProfile({ apiKey: event.target.value })}
                        placeholder={
                          settings.profiles.some(
                            (item) => item.id === profile.id && item.hasApiKey && item.baseUrl === profile.baseUrl,
                          )
                            ? t("Leave blank to keep the saved key")
                            : t("API key")
                        }
                      />
                    </div>
                  </section>
                  <section className="profile-section">
                    <div className="profile-model-header">
                      <h3>{t("Models")}</h3>
                      <button className="subtle-button fetch-models" disabled={!profile.baseUrl.trim()} onClick={() => void fetchModels()}>
                        <RefreshCw size={14} /> {t("Fetch models")}
                      </button>
                    </div>
                    <div className="profile-models">
                      {selectedModels.map((id) => {
                        const configured = profile.modelCapabilities?.find((entry) => entry.id === id);
                        const reported = catalog.find((entry) => entry.id === id)?.thinkingLevelMap;
                        const automatic = reported ?? detected.find((entry) => entry.id === id)?.thinkingLevelMap;
                        const levels = configured?.manual ? configured.thinkingLevelMap :
                          reported ?? configured?.thinkingLevelMap ?? automatic;
                        const isDefault = profile.model === id;
                        return (
                          <div className="profile-model-row" key={id}>
                            <div className="model-id-field">
                              <select
                                className="text-field"
                                aria-label={t("Model ID")}
                                value={id}
                                onChange={(event) => {
                                  const next = event.target.value;
                                  updateModels(selectedModels.map((item) => item === id ? next : item), isDefault ? next : profile.model);
                                }}
                              >
                                <option value={id}>{id}</option>
                                {unselectedModels.map((model) => <option key={model} value={model}>{model}</option>)}
                              </select>
                              <button className="subtle-button model-default" aria-pressed={isDefault} onClick={() => updateModels(selectedModels, id)}>
                                {t(isDefault ? "Default" : "Set default")}
                              </button>
                              <button className="icon-button" title={t("Delete")} aria-label={t("Delete") + " " + id} onClick={() => {
                                const remaining = selectedModels.filter((item) => item !== id);
                                updateModels(remaining, isDefault ? remaining[0] ?? "" : profile.model);
                              }}>
                                <Trash2 size={15} />
                              </button>
                            </div>
                            <div className="model-thinking-levels" role="group" aria-label={t("Thinking strength") + " · " + id}>
                              <span>{t("Thinking strength")}</span>
                              {thinkingLevels.map((level) => (
                                <button
                                  key={level}
                                  type="button"
                                  aria-pressed={typeof levels?.[level] === "string"}
                                  onClick={() => {
                                    const wire = automatic?.[level] ?? (level === "off" ? "default" : level);
                                    const next = { ...levels, [level]: typeof levels?.[level] === "string" ? null : wire };
                                    if (!Object.values(next).some((value) => typeof value === "string")) next.off = "default";
                                    setLevelMap(id, next);
                                  }}
                                >
                                  {t(thinkingLabels[level])}
                                </button>
                              ))}
                              {configured?.manual && (
                                <button type="button" className="reset-thinking" onClick={() => setLevelMap(id)}>{t("Reset")}</button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {catalog.length > 0 && (
                        <select className="text-field add-model-select" aria-label={t("Add a model")} value="" onChange={(event) => addModel(event.target.value)} disabled={!unselectedModels.length}>
                          <option value="">{t(unselectedModels.length ? "Add a model" : "All fetched models added")}</option>
                          {unselectedModels.map((id) => <option key={id} value={id}>{id}</option>)}
                        </select>
                      )}
                      <div className="model-id-field">
                        <input
                          className="text-field"
                          aria-label={t("Add model ID")}
                          placeholder={t("Add model ID")}
                          value={manualModel}
                          onChange={(event) => setManualModel(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                              event.preventDefault();
                              addModel(manualModel);
                            }
                          }}
                        />
                        <button className="subtle-button" disabled={!manualModel.trim() || selectedModels.includes(manualModel.trim())} onClick={() => addModel(manualModel)}>
                          <Plus size={14} /> {t("Add")}
                        </button>
                      </div>
                    </div>
                  </section>

                </fieldset>
              </div>
            )}
            {page !== "models" && displayStatus && <p className="settings-status" role="status">{displayStatus}</p>}
          </div>
        </div>
        {page === "models" && profile && (
          <div className="settings-footer">
            <footer className="dialog-footer">
              <span className="settings-status" role="status">{displayStatus}</span>
              <button className="subtle-button" disabled={busy || running || !profile.model} onClick={() => void testConnection()}>
                {t("Test connection")}
              </button>
              <button className="subtle-button" disabled={busy || running || !profile.model} onClick={() => void saveProfile()}>
                {t("Save")}
              </button>
              <button className="primary-button" disabled={busy || running || !profile.model} onClick={() => void saveProfile(true)}>
                <Check size={14} /> {t("Save & use")}
              </button>
            </footer>
          </div>
        )}
      </div>
    </section>
  );
}
