import { mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { afterAll, afterEach, expect, it, vi } from "vitest";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-keys-"));
const encryption = vi.hoisted(() => ({ available: true }));
vi.mock("electron", () => ({
  app: { getPath: () => userData },
  safeStorage: {
    isEncryptionAvailable: () => encryption.available,
    encryptString: (text: string) => Buffer.from(`encrypted:${text}`),
    decryptString: (buffer: Buffer) => buffer.toString().replace(/^encrypted:/, ""),
  },
}));
const { fetchModelIds, getModelConfig, getModelSummary, saveModelConfig, setThinkingLevel } = await import("./settings");
afterEach(() => { encryption.available = true; vi.unstubAllGlobals(); });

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
