import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { thinkingLevels, type RemoteModel, type ThinkingLevelMap } from "../shared/types";

export function isLocalEndpoint(url: URL): boolean {
  return ["http:", "https:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export async function fetchRemoteModelCatalog(baseUrl: string, apiKey: string): Promise<RemoteModel[]> {
  let url: URL;
  try { url = new URL(baseUrl.trim()); }
  catch { throw new Error("Enter a valid model endpoint URL."); }
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("The model endpoint must use HTTP or HTTPS.");
  if (url.username || url.password) throw new Error("Put the API key in its own field, not in the endpoint URL.");
  if (!apiKey.trim() && !isLocalEndpoint(url)) throw new Error("Add an API key before fetching models.");
  url.pathname = `${url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/, "")}/models`;
  url.search = "";
  url.hash = "";
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { ...(apiKey.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {}), accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) throw new Error("Fetching models timed out. Try again.");
    throw new Error("Could not reach the model endpoint. Check the URL and your network.");
  }
  if (!response.ok) {
    if ([401, 403].includes(response.status)) throw new Error(`Model list access denied (${response.status}). Check the API key and permissions.`);
    if (response.status === 404) throw new Error("This endpoint does not provide /models. You can still enter a model ID manually.");
    throw new Error(`Could not fetch models (HTTP ${response.status}). Try again or enter an ID manually.`);
  }
  let payload: { data?: Array<Record<string, unknown>> };
  try { payload = await response.json(); }
  catch { throw new Error("The model endpoint returned invalid JSON."); }
  if (!payload || !Array.isArray(payload.data)) throw new Error("The endpoint did not return an OpenAI-compatible model list.");
  const catalog = new Map<string, RemoteModel>();
  for (const model of payload.data) {
    if (typeof model?.id !== "string" || !model.id.trim()) continue;
    const id = model.id.trim();
    const thinkingLevelMap = remoteThinkingMap(model);
    if (!catalog.has(id) || thinkingLevelMap) catalog.set(id, { id, thinkingLevelMap });
  }
  if (!catalog.size) throw new Error("The endpoint returned no available model IDs. You can enter an ID manually.");
  return [...catalog.values()];
}

export async function fetchRemoteModelIds(baseUrl: string, apiKey: string): Promise<string[]> {
  return (await fetchRemoteModelCatalog(baseUrl, apiKey)).map(({ id }) => id);
}

export function builtinModel(runtime: ModelRuntime, baseUrl: string, model: string) {
  let host: string;
  try { host = new URL(baseUrl).host; }
  catch { return undefined; }
  const providers: Record<string, string> = { "api.deepseek.com": "deepseek", "api.openai.com": "openai", "openrouter.ai": "openrouter" };
  const provider = providers[host];
  return provider ? runtime.getModel(provider, model) : undefined;
}

export function catalogModel(runtime: ModelRuntime, baseUrl: string, model: string) {
  const builtin = builtinModel(runtime, baseUrl, model);
  if (builtin) return builtin;
  // Gateways often list the upstream Claude ID with no capability metadata.
  const claude = model.toLowerCase().replace(/^anthropic\//, "").replace(/\./g, "-");
  return /^claude-/.test(claude) ? runtime.getModel("anthropic", claude) : undefined;
}

export function normalizeThinkingMap(value: unknown): ThinkingLevelMap | undefined {
  if (typeof value !== "object" || !value) return undefined;
  const source = value as Record<string, unknown>;
  const entries = thinkingLevels.flatMap((level) => {
    const wire = source[level];
    return wire === null || (typeof wire === "string" && /^[\w.-]{1,40}$/.test(wire))
      ? [[level, wire] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function remoteThinkingMap(model: Record<string, unknown>): ThinkingLevelMap | undefined {
  const capabilities = model.capabilities as Record<string, unknown> | undefined;
  const fields = [model, capabilities];
  for (const field of fields) {
    const map = normalizeThinkingMap(field?.thinkingLevelMap ?? field?.thinking_level_map);
    if (map) return map;
    const levels = field?.supported_reasoning_efforts ?? field?.reasoning_efforts ??
      field?.supported_thinking_levels ?? field?.thinking_levels;
    if (Array.isArray(levels)) {
      const aliases: Record<string, string> = { none: "off", extra_high: "xhigh", "extra-high": "xhigh", maximum: "max" };
      const map = normalizeThinkingMap(Object.fromEntries(levels.flatMap((wire) =>
        typeof wire === "string" ? [[aliases[wire] ?? wire, wire]] : [])));
      if (map || !levels.length) return map ?? { off: "off" };
    }
  }
  if (model.reasoning === false || model.supports_reasoning === false || capabilities?.reasoning === false) return { off: "off" };
  return undefined;
}
