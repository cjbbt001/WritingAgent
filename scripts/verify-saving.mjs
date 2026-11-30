import assert from "node:assert/strict";

// Use a disposable workspace and the real Milkdown editor.
const pages = await (await fetch(`${process.env.DRAFT_ONE_DEBUG_URL || "http://127.0.0.1:9229"}/json/list`)).json();
const page = pages.find((item) => item.title === "Draft One");
assert(page);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
const pending = new Map();
let sequence = 0;
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  message.error ? request.reject(message.error) : request.resolve(message.result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
  return result.result.value;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 1200));
const waitFor = async (expression) => {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.fail(expression);
};
const clickText = async (selector) => {
  const point = await evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    const range = document.createRange(); range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    return {x: rect.left + 4, y: rect.top + rect.height / 2};
  })()`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
};
const key = async (key, code, modifiers = 0) => {
  const windowsVirtualKeyCode = { End: 35, s: 83 }[key];
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers, windowsVirtualKeyCode });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers, windowsVirtualKeyCode });
};
const selectionTag = () => evaluate("window.getSelection().anchorNode.parentElement.tagName");
try {
  const workspace = await evaluate("window.draftOne.getWorkspace()");
  assert(/draft-one-ui-[^\\/]+[\\/]workspace$/.test(workspace.path), "Requires a disposable fixture workspace");
  await evaluate("window.draftOne.listMarkdown().then(files => window.draftOne.saveMarkdown(files.find(file => file.collection === 'drafts').path, '# Typing\\r\\n\\r\\nOriginal body.\\r\\n'))");
  await send("Page.reload");
  await waitFor("!!document.querySelector('.draft-row')");
  await evaluate("document.querySelector('.draft-row').click()"); await settle();
  await evaluate("window.__originalEditor = document.querySelector('.draft-pane .ProseMirror'); true");
  await clickText(".draft-pane .ProseMirror h1");
  assert.equal(await selectionTag(), "H1", "Mouse selects the title");
  await key("End", "End");
  await send("Input.insertText", { text: " renamed" }); await settle();
  await waitFor("!!document.querySelector('[aria-label=\"Draft saved\"]')");
  assert(await evaluate("window.__originalEditor === document.querySelector('.draft-pane .ProseMirror')"), "Title rename must preserve editor instance");
  assert.equal(await selectionTag(), "H1", "Title rename must preserve selection");
  assert(await evaluate("document.querySelector('[aria-label=\"Draft saved\"]') !== null"), "Title autosave is clean");
  await clickText(".draft-pane .ProseMirror p");
  assert.equal(await selectionTag(), "P", "Mouse switches from title to body");
  await key("End", "End");
  await send("Input.insertText", { text: " Unsaved body." }); await settle();
  assert(await evaluate("!!document.querySelector('[aria-label=\"Save draft\"] .lucide-circle')"), "Unsaved circle");
  const draftPath = await evaluate("document.querySelector('.draft-context').textContent");
  assert(await evaluate(`window.draftOne.readMarkdown(${JSON.stringify(`drafts/${draftPath}`)}).then(text => !text.includes('Unsaved body.'))`), "Body is not saved on each edit");
  await clickText(".draft-pane .ProseMirror h1");
  assert.equal(await selectionTag(), "H1", "Mouse switches back to title");
  await key("End", "End");
  await send("Input.imeSetComposition", { text: "zhongwen", selectionStart: 8, selectionEnd: 8 }); await settle();
  assert.equal(await evaluate("document.querySelector('.draft-context').textContent"), draftPath, "IME must not save partial pinyin");
  await send("Input.insertText", { text: "中文" }); await settle();
  await waitFor("document.querySelector('.draft-context').textContent.includes('中文')");
  assert(await evaluate("document.querySelector('.draft-context').textContent.includes('中文')"), "Committed Chinese title is saved");
  assert(await evaluate("window.__originalEditor === document.querySelector('.draft-pane .ProseMirror')"), "IME title rename preserves editor");
  const renamedPath = await evaluate("document.querySelector('.draft-context').textContent");
  assert(await evaluate(`window.draftOne.readMarkdown(${JSON.stringify(`drafts/${renamedPath}`)}).then(text => !text.includes('Unsaved body.'))`), "Title autosave preserves unsaved body");
  await key("s", "KeyS", 2); await settle();
  await waitFor("!!document.querySelector('[aria-label=\"Draft saved\"]')");
  assert(await evaluate("!!document.querySelector('[aria-label=\"Draft saved\"] .lucide-check')"), "Manual save check");
  assert(await evaluate(`window.draftOne.readMarkdown(${JSON.stringify(`drafts/${renamedPath}`)}).then(text => text.includes('Unsaved body.'))`), "Ctrl+S saves the body");
  await clickText(".draft-pane .ProseMirror p");
  await key("End", "End");
  await send("Input.insertText", { text: " Immediate save." });
  await key("s", "KeyS", 2);
  await waitFor("!!document.querySelector('[aria-label=\"Draft saved\"]')");
  assert(await evaluate(`window.draftOne.readMarkdown(${JSON.stringify(`drafts/${renamedPath}`)}).then(text => text.includes('Immediate save.'))`), "Immediate Ctrl+S includes the latest input");
  assert.equal(await evaluate("document.querySelector('.error-banner')?.textContent || ''"), "");
  console.log("Passed: real mouse cursor switching, stable title rename, Chinese IME, title-only autosave, unsaved body circle, Ctrl+S check.");
} finally { ws.close(); }
