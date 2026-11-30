import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

// Run against the isolated fixture workspace, never a user's writing library.
const pages = await (await fetch("http://127.0.0.1:9229/json/list")).json();
const page = pages.find((item) => item.title === "Draft One");
assert(page);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
const pending = new Map();
let sequence = 0;
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    message.error ? reject(message.error) : resolve(message.result);
  }
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
  return result.result.value;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 900));
const click = async (selector) => { assert(await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), selector); await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await settle(); };
try {
  const workspace = await evaluate("window.draftOne.getWorkspace()");
  assert(/draft-one-ui-[^\\/]+[\\/]workspace$/.test(workspace.path), "Requires an isolated draft-one-ui fixture");
  await mkdir("artifacts/ui", { recursive: true });
  await evaluate("document.querySelector('.draft-row').click()"); await settle();
  assert.equal(await evaluate("document.querySelector('.draft-context').textContent"), "Current draft.md");
  for (const width of [1440, 1280, 1060]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await settle();
    assert(await evaluate(`(() => {
      const footer = document.querySelector('.composer-footer').getBoundingClientRect();
      const send = document.querySelector('.send-button').getBoundingClientRect();
      return [...document.querySelectorAll('.composer-select-wrap > span')].every((span) => {
        const rect = span.getBoundingClientRect();
        return span.scrollWidth <= Math.ceil(rect.width) && rect.left >= footer.left && rect.right <= send.left;
      });
    })()`), `Full model labels at ${width}`);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await settle();
  const writing = await send("Page.captureScreenshot", { format: "png" });
  await writeFile("artifacts/ui/writing-context.png", Buffer.from(writing.data, "base64"));
  await click('[aria-label="Library mode"]');
  await evaluate("[...document.querySelectorAll('.collection-button')].find(button => button.textContent.includes('Published')).click()"); await settle();
  await click(".file-row");
  assert(await evaluate("!document.querySelector('.library-location-row') && !document.querySelector('.file-row small')"));
  await evaluate(`(() => {
    const title = document.querySelector('[aria-label="Document title"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Updated published title');
    title.dispatchEvent(new Event('input', { bubbles: true }));
  })()`); await settle();
  assert(await evaluate("window.draftOne.readMarkdown('published/Updated published title.md').then(text => text.startsWith('# Updated published title'))"));
  await evaluate("document.querySelector('.article-body .ProseMirror').focus()");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await send("Input.insertText", { text: "Published content edited in the live editor." }); await settle();
  await click('[aria-label="Save document"]');
  assert(await evaluate("window.draftOne.readMarkdown('published/Updated published title.md').then(text => text.includes('Published content edited in the live editor.'))"));
  const library = await send("Page.captureScreenshot", { format: "png" });
  await writeFile("artifacts/ui/library-editable.png", Buffer.from(library.data, "base64"));
  const openMenu = async () => { await evaluate("document.querySelector('.file-row').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,clientX:180,clientY:300}))"); await settle(); };
  await openMenu();
  await evaluate("[...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent==='Drafts').click()"); await settle();
  assert(await evaluate("window.draftOne.readMarkdown('drafts/Updated published title.md').then(text => text.includes('live editor'))"));
  await openMenu();
  await evaluate("[...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent==='Move to Recycle Bin').click()"); await settle();
  assert(!await evaluate("window.draftOne.listMarkdown().then(files => files.some(file => file.name==='Updated published title.md'))"));
  await openMenu();
  await evaluate("[...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent==='New').click()"); await settle();
  assert(await evaluate("window.draftOne.listMarkdown().then(files => files.some(file => file.name==='Untitled.md' && file.collection==='drafts'))"));
  assert.equal(await evaluate("document.querySelector('.library-error')?.textContent || ''"), "");
  console.log("Passed: file context, full model labels, published editing, title rename, move, recycle bin, and New.");
} finally {
  await send("Emulation.clearDeviceMetricsOverride");
  ws.close();
}
