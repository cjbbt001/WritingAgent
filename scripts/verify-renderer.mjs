import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

// Inspect the running development app through its local debugging port.
const targets = await (await fetch("http://127.0.0.1:9229/json/list")).json();
const target = targets.find((item) => item.type === "page" && item.title === "Draft One");
assert(target, "Draft One renderer was not found");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let sequence = 0;
const pending = new Map();
const errors = [];
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    message.error ? reject(new Error(message.error.message)) : resolve(message.result);
  } else if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
  return result.result.value;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 700));
await mkdir("artifacts/ui", { recursive: true });
try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.reload", { ignoreCache: true });
  await settle();
  assert(await evaluate("!!document.querySelector('.composer')"), "Writing mode did not load");
  assert(await evaluate("!!document.querySelector('.composer-footer select[aria-label=Model]')"));
  assert(await evaluate("!!document.querySelector('.composer-footer select[aria-label=\"Thinking strength\"]')"));
  assert(await evaluate("!document.querySelector('.view-toolbar select')"));
  assert(await evaluate("!!document.querySelector('.titlebar [title=\"Hide sidebar\"]')"));
  assert(await evaluate("!document.body.innerText.includes('<writing-context>')"));
  assert(await evaluate("document.querySelectorAll('.activity-rail button').length === 1"));
  assert(await evaluate("!document.querySelector('.sidebar-row svg')"));
  assert(await evaluate("!document.body.innerText.includes('Hide editor')"));
  assert(await evaluate("!!document.querySelector('.workspace-sidebar [aria-label=\"Choose workspace\"]')"));
  assert(await evaluate("!!document.querySelector('.drafts-group') && !document.querySelector('.composer-workspace')"));
  assert(await evaluate("!!document.querySelector('.chat-pane .agent-pane-header') && !document.querySelector('.writing-view .view-toolbar')"));
  assert(await evaluate("getComputedStyle(document.querySelector('.composer-select-wrap'), '::after').content === 'none'"));
  for (const [width, height] of [[1440, 900], [1280, 800], [1060, 700]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await settle();
    const layout = await evaluate(`(() => {
      const composer = document.querySelector('.composer').getBoundingClientRect();
      const controls = document.querySelector('.composer-actions').getBoundingClientRect();
      const editor = document.querySelector('.draft-pane').getBoundingClientRect();
      const agent = document.querySelector('.chat-pane').getBoundingClientRect();
      const modes = [...document.querySelectorAll('.mode-switch button')].map(button => button.getBoundingClientRect());
      const title = document.querySelector('.draft-pane .ProseMirror > h1:first-child');
      return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, controlsFit: controls.left >= composer.left && controls.right <= composer.right, editorFirst: editor.right <= agent.left + 1, editorWidth: editor.width, horizontalModes: modes.length === 2 && modes[0].right <= modes[1].left && modes[0].top === modes[1].top, titleSeparated: !title || parseFloat(getComputedStyle(title).borderBottomWidth) > 0, font: getComputedStyle(document.querySelector('.turn-content') || document.body).fontFamily, model: document.querySelector('.model-select').value };
    })()`);
    assert.equal(layout.scrollWidth, width);
    assert(layout.controlsFit, "Composer controls overflow the input");
    assert(await evaluate(`(() => {
      const controls = document.querySelector('.composer-controls').getBoundingClientRect();
      const actions = document.querySelector('.composer-actions').getBoundingClientRect();
      const workspace = document.querySelector('.workspace-picker').getBoundingClientRect();
      const footer = document.querySelector('.composer-footer').getBoundingClientRect();
      return controls.right <= actions.left && workspace.bottom <= innerHeight;
    })()`), "Composer or workspace controls overlap");
    assert(layout.editorFirst, "Editor should be before the right Agent pane");
    assert(layout.horizontalModes, "Sidebar mode buttons should sit horizontally");
    assert(layout.titleSeparated, "Editable title should have a fine divider");
    await evaluate("document.querySelector('[aria-label=\"Hide Agent\"]').click()"); await settle();
    assert(await evaluate(`document.querySelector('.chat-pane').hidden && document.querySelector('.draft-pane').getBoundingClientRect().width > ${layout.editorWidth}`));
    await evaluate("document.querySelector('[aria-label=\"Show Agent\"]').click()"); await settle();
    console.log(JSON.stringify({ mode: "writing", ...layout }));
    const image = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(`artifacts/ui/writing-${width}.png`, Buffer.from(image.data, "base64"));
    await evaluate("document.querySelector('[aria-label=\"Library mode\"]').click()"); await settle();
    await evaluate("[...document.querySelectorAll('.collection-button')].find(button => button.textContent.includes('Drafts')).click()"); await settle();
    await evaluate("document.querySelector('.file-row')?.click()"); await settle();
    assert(await evaluate("document.documentElement.scrollWidth === innerWidth"));
    assert(await evaluate("!document.querySelector('.composer')"));
    if (await evaluate("!!document.querySelector('.file-row')")) {
      assert(await evaluate("[...document.querySelectorAll('.article-actions button')].some(button => button.textContent.includes('Mark published'))"));
      assert(await evaluate("!!document.querySelector('.delete-button') && !document.querySelector('.article-body .is-readonly')"));
    }
    const libraryImage = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(`artifacts/ui/library-${width}.png`, Buffer.from(libraryImage.data, "base64"));
    console.log(JSON.stringify({ mode: "library", width, height, status: "passed" }));
    await evaluate("document.querySelector('[aria-label=\"Writing mode\"]').click()"); await settle();
  }
  assert.deepEqual(errors, []);
  console.log("Renderer checks passed without runtime exceptions.");
} finally {
  await send("Emulation.clearDeviceMetricsOverride");
  ws.close();
}
