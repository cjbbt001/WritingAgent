export async function fetchRemoteModelIds(baseUrl: string, apiKey: string): Promise<string[]> {
  if (!apiKey.trim()) throw new Error("Add an API key before fetching models.");
  let url: URL;
  try { url = new URL(baseUrl.trim()); }
  catch { throw new Error("Enter a valid model endpoint URL."); }
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("The model endpoint must use HTTP or HTTPS.");
  if (url.username || url.password) throw new Error("Put the API key in its own field, not in the endpoint URL.");
  url.pathname = `${url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/, "")}/models`;
  url.search = "";
  url.hash = "";
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { authorization: `Bearer ${apiKey.trim()}`, accept: "application/json" },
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
  let payload: { data?: Array<{ id?: unknown }> };
  try { payload = await response.json(); }
  catch { throw new Error("The model endpoint returned invalid JSON."); }
  if (!payload || !Array.isArray(payload.data)) throw new Error("The endpoint did not return an OpenAI-compatible model list.");
  const ids = [...new Set(payload.data.flatMap((model) => typeof model?.id === "string" && model.id.trim() ? [model.id] : []))];
  if (!ids.length) throw new Error("The endpoint returned no available model IDs. You can enter an ID manually.");
  return ids;
}
