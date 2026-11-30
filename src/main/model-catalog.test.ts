import { afterEach, expect, it, vi } from "vitest";
import { fetchRemoteModelIds } from "./model-catalog";

afterEach(() => vi.unstubAllGlobals());

it("fetches raw model IDs from the configured endpoint without inventing display names", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [
    { id: "deepseekv4-flash1017", name: "A friendly alias" },
    { id: "deepseekv4-pro1017" }, { id: "deepseekv4-flash1017" }, { id: "" }, { name: "No ID" }, null,
  ] })));
  vi.stubGlobal("fetch", fetcher);
  expect(await fetchRemoteModelIds("https://example.test/v1/chat/completions", "secret")).toEqual(["deepseekv4-flash1017", "deepseekv4-pro1017"]);
  const [url, options] = fetcher.mock.calls[0];
  expect(String(url)).toBe("https://example.test/v1/models");
  expect(options.headers.authorization).toBe("Bearer secret");
});

it.each([
  [401, "access denied"], [404, "does not provide /models"], [500, "HTTP 500"],
])("provides a clear model-list error for HTTP %s", async (status, message) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("sensitive upstream error", { status })));
  await expect(fetchRemoteModelIds("https://example.test", "secret")).rejects.toThrow(message);
});

it("handles empty lists, malformed responses and network failure", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{"data":[]}'))
    .mockResolvedValueOnce(new Response('{"models":[]}'))
    .mockResolvedValueOnce(new Response("not json"))
    .mockRejectedValueOnce(new TypeError("fetch failed"));
  vi.stubGlobal("fetch", fetcher);
  await expect(fetchRemoteModelIds("https://example.test", "secret")).rejects.toThrow("no available model IDs");
  await expect(fetchRemoteModelIds("https://example.test", "secret")).rejects.toThrow("OpenAI-compatible");
  await expect(fetchRemoteModelIds("https://example.test", "secret")).rejects.toThrow("invalid JSON");
  await expect(fetchRemoteModelIds("https://example.test", "secret")).rejects.toThrow("network");
});

it("rejects missing credentials and invalid endpoint protocols before requesting", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  await expect(fetchRemoteModelIds("https://example.test", "")).rejects.toThrow("API key");
  await expect(fetchRemoteModelIds("file:///secrets", "secret")).rejects.toThrow("HTTP or HTTPS");
  expect(fetcher).not.toHaveBeenCalled();
});

it("fetches a loopback model catalog without credentials", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{"data":[{"id":"local-model"}]}'));
  vi.stubGlobal("fetch", fetcher);
  expect(await fetchRemoteModelIds("http://127.0.0.1:11434/v1", "")).toEqual(["local-model"]);
  expect(fetcher.mock.calls[0][1].headers).not.toHaveProperty("authorization");
});
