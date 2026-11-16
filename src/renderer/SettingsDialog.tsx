import { useEffect, useState } from "react";
import { Check, Eye, EyeOff, LoaderCircle, RefreshCw, X } from "lucide-react";
import type { ModelConfig } from "../shared/types";

interface Props { onClose: () => void }

export function SettingsDialog({ onClose }: Props) {
  const [config, setConfig] = useState<ModelConfig | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);

  useEffect(() => { void window.writingAgent.getModelConfig().then(setConfig); }, []);

  if (!config) return null;
  const update = (partial: Partial<ModelConfig>) => setConfig((current) => current ? { ...current, ...partial } : current);
  const save = async () => {
    setBusy(true); setStatus("");
    try { await window.writingAgent.saveModelConfig(config); update({ apiKey: "" }); setStatus("Saved securely"); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Could not save settings."); }
    finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true); setStatus("");
    try { await window.writingAgent.saveModelConfig(config); update({ apiKey: "" }); setStatus(await window.writingAgent.testModelConnection()); }
    catch (error) { setStatus(error instanceof Error ? error.message : "Connection failed."); }
    finally { setBusy(false); }
  };
  const fetchModels = async () => {
    setBusy(true); setFetchingModels(true); setStatus("");
    try {
      const availableModels = await window.writingAgent.fetchModelIds({ baseUrl: config.baseUrl, apiKey: config.apiKey });
      update({ availableModels });
      setStatus(`Fetched ${availableModels.length} model IDs. Select a model and save.`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not fetch models."); }
    finally { setBusy(false); setFetchingModels(false); }
  };

  return <div className="dialog-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header className="dialog-header"><h2 id="settings-title">Model settings</h2><button className="icon-button" title="Close settings" onClick={onClose}><X size={16} /></button></header>
      <p className="dialog-description">Configure the model used by your writing sessions.</p>
      <label className="field-label" htmlFor="provider">Provider</label>
      <select id="provider" className="text-field" disabled={busy} value={config.provider} onChange={(event) => update(event.target.value === "custom"
        ? { provider: "custom", baseUrl: "", model: "", availableModels: [] }
        : { provider: "deepseek", baseUrl: "https://api.deepseek.com", model: "deepseek-flash", availableModels: [] })}>
        <option value="deepseek">DeepSeek</option><option value="custom">Custom OpenAI-compatible</option>
      </select>
      <label className="field-label" htmlFor="endpoint">Base URL</label>
      <input id="endpoint" className="text-field" disabled={busy} value={config.baseUrl} onChange={(event) => update({ baseUrl: event.target.value, availableModels: [] })} placeholder="https://api.example.com/v1" />
      <label className="field-label" htmlFor="model">Model ID</label>
      <div className="model-id-field"><input id="model" className="text-field" disabled={busy} list="model-options" value={config.model} onChange={(event) => update({ model: event.target.value })} placeholder="Model ID" /><button className="subtle-button fetch-models" disabled={busy || !config.baseUrl.trim()} onClick={() => void fetchModels()}>{fetchingModels ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />} Fetch models</button></div>
      <datalist id="model-options">{config.availableModels?.map((id) => <option key={id} value={id} />)}</datalist>
      {!!config.availableModels?.length && <select className="text-field remote-model-select" aria-label="Available model IDs" disabled={busy} value={config.availableModels.includes(config.model) ? config.model : ""} onChange={(event) => update({ model: event.target.value })}><option value="" disabled>Select a fetched model ID…</option>{config.availableModels.map((id) => <option key={id} value={id}>{id}</option>)}</select>}
      <label className="field-label" htmlFor="api-key">API key {config.hasApiKey && <span className="field-note">A key is stored securely</span>}</label>
      <div className="secret-input"><input id="api-key" className="text-field" disabled={busy} type={showKey ? "text" : "password"} value={config.apiKey} onChange={(event) => update({ apiKey: event.target.value, hasApiKey: Boolean(event.target.value), availableModels: [] })} placeholder={config.hasApiKey ? "Leave blank to keep current key" : "Paste API key"} autoComplete="off" /><button className="icon-button reveal-button" title={showKey ? "Hide API key" : "Show API key"} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button></div>
      <div className="dialog-footer"><span className="settings-status" role="status">{status}</span><button className="subtle-button" disabled={busy} onClick={() => void test()}>{busy ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} Test connection</button><button className="primary-button" disabled={busy} onClick={() => void save()}><Check size={14} /> Save</button></div>
    </section>
  </div>;
}
