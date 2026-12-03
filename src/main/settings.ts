import { app, safeStorage, shell } from "electron";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { clampThinkingLevel, getSupportedThinkingLevels, type Api, type Model } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { thinkingLevels } from "../shared/types";
import type {
  ApiProfileSummary,
  AppSettings,
  ModelConfig,
  ModelSummary,
  RemoteModel,
  SaveProfileInput,
  ThinkingLevel,
  ThinkingLevelMap,
  UiPreferences,
  WritingStyle,
} from "../shared/types";
import { catalogModel, fetchRemoteModelCatalog, isLocalEndpoint, normalizeThinkingMap } from "./model-catalog";

interface SavedApiProfile {
  id: string;
  name: string;
  provider: "deepseek" | "custom";
  baseUrl: string;
  model: string;
  encryptedApiKey?: string;
  availableModels?: string[];
  supportsReasoning?: boolean;
  modelCapabilities?: RemoteModel[];
  modelCatalog?: RemoteModel[];
}

interface LegacySavedSettings {
  provider?: ModelConfig["provider"];
  baseUrl?: string;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  encryptedApiKey?: string;
  availableModels?: string[];
}

interface SavedSettingsV2 {
  version: 2;
  activeProfileId: string;
  thinkingLevel: ThinkingLevel;
  profiles: SavedApiProfile[];
  ui: UiPreferences;
}

export const defaultWritingStyles: WritingStyle[] = [
  {
    id: "deep-opinion",
    name: "深度观点",
    platform: "微信公众号 · 深度专栏",
    rules: "冷静克制，先给核心判断再展开论证。避免感叹号、廉价情绪词和空泛的“赋能/颠覆”表达。每段简短清晰，留出阅读呼吸感。",
    referencePaths: [],
  },
  {
    id: "quiet-essay",
    name: "随笔散文",
    platform: "专栏 · 个人随笔",
    rules: "温和诚实，从具体细节或日常观察切入，不急于下结论。句式有长短节奏，避免说教感。",
    referencePaths: [],
  },
  {
    id: "short-note",
    name: "短文笔记",
    platform: "小红书 · 即刻短帖",
    rules: "第一句直奔问题或反常识结论，信息密度高，用简洁分点呈现要点，去掉冗余铺垫。",
    referencePaths: [],
  },
];

export const defaultUiPreferences: UiPreferences = {
  language: "en",
  theme: "dark",
  editorFontSize: 16,
  agentFontSize: 15,
  draftEditMode: "review",
  sessionTitleModel: null,
  editorLineHeight: 1.7,
  editorWidth: "medium",
  showWordCount: true,
  autoSaveMinutes: 10,
  showThinking: true,
  customInstructions: "",
  styles: defaultWritingStyles,
  activeStyleId: null,
};

const defaultProfile = (): SavedApiProfile => ({
  id: "default-deepseek",
  name: "DeepSeek",
  provider: "deepseek",
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-flash",
  availableModels: [],
  supportsReasoning: false,
});

const defaultSettingsV2 = (): SavedSettingsV2 => ({
  version: 2,
  activeProfileId: "default-deepseek",
  thinkingLevel: "medium",
  profiles: [defaultProfile()],
  ui: { ...defaultUiPreferences },
});

const settingsPath = () => path.join(app.getPath("userData"), "settings.json");
let settingsWrites: Promise<unknown> = Promise.resolve();

function updateSettings<T>(update: () => Promise<T>): Promise<T> {
  const result = settingsWrites.catch(() => {}).then(update);
  settingsWrites = result;
  return result;
}

function decryptKey(encrypted?: string): string {
  if (!encrypted || !safeStorage.isEncryptionAvailable()) return "";
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
  } catch {
    return "";
  }
}

function encryptKey(plain: string): string | undefined {
  if (!plain) return undefined;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Secure credential storage is unavailable on this device.");
  }
  return safeStorage.encryptString(plain).toString("base64");
}

function normalizeUrl(raw: string): string {
  const url = new URL(raw.trim());
  if (url.username || url.password) throw new Error("Put the API key in its own field.");
  if (!new Set(["https:", "http:"]).has(url.protocol)) {
    throw new Error("The model endpoint must use HTTP or HTTPS.");
  }
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/, "");
}

function normalizeModels(models?: string[]): string[] {
  return [...new Set((models || []).filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()))];
}

function normalizeCapabilities(models: RemoteModel[] | undefined): RemoteModel[] {
  if (!Array.isArray(models)) return [];
  return models.flatMap((model) => {
    const id = typeof model?.id === "string" ? model.id.trim() : "";
    const thinkingLevelMap = normalizeThinkingMap(model?.thinkingLevelMap);
    return id && thinkingLevelMap ? [{ id, thinkingLevelMap, ...(model.manual ? { manual: true } : {}) }] : [];
  });
}

function normalizeCatalog(models: RemoteModel[] | undefined): RemoteModel[] {
  const catalog = new Map<string, RemoteModel>();
  for (const model of Array.isArray(models) ? models : []) {
    if (typeof model?.id !== "string" || !model.id.trim()) continue;
    const id = model.id.trim();
    catalog.set(id, { id, thinkingLevelMap: normalizeThinkingMap(model.thinkingLevelMap) });
  }
  return [...catalog.values()];
}

function normalizeStyles(raw: WritingStyle[] | undefined): WritingStyle[] {
  if (!Array.isArray(raw)) return defaultWritingStyles.map((item) => ({ ...item, referencePaths: [...item.referencePaths] }));
  const seen = new Set<string>();
  const result: WritingStyle[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim().slice(0, 64) : randomUUID();
    if (seen.has(id)) continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 48) : "";
    if (!name) continue;
    seen.add(id);
    result.push({
      id,
      name,
      platform: typeof item.platform === "string" ? item.platform.trim().slice(0, 60) : "",
      rules: typeof item.rules === "string" ? item.rules.trim().slice(0, 3000) : "",
      referencePaths: Array.isArray(item.referencePaths)
        ? [...new Set(item.referencePaths.filter((p): p is string => typeof p === "string" && Boolean(p.trim())).map((p) => p.trim()))].slice(0, 5)
        : [],
    });
  }
  return result.slice(0, 30);
}

function normalizeUi(partial?: Partial<UiPreferences>): UiPreferences {
  const merged = { ...defaultUiPreferences, ...(partial || {}) };
  const fontSize = Number(merged.editorFontSize);
  const agentSize = Number(merged.agentFontSize);
  const titleModel = merged.sessionTitleModel;
  const lineHeight = Number(merged.editorLineHeight);
  const autoSave = Number(merged.autoSaveMinutes);
  const styles = normalizeStyles(partial && "styles" in partial ? partial.styles : merged.styles);
  const rawStyleId = typeof merged.activeStyleId === "string" ? merged.activeStyleId.trim() : null;
  const activeStyleId = rawStyleId && styles.some((item) => item.id === rawStyleId) ? rawStyleId : null;
  return {
    language: merged.language === "zh" ? "zh" : "en",
    theme: merged.theme === "light" || merged.theme === "system" ? merged.theme : "dark",
    editorFontSize: Number.isFinite(fontSize) ? Math.min(24, Math.max(12, Math.round(fontSize))) : defaultUiPreferences.editorFontSize,
    agentFontSize: Number.isFinite(agentSize) ? Math.min(24, Math.max(12, Math.round(agentSize))) : defaultUiPreferences.agentFontSize,
    draftEditMode: merged.draftEditMode === "auto" ? "auto" : "review",
    sessionTitleModel: typeof titleModel?.profileId === "string" && typeof titleModel.model === "string" &&
      titleModel.profileId.trim() && titleModel.model.trim()
      ? { profileId: titleModel.profileId.trim(), model: titleModel.model.trim() } : null,
    editorLineHeight: Number.isFinite(lineHeight) ? Math.min(2.2, Math.max(1.3, Number(lineHeight.toFixed(2)))) : defaultUiPreferences.editorLineHeight,
    editorWidth: merged.editorWidth === "narrow" || merged.editorWidth === "wide" ? merged.editorWidth : "medium",
    showWordCount: Boolean(merged.showWordCount),
    autoSaveMinutes: [0, 1, 5, 10].includes(autoSave) ? autoSave : defaultUiPreferences.autoSaveMinutes,
    showThinking: merged.showThinking !== false,
    customInstructions: typeof merged.customInstructions === "string" ? merged.customInstructions.slice(0, 4000) : "",
    styles,
    activeStyleId,
  };
}

function toProfileSummary(profile: SavedApiProfile): ApiProfileSummary {
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    baseUrl: profile.baseUrl,
    model: profile.model,
    hasApiKey: Boolean(profile.encryptedApiKey),
    availableModels: normalizeModels(profile.availableModels),
    supportsReasoning: Boolean(profile.supportsReasoning),
    modelCapabilities: normalizeCapabilities(profile.modelCapabilities),
    modelCatalog: normalizeCatalog(profile.modelCatalog),
  };
}

async function readSaved(): Promise<SavedSettingsV2> {
  try {
    const raw = JSON.parse(await fs.readFile(settingsPath(), "utf8")) as SavedSettingsV2 | LegacySavedSettings;
    if ("version" in raw && raw.version === 2 && Array.isArray(raw.profiles) && raw.profiles.length > 0) {
      const profiles = raw.profiles.map<SavedApiProfile>((profile) => ({
        id: profile.id || randomUUID(),
        name: profile.name?.trim() || (profile.provider === "deepseek" ? "DeepSeek" : "Custom API"),
        provider: profile.provider === "custom" ? "custom" : "deepseek",
        baseUrl: profile.baseUrl || "https://api.deepseek.com",
        model: profile.model || "deepseek-flash",
        encryptedApiKey: profile.encryptedApiKey,
        availableModels: normalizeModels(profile.availableModels),
        supportsReasoning: Boolean(profile.supportsReasoning),
        modelCapabilities: normalizeCapabilities(profile.modelCapabilities),
        modelCatalog: normalizeCatalog(profile.modelCatalog),
      }));
      const activeProfileId = profiles.some((item) => item.id === raw.activeProfileId) ? raw.activeProfileId : profiles[0].id;
      return {
        version: 2,
        activeProfileId,
        thinkingLevel: raw.thinkingLevel || "medium",
        profiles,
        ui: normalizeUi(raw.ui),
      };
    }
    const legacy = raw as LegacySavedSettings;
    const provider = legacy.provider === "custom" ? "custom" : "deepseek";
    const migratedProfile: SavedApiProfile = {
      id: provider === "deepseek" ? "default-deepseek" : "migrated-custom",
      name: provider === "deepseek" ? "DeepSeek" : "Custom API",
      provider,
      baseUrl: legacy.baseUrl || "https://api.deepseek.com",
      model: legacy.model || "deepseek-flash",
      encryptedApiKey: legacy.encryptedApiKey,
      availableModels: normalizeModels(legacy.availableModels),
      supportsReasoning: false,
    };
    return {
      version: 2,
      activeProfileId: migratedProfile.id,
      thinkingLevel: legacy.thinkingLevel || "medium",
      profiles: [migratedProfile],
      ui: { ...defaultUiPreferences },
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { ...defaultSettingsV2(), ui: { ...defaultUiPreferences, language: /^zh(?:[-_]|$)/i.test(app.getPreferredSystemLanguages?.()[0] || app.getLocale?.() || "") ? "zh" : "en" } };
  }
}

async function writeSaved(data: SavedSettingsV2): Promise<void> {
  const target = settingsPath();
  const temporary = target + "." + randomUUID() + ".tmp";
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(temporary, JSON.stringify(data, null, 2), { encoding: "utf8", flag: "wx" });
    await fs.rename(temporary, target);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}

function getActiveProfile(saved: SavedSettingsV2): SavedApiProfile {
  return saved.profiles.find((item) => item.id === saved.activeProfileId) || saved.profiles[0];
}

export async function getAppSettings(): Promise<AppSettings> {
  const saved = await readSaved();
  return {
    activeProfileId: saved.activeProfileId,
    thinkingLevel: saved.thinkingLevel,
    profiles: saved.profiles.map(toProfileSummary),
    ui: saved.ui,
  };
}

export async function getUiPreferences(): Promise<UiPreferences> {
  return (await readSaved()).ui;
}

export async function saveUiPreferences(partial: Partial<UiPreferences>): Promise<UiPreferences> {
  return updateSettings(async () => {
    const saved = await readSaved();
    const nextUi = normalizeUi({ ...saved.ui, ...partial });
    await writeSaved({ ...saved, ui: nextUi });
    return nextUi;
  });
}

let catalogRuntime: Promise<ModelRuntime> | undefined;

async function knownModel(baseUrl: string, model: string) {
  catalogRuntime ??= ModelRuntime.create({
    authPath: path.join(app.getPath("userData"), "pi-auth.json"), modelsPath: null, refreshOnCreate: false,
  });
  return catalogModel(await catalogRuntime, baseUrl, model);
}

export async function getModelThinkingMaps(baseUrl: string, ids: string[]): Promise<RemoteModel[]> {
  return Promise.all(ids.map(async (id) => {
    const model = await knownModel(baseUrl, id);
    const thinkingLevelMap = model?.reasoning
      ? Object.fromEntries(getSupportedThinkingLevels(model).map((level) => [
        level, model.thinkingLevelMap?.[level] ?? (level === "off" ? "default" : level),
      ]))
      : { off: "default" };
    return { id, thinkingLevelMap };
  }));
}

async function modelThinking(profile: SavedApiProfile, model: string) {
  const configured = profile.modelCapabilities?.find((entry) => entry.id === model);
  const remote = profile.modelCatalog?.find((entry) => entry.id === model)?.thinkingLevelMap;
  const declared = configured?.manual ? configured.thinkingLevelMap : remote ?? configured?.thinkingLevelMap;
  let reasoning = false;
  let thinkingLevelMap: ThinkingLevelMap | undefined;
  if (declared) {
    thinkingLevelMap = Object.fromEntries(thinkingLevels.map((level) => [level, declared[level] ?? null]));
    if (thinkingLevelMap?.off === "default") delete thinkingLevelMap.off;
    reasoning = thinkingLevels.some((level) => level !== "off" && typeof declared[level] === "string");
  } else {
    const builtin = await knownModel(profile.baseUrl, model);
    reasoning = Boolean(builtin?.reasoning);
    thinkingLevelMap = builtin?.thinkingLevelMap;
  }
  return { reasoning, thinkingLevelMap } as Model<Api>;
}

export async function getModelConfig(profileId?: string, modelId?: string): Promise<ModelConfig> {
  const saved = await readSaved();
  const profile = profileId ? saved.profiles.find((item) => item.id === profileId) : getActiveProfile(saved);
  if (!profile) throw new Error("API profile not found.");
  const model = modelId ?? profile.model;
  const capability = await modelThinking(profile, model);
  const apiKey = decryptKey(profile.encryptedApiKey);
  return {
    profileId: profile.id,
    profileName: profile.name,
    provider: profile.provider,
    baseUrl: profile.baseUrl,
    model,
    thinkingLevel: clampThinkingLevel(capability, saved.thinkingLevel),
    apiKey,
    hasApiKey: Boolean(apiKey),
    availableModels: normalizeModels(profile.availableModels),
    supportsReasoning: capability.reasoning,
    thinkingLevelMap: capability.thinkingLevelMap,
  };
}

export async function getModelSummary(): Promise<ModelSummary> {
  const saved = await readSaved();
  const active = getActiveProfile(saved);
  const capability = await modelThinking(active, active.model);
  return {
    provider: active.provider,
    model: active.model,
    thinkingLevel: clampThinkingLevel(capability, saved.thinkingLevel),
    thinkingLevels: getSupportedThinkingLevels(capability),
    availableModels: normalizeModels(active.availableModels),
    activeProfileId: active.id,
    activeProfileName: active.name,
    profiles: saved.profiles.map(toProfileSummary),
  };
}

export async function saveApiProfile(input: SaveProfileInput): Promise<ApiProfileSummary> {
  return updateSettings(async () => {
    const name = input.name.trim();
    const model = input.model.trim();
    if (!name) throw new Error("Profile name is required.");
    if (!input.baseUrl.trim() || !model) throw new Error("Base URL and model name are required.");
    const normalizedUrl = normalizeUrl(input.baseUrl);
    const saved = await readSaved();
    const existing = input.id ? saved.profiles.find((item) => item.id === input.id) : undefined;
    const encryptedApiKey = input.apiKey.trim() ? encryptKey(input.apiKey.trim()) : existing?.baseUrl === normalizedUrl ? existing.encryptedApiKey : undefined;

    const updated: SavedApiProfile = {
      id: existing?.id || input.id || randomUUID(),
      name,
      provider: input.provider === "custom" ? "custom" : "deepseek",
      baseUrl: normalizedUrl,
      model,
      encryptedApiKey,
      availableModels: normalizeModels(input.availableModels),
      modelCapabilities: normalizeCapabilities(input.modelCapabilities ??
        (existing?.baseUrl === normalizedUrl ? existing.modelCapabilities : undefined)),
      modelCatalog: normalizeCatalog(input.modelCatalog ??
        (existing?.baseUrl === normalizedUrl ? existing.modelCatalog : undefined)),
    };

    const profiles = existing
      ? saved.profiles.map((item) => (item.id === existing.id ? updated : item))
      : [...saved.profiles, updated];

    const kept = [updated.model, ...normalizeModels(updated.availableModels)];
    const removed = existing ? [...new Set([existing.model, ...normalizeModels(existing.availableModels)])].filter((id) => !kept.includes(id)) : [];
    if (existing && removed.length) {
      await trashSettingsEntry("models", {
        profileId: existing.id,
        profileName: existing.name,
        baseUrl: existing.baseUrl,
        models: removed,
        modelCapabilities: existing.modelCapabilities?.filter(({ id }) => removed.includes(id)),
      });
    }
    const title = saved.ui.sessionTitleModel;
    const ui = title?.profileId === updated.id && removed.includes(title.model) ? { ...saved.ui, sessionTitleModel: null } : saved.ui;
    await writeSaved({ ...saved, profiles, ui });
    return toProfileSummary(updated);
  });
}

async function trashSettingsEntry(kind: "profile" | "models", entry: object): Promise<void> {
  const directory = path.join(app.getPath("userData"), "deleted-settings");
  const file = path.join(directory, `Draft One ${kind} ${randomUUID()}.json`);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(file, JSON.stringify(entry, null, 2), { encoding: "utf8", flag: "wx" });
  try {
    await shell.trashItem(file);
  } catch (error) {
    await fs.rm(file, { force: true }).catch(() => {});
    throw error;
  }
}

export async function deleteApiProfile(profileId: string): Promise<AppSettings> {
  return updateSettings(async () => {
    const saved = await readSaved();
    if (saved.profiles.length <= 1) {
      throw new Error("At least one API profile must remain.");
    }
    const profile = saved.profiles.find((item) => item.id === profileId);
    if (!profile) {
      throw new Error("API profile not found.");
    }
    const remaining = saved.profiles.filter((item) => item.id !== profileId);
    const activeProfileId = saved.activeProfileId === profileId ? remaining[0].id : saved.activeProfileId;
    const ui = saved.ui.sessionTitleModel?.profileId === profileId ? { ...saved.ui, sessionTitleModel: null } : saved.ui;
    const next: SavedSettingsV2 = { ...saved, activeProfileId, profiles: remaining, ui };
    await trashSettingsEntry("profile", profile);
    await writeSaved(next);
    return {
      activeProfileId: next.activeProfileId,
      thinkingLevel: next.thinkingLevel,
      profiles: next.profiles.map(toProfileSummary),
      ui: next.ui,
    };
  });
}

export async function setActiveProfileAndModel(profileId: string, model?: string): Promise<void> {
  return updateSettings(async () => {
    const saved = await readSaved();
    const target = saved.profiles.find((item) => item.id === profileId);
    if (!target) throw new Error("API profile not found.");
    const nextModel = model?.trim() || target.model;
    if (!nextModel) throw new Error("Model ID is required.");
    const profiles = saved.profiles.map((item) => item.id === profileId ? {
      ...item, model: nextModel, availableModels: normalizeModels([item.model, ...normalizeModels(item.availableModels)]),
    } : item);
    await writeSaved({ ...saved, activeProfileId: profileId, profiles });
  });
}

export async function setThinkingLevel(level: ThinkingLevel): Promise<void> {
  return updateSettings(async () => {
    const saved = await readSaved();
    const active = getActiveProfile(saved);
    if (!getSupportedThinkingLevels(await modelThinking(active, active.model)).includes(level))
      throw new Error("Unsupported thinking level for this model.");
    await writeSaved({ ...saved, thinkingLevel: level });
  });
}

export async function saveModelConfig(config: ModelConfig): Promise<void> {
  return updateSettings(async () => {
    if (!config.baseUrl.trim() || !config.model.trim()) throw new Error("Base URL and model name are required.");
    const saved = await readSaved();
    const target = (config.profileId ? saved.profiles.find(item => item.id === config.profileId) : undefined) || getActiveProfile(saved);
    const normalizedUrl = normalizeUrl(config.baseUrl);
    const encryptedApiKey = config.apiKey.trim() ? encryptKey(config.apiKey.trim()) : target.baseUrl === normalizedUrl ? target.encryptedApiKey : undefined;
    const updated: SavedApiProfile = {
      ...target,
      name: config.profileName?.trim() || target.name,
      provider: config.provider,
      baseUrl: normalizedUrl,
      model: config.model.trim(),
      encryptedApiKey,
      availableModels: normalizeModels(config.availableModels),
      supportsReasoning: config.supportsReasoning ?? target.supportsReasoning ?? false,
      modelCapabilities: target.baseUrl === normalizedUrl ? target.modelCapabilities : undefined,
      modelCatalog: target.baseUrl === normalizedUrl ? target.modelCatalog : undefined,
    };
    const profiles = saved.profiles.map((item) => (item.id === target.id ? updated : item));
    await writeSaved({
      ...saved,
      activeProfileId: target.id,
      thinkingLevel: config.thinkingLevel || saved.thinkingLevel || "medium",
      profiles,
    });
  });
}

export async function fetchModelIds(config: Pick<ModelConfig, "baseUrl" | "apiKey"> & { profileId?: string }): Promise<string[]> {
  return (await fetchModelCatalog(config)).map(({ id }) => id);
}

export async function fetchModelCatalog(config: Pick<ModelConfig, "baseUrl" | "apiKey"> & { profileId?: string }): Promise<RemoteModel[]> {
  let apiKey = config.apiKey;
  if (!apiKey.trim()) {
    const saved = await readSaved();
    const candidate = config.profileId === undefined ? getActiveProfile(saved) : saved.profiles.find((item) => item.id === config.profileId);
    if (candidate && normalizeUrl(candidate.baseUrl) === normalizeUrl(config.baseUrl)) {
      apiKey = decryptKey(candidate.encryptedApiKey);
    }
  }
  return fetchRemoteModelCatalog(config.baseUrl, apiKey);
}

async function runConnectionCheck(baseUrlRaw: string, model: string, apiKey: string): Promise<string> {
  if (!model.trim()) throw new Error("Model ID is required before testing the connection.");
  const baseUrl = normalizeUrl(baseUrlRaw);
  if (!apiKey.trim() && !isLocalEndpoint(new URL(baseUrl))) throw new Error("Add an API key before testing the connection.");
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { ...(apiKey.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {}), "content-type": "application/json" },
    body: JSON.stringify({ model: model.trim(), messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 8 }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`Connection failed (HTTP ${response.status}).`);
  }
  const payload = await response.json() as { choices?: Array<{ message?: object }> };
  if (!payload.choices?.[0]?.message) throw new Error("This endpoint did not return an OpenAI-compatible chat response.");
  return "Connection successful";
}

export async function testProfileConnection(input: Pick<SaveProfileInput, "id" | "baseUrl" | "model" | "apiKey">): Promise<string> {
  let apiKey = input.apiKey;
  if (!apiKey.trim() && input.id) {
    const saved = await readSaved();
    const existing = saved.profiles.find((item) => item.id === input.id);
    if (existing && normalizeUrl(existing.baseUrl) === normalizeUrl(input.baseUrl)) {
      apiKey = decryptKey(existing.encryptedApiKey);
    }
  }
  return runConnectionCheck(input.baseUrl, input.model, apiKey);
}

export async function testModelConnection(): Promise<string> {
  const config = await getModelConfig();
  return runConnectionCheck(config.baseUrl, config.model, config.apiKey);
}
