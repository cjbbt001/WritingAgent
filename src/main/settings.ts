import { app, safeStorage } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ModelConfig, ModelSummary, ThinkingLevel } from "../shared/types";
import { fetchRemoteModelIds } from "./model-catalog";

interface SavedSettings {
  provider: ModelConfig["provider"];
  baseUrl: string;
  model: string;
  thinkingLevel: ThinkingLevel;
  encryptedApiKey?: string;
  availableModels?: string[];
}

const settingsPath = () => path.join(app.getPath("userData"), "settings.json");

const defaults: SavedSettings = {
  provider: "deepseek",
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-flash",
  thinkingLevel: "medium",
};

async function readSaved(): Promise<SavedSettings> {
  try { return { ...defaults, ...JSON.parse(await fs.readFile(settingsPath(), "utf8")) as SavedSettings }; }
  catch { return defaults; }
}

export async function getModelConfig(): Promise<ModelConfig> {
  const saved = await readSaved();
  let apiKey = "";
  if (saved.encryptedApiKey && safeStorage.isEncryptionAvailable()) {
    apiKey = safeStorage.decryptString(Buffer.from(saved.encryptedApiKey, "base64"));
  }
  return { provider: saved.provider, baseUrl: saved.baseUrl, model: saved.model, thinkingLevel: saved.thinkingLevel || defaults.thinkingLevel, apiKey, hasApiKey: Boolean(apiKey), availableModels: saved.availableModels || [] };
}

export async function getModelSummary(): Promise<ModelSummary> {
  const saved = await readSaved();
  return { provider: saved.provider, model: saved.model, thinkingLevel: saved.thinkingLevel || defaults.thinkingLevel, availableModels: saved.availableModels || [] };
}

export async function setThinkingLevel(level: ThinkingLevel): Promise<void> {
  const allowed: ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  if (!allowed.includes(level)) throw new Error("Unsupported thinking level.");
  const saved = await readSaved();
  await fs.writeFile(settingsPath(), JSON.stringify({ ...saved, thinkingLevel: level }, null, 2), "utf8");
}

export async function saveModelConfig(config: ModelConfig): Promise<void> {
  if (!config.baseUrl.trim() || !config.model.trim()) throw new Error("Base URL and model name are required.");
  const previous = await readSaved();
  const apiKey = config.apiKey || (previous.encryptedApiKey && safeStorage.isEncryptionAvailable()
    ? safeStorage.decryptString(Buffer.from(previous.encryptedApiKey, "base64")) : "");
  if (apiKey && !safeStorage.isEncryptionAvailable()) throw new Error("Secure credential storage is unavailable on this device.");
  const url = new URL(config.baseUrl);
  if (!new Set(["https:", "http:"]).has(url.protocol)) throw new Error("The model endpoint must use HTTP or HTTPS.");
  const saved: SavedSettings = {
    provider: config.provider,
    baseUrl: url.toString().replace(/\/$/, ""),
    model: config.model.trim(),
    thinkingLevel: config.thinkingLevel || previous.thinkingLevel || defaults.thinkingLevel,
    encryptedApiKey: apiKey ? safeStorage.encryptString(apiKey).toString("base64") : undefined,
    availableModels: [...new Set((config.availableModels || []).filter((id) => typeof id === "string" && id.trim()))],
  };
  await fs.writeFile(settingsPath(), JSON.stringify(saved, null, 2), "utf8");
}

export async function fetchModelIds(config: Pick<ModelConfig, "baseUrl" | "apiKey">): Promise<string[]> {
  let apiKey = config.apiKey;
  if (!apiKey.trim()) {
    const stored = await getModelConfig();
    if (stored.baseUrl.replace(/\/+$/, "") === config.baseUrl.trim().replace(/\/+$/, "")) apiKey = stored.apiKey;
  }
  return fetchRemoteModelIds(config.baseUrl, apiKey);
}

export async function testModelConnection(): Promise<string> {
  const config = await getModelConfig();
  if (!config.apiKey) throw new Error("Add an API key before testing the connection.");
  const baseUrl = config.baseUrl.replace(/\/$/, "");
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model: config.model, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 8 }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Connection failed (${response.status}): ${body.slice(0, 260)}`);
  }
  const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  return payload.choices?.[0]?.message?.content?.trim() || "Connected successfully.";
}
