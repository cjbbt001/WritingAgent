import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";

const targets = await (await fetch("http://127.0.0.1:9229/json/list")).json();
const target = targets.find((item) => item.type === "page" && item.title === "Writing Agent");
assert(target, "Writing Agent renderer was not found");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let sequence = 0;
const pending = new Map();
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (!pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  message.error ? reject(new Error(message.error.message)) : resolve(message.result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
  return result.result.value;
};
const waitUntil = async (expression, timeout = 25000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("Timed out waiting for settings UI");
};
try {
  await evaluate("document.querySelector('[title=\"Model settings\"]').click()");
  await waitUntil("!!document.getElementById('model')");
  const originalModel = await evaluate("document.getElementById('model').value");
  await evaluate("document.querySelector('.fetch-models').click()");
  await waitUntil("!document.querySelector('.fetch-models').disabled");
  const result = await evaluate(`(() => ({
    status: document.querySelector('.settings-status').textContent,
    modelIds: [...document.querySelectorAll('.remote-model-select option')].map(option => option.value).filter(Boolean),
    selected: document.getElementById('model').value,
  }))()`);
  assert(result.modelIds.length, result.status);
  assert.equal(result.selected, originalModel, "Fetching should preserve the configured model until the user chooses one");
  // Save only the fetched catalog; do not switch the user's current model.
  await evaluate("document.querySelector('.settings-dialog .primary-button').click()");
  await waitUntil("document.querySelector('.settings-status').textContent === 'Saved securely'");
  const image = await send("Page.captureScreenshot", { format: "png" });
  await writeFile("artifacts/ui/model-settings.png", Buffer.from(image.data, "base64"));
  await evaluate("document.querySelector('[title=\"Close settings\"]').click()");
  await waitUntil("!document.querySelector('.settings-dialog')");
  await waitUntil(`document.querySelector('.model-select')?.options.length >= ${result.modelIds.length + 1}`);
  const summary = await evaluate("window.writingAgent.getModelSummary()");
  assert.deepEqual(summary.availableModels, result.modelIds);
  const displayedIds = await evaluate("[...document.querySelector('.model-select').options].filter(option => option.value !== '__configure__').map(option => ({ id: option.value, label: option.textContent }))");
  for (const id of result.modelIds) assert(displayedIds.some((option) => option.id === id && option.label === id));
  console.log(JSON.stringify({ endpoint: "configured endpoint", modelIds: result.modelIds, selectedModel: summary.model, status: "Fetched, saved and displayed raw IDs successfully" }));
} finally { ws.close(); }
