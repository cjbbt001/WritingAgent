import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { afterAll, afterEach, expect, it, vi } from "vitest";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-keys-"));
const encryption = vi.hoisted(() => ({ available: true, locale: "en-US" }));
const trashItem = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  app: { getPath: () => userData, getPreferredSystemLanguages: () => [encryption.locale] },
  shell: { trashItem },
  safeStorage: {
    isEncryptionAvailable: () => encryption.available,
    encryptString: (text: string) => Buffer.from(`encrypted:${text}`),
    decryptString: (buffer: Buffer) => buffer.toString().replace(/^encrypted:/, ""),
  },
}));
const { deleteApiProfile, getAppSettings, getModelThinkingMaps, saveApiProfile, saveUiPreferences, setActiveProfileAndModel, fetchModelIds, getModelConfig, getModelSummary, saveModelConfig, setThinkingLevel } = await import("./settings");
afterEach(() => { encryption.available = true; encryption.locale = "en-US"; vi.unstubAllGlobals(); });

it("persists credentials through safeStorage while public model summaries omit the key", async () => {
  const config = await getModelConfig();
  await saveModelConfig({ ...config, apiKey: "test-secret-unique" });
  const saved = await readFile(path.join(userData, "settings.json"), "utf8");
  expect(saved).not.toContain("test-secret-unique");
  expect((await getModelConfig()).apiKey).toBe("test-secret-unique");
  expect(await getModelSummary()).not.toHaveProperty("apiKey");
  await setThinkingLevel("high");
  expect((await getModelConfig()).thinkingLevel).toBe("high");
  expect((await getModelConfig()).apiKey).toBe("test-secret-unique");
  encryption.available = false;
  await expect(saveModelConfig({ ...config, apiKey: "another-secret" })).rejects.toThrow(/unavailable/i);
});

it("persists the catalog and reuses the secure key only for the same endpoint", async () => {
  const config = await getModelConfig();
  await saveModelConfig({ ...config, availableModels: ["raw-model-v4", "raw-model-v4", "raw-model-pro"] });
  expect((await getModelSummary()).availableModels).toEqual(["raw-model-v4", "raw-model-pro"]);
  const fetcher = vi.fn().mockResolvedValue(new Response('{"data":[{"id":"raw-model-v4"}]}'));
  vi.stubGlobal("fetch", fetcher);
  expect(await fetchModelIds({ baseUrl: `${config.baseUrl}/`, apiKey: "" })).toEqual(["raw-model-v4"]);
  expect(fetcher.mock.calls[0][1].headers.authorization).toBe("Bearer test-secret-unique");
  fetcher.mockClear();
  await expect(fetchModelIds({ baseUrl: "https://unrelated.test/v1", apiKey: "" })).rejects.toThrow("API key");
  expect(fetcher).not.toHaveBeenCalled();
});

afterAll(async () => { await rm(userData, { recursive: true, force: true }); });

it("migrates legacy settings and scopes encrypted keys to each profile", async () => {
  const stored = path.join(userData, "settings.json");
  await writeFile(stored, JSON.stringify({ provider: "custom", baseUrl: "https://old.test/v1", model: "same-model", encryptedApiKey: Buffer.from("encrypted:legacy-secret").toString("base64") }));
  expect((await getModelConfig()).apiKey).toBe("legacy-secret");
  expect((await getAppSettings()).ui.language).toBe("en");
  const second = await saveApiProfile({ name: "Second", provider: "custom", baseUrl: "https://second.test/v1", model: "same-model", apiKey: "second-secret" });
  await Promise.all([setActiveProfileAndModel(second.id, "same-model"), saveUiPreferences({ autoSaveMinutes: 0 })]);
  expect((await getModelConfig()).apiKey).toBe("second-secret");
  expect((await getModelConfig("migrated-custom")).apiKey).toBe("legacy-secret");
  expect((await getAppSettings()).ui.autoSaveMinutes).toBe(0);
  expect(JSON.stringify(await getAppSettings())).not.toContain("legacy-secret");
});

it("defaults new installs to the system language and keeps an explicitly saved language", async () => {
  await rm(path.join(userData, "settings.json"), { force: true });
  encryption.locale = "zh-CN";
  expect((await getAppSettings()).ui.language).toBe("zh");
  await saveUiPreferences({ language: "en" });
  expect((await getAppSettings()).ui.language).toBe("en");
});

it("uses known Claude levels on a gateway unless the gateway or user provides a map", async () => {
  const input = { name: "Gateway", provider: "custom" as const, baseUrl: "https://gateway.test/v1", model: "claude-opus-5-5", apiKey: "" };
  const profile = await saveApiProfile(input);
  await setActiveProfileAndModel(profile.id);
  expect((await getModelSummary()).thinkingLevels).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect(await getModelThinkingMaps(input.baseUrl, ["anthropic/claude-sonnet-5.5"])).toEqual([
    { id: "anthropic/claude-sonnet-5.5", thinkingLevelMap: { low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" } },
  ]);
  const modelCatalog = [{ id: input.model, thinkingLevelMap: { low: "low" } }];
  await saveApiProfile({ ...input, id: profile.id, modelCatalog, availableModels: ["second-model"] });
  expect((await getModelSummary()).thinkingLevels).toEqual(["low"]);
  await saveApiProfile({ ...input, id: profile.id, modelCapabilities: [{ id: input.model, manual: true, thinkingLevelMap: { high: "high" } }] });
  expect((await getModelSummary()).thinkingLevels).toEqual(["high"]);
  expect(trashItem).toHaveBeenCalledWith(expect.stringContaining("Draft One models"));
  await deleteApiProfile(profile.id);
  expect(trashItem).toHaveBeenCalledWith(expect.stringContaining("Draft One profile"));
});
