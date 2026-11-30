import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import electron from "electron";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const fixture = await mkdtemp(path.join(os.tmpdir(), "draft-one-ui-"));
const userData = path.join(fixture, "data");
const workspace = path.join(fixture, "workspace");
const drafts = path.join(workspace, "library", "drafts");
const published = path.join(workspace, "library", "published");
await Promise.all([mkdir(userData), mkdir(path.join(drafts, "Nested"), { recursive: true }), mkdir(published, { recursive: true })]);
await writeFile(path.join(userData, "workspace.json"), JSON.stringify({ path: workspace }));
const apiRequests = [];
const titleRequests = [];
let releaseReview;
const reviewPaused = new Promise(resolve => { releaseReview = resolve; });
const api = createServer(async (request, response) => {
  if (request.url.endsWith("/models")) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ data: [{ id: "same-model", supported_reasoning_efforts: ["none", "high"] }, { id: "extra-model" }] }));
    return;
  }
  let received = "";
  for await (const chunk of request) received += chunk;
  const payload = JSON.parse(received);
  const titling = payload.model === "title-model";
  if (titling) titleRequests.push({ url: request.url, messages: payload.messages });
  else {
    apiRequests.push({ url: request.url, model: payload.model, effort: payload.reasoning_effort });
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (delta, finish) => response.write("data: " + JSON.stringify({ id: "mock", object: "chat.completion.chunk", model: payload.model, choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n");
  chunk({ role: "assistant" }, null);
  const latestUser = payload.messages.findLast(message => message.role === "user");
  const prompt = JSON.stringify(latestUser?.content ?? "");
  const parallel = prompt.includes("Reply in the other session.");
  const followUp = payload.messages.at(-1)?.role === "tool";
  const review = prompt.includes("Revise the selected body.");
  const auto = prompt.includes("Write automatically.");
  const conflict = prompt.includes("Check draft conflict.");
  const rewrite = prompt.includes("Rewrite the whole draft.");
  const edits = review
    ? [
        { old_text: "Original body with old details.", new_text: "AI revised body with fresh details." },
        { old_text: "Change this too.", new_text: "Adjacent rewrite." },
        { old_text: "Another old paragraph.", new_text: "Another proposed paragraph." },
      ]
    : auto
      ? [{ old_text: "Another old paragraph.", new_text: "Automatically revised paragraph." }]
      : conflict
        ? [{ old_text: "Automatically revised paragraph.", new_text: "Conflicting revision." }]
        : rewrite
          ? [{ title: "Fixture", content: "# Fixture\n\nWhole-draft proposal.\n" }]
          : [];
  if (!titling && edits.length && !followUp) {
    if (review) {
      assert(prompt.includes("Selected passage and surrounding text"));
      await reviewPaused;
    }
    if (conflict) await writeFile(path.join(workspace, "library", draftPath), (await readFile(path.join(workspace, "library", draftPath), "utf8")).replace("Automatically revised paragraph.", "User-edited paragraph."));
    chunk({ tool_calls: edits.map((edit, index) => ({
      index, id: "edit_fixture_" + index, type: "function",
      function: { name: rewrite ? "write_draft" : "edit_draft", arguments: JSON.stringify(edit) },
    })) }, null);
    chunk({}, "tool_calls");
  } else {
    const reply = parallel ? (titling ? "Parallel conversation" : "Parallel reply.") : (
      titling ? "Opening conversation" : review ? "Paragraph review ready." : "Review ready."
    );
    chunk({ content: reply }, null);
    chunk({}, "stop");
  }
  response.end("data: [DONE]\n\n");
});
await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
const profiles = ["first", "second"].map(id => ({
  id, name: id, provider: "custom", baseUrl: "http://127.0.0.1:" + api.address().port + "/" + id + "/v1",
  model: "same-model",
  availableModels: id === "second" ? ["title-model"] : [],
  modelCapabilities: id === "second" ? [{ id: "same-model", thinkingLevelMap: { off: "default", low: "low" } }] : [],
}));
await writeFile(path.join(userData, "settings.json"), JSON.stringify({ version: 2, activeProfileId: "first", thinkingLevel: "off", profiles, ui: { language: "en" } }));
const draftPath = "drafts/Nested/Fixture.md";
await writeFile(path.join(drafts, "Nested", "Fixture.md"), "# Fixture\n\nOriginal body with old details.\n\nChange this too.\n\nLeave this paragraph.\n\nAnother old paragraph.\n\n| A | B |\n| - | - |\n| x | y |\n\n~~deleted~~\n\n- [x] Done\n");

const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const installedApp = env.DRAFT_ONE_TEST_EXE;
const child = spawn(installedApp || electron, [...(installedApp ? [] : [appRoot]), "--headless", "--remote-debugging-port=0", "--user-data-dir=" + userData], {
  cwd: appRoot, windowsHide: true, env, stdio: ["ignore", "ignore", "pipe"],
});
const exited = once(child, "exit");
let chromeLogs = "";
child.stderr.on("data", data => { chromeLogs += String(data); });
let socket;

async function until(check, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error("Timed out: " + label + "\n" + chromeLogs.slice(-2000));
}

try {
  const port = await until(() => chromeLogs.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1], "Electron DevTools");
  const debugUrl = "http://127.0.0.1:" + port;
  const page = await until(async () => {
    const pages = await fetch(debugUrl + "/json/list").then(r => r.json()).catch(() => []);
    return pages.find(page => page.type === "page" && page.title === "Draft One");
  }, "renderer");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const pending = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
    return result.result.value;
  };
  const waitFor = expression => until(() => evaluate(expression), expression);
  await waitFor("!!document.querySelector('.draft-row')");
  await evaluate("document.querySelector('.titlebar button').click()");
  await waitFor("!document.querySelector('.workspace-sidebar') && document.querySelector('.titlebar button').title === 'Show sidebar'");
  await evaluate("document.querySelector('.titlebar button').click()");
  await waitFor("!!document.querySelector('.workspace-sidebar')");
  await evaluate("document.querySelector('.agent-pane-header button').click()");
  await waitFor("document.querySelector('.chat-pane').hidden && !!document.querySelector('.draft-pane [aria-label=\"Show Agent\"]')");
  await evaluate("document.querySelector('.draft-pane [aria-label=\"Show Agent\"]').click()");
  await waitFor("!document.querySelector('.chat-pane').hidden && !document.querySelector('.writing-view .view-toolbar')");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.conversation-scroll'), '::-webkit-scrollbar').width"), "7px");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.draft-row time')).display"), "none");
  await send("DOM.enable");
  await send("CSS.enable");
  const { root: documentRoot } = await send("DOM.getDocument");
  const { nodeId: draftRowId } = await send("DOM.querySelector", { nodeId: documentRoot.nodeId, selector: ".draft-row" });
  await send("CSS.forcePseudoState", { nodeId: draftRowId, forcedPseudoClasses: ["hover"] });
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.draft-row time')).display"), "block");
  await send("CSS.forcePseudoState", { nodeId: draftRowId, forcedPseudoClasses: [] });
  await evaluate("document.querySelector('.rail-button').click()");
  await waitFor("!!document.querySelector('.settings-screen option[value=light]')");
  await evaluate("(() => { const theme = document.querySelector('.settings-screen option[value=light]').parentElement; theme.value = 'light'; theme.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await waitFor("document.documentElement.dataset.theme === 'light'");
  assert.equal(await evaluate("getComputedStyle(document.body).backgroundColor"), "rgb(248, 248, 247)");
  await evaluate("document.querySelectorAll('.settings-tabs button')[1].click()");
  await waitFor("!!document.querySelector('.settings-screen input[type=range]')");
  await evaluate("(() => { const size = Array.from(document.querySelectorAll('.setting-row')).find(row => row.textContent.includes('Agent font size')).querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(size, '20'); size.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await waitFor("getComputedStyle(document.querySelector('.composer textarea')).fontSize === '20px'");
  const titleValue = JSON.stringify(["second", "title-model"]);
  await evaluate("(() => { const model = Array.from(document.querySelectorAll('.setting-row')).find(row => row.textContent.includes('Session title model')).querySelector('select'); model.value = " + JSON.stringify(titleValue) + "; model.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await waitFor("window.draftOne.getAppSettings().then(settings => settings.ui.sessionTitleModel?.model === 'title-model')");
  await evaluate("document.querySelectorAll('.settings-tabs button')[2].click()");
  await waitFor("!!document.querySelector('.fetch-models')");
  await evaluate("document.querySelector('.fetch-models').click()");
  await waitFor("Array.from(document.querySelectorAll('.add-model-select option')).some(option => option.value === 'extra-model')");
  await evaluate("(() => { const select = document.querySelector('.add-model-select'); select.value = 'extra-model'; select.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await waitFor("document.querySelectorAll('.profile-model-row').length === 2");
  assert.equal(await evaluate("document.querySelector('.model-thinking-levels button[aria-pressed=true]')?.textContent"), "Off");
  await evaluate("document.querySelectorAll('.dialog-footer .subtle-button')[1].click()");
  await waitFor("document.querySelector('.settings-status')?.textContent === 'Saved'");
  await evaluate("document.querySelector('.dialog-header .icon-button').click()");
  await waitFor("Array.from(document.querySelectorAll('.model-select option')).some(option => option.textContent === 'extra-model')");
  assert.deepEqual(await evaluate("Array.from(document.querySelector('.thinking-select').options, option => option.value)"), ["off", "high"]);
  await evaluate("document.querySelector('.draft-row').click()");
  await waitFor("!!document.querySelector('.ProseMirror table') && !!document.querySelector('.ProseMirror s, .ProseMirror del') && !!document.querySelector('.ProseMirror [data-checked]')");
  const typePrompt = async text => {
    await evaluate("(() => { const input = document.querySelector('.composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, " + JSON.stringify(text) + "); input.dispatchEvent(new Event('input', {bubbles:true})); })()");
  };
  const pressComposer = (key) => evaluate("document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown', {key:" + JSON.stringify(key) + ", bubbles:true}))");
  const sendPrompt = async text => {
    await typePrompt(text);
    await waitFor("!document.querySelector('.send-button')?.disabled");
    await evaluate("document.querySelector('.send-button').click()");
  };
  await sendPrompt("Say hello.");
  await until(() => apiRequests.length && evalReady(), "first endpoint answered");
  async function evalReady() {
    return evaluate("document.querySelector('.turn.assistant')?.textContent.includes('Review ready.') && !document.querySelector('.send-button.stop')");
  }
  assert.deepEqual(apiRequests[0], { url: "/first/v1/chat/completions", model: "same-model", effort: "none" });
  await waitFor("document.querySelector('.agent-pane-header .pane-title').textContent === 'Opening conversation'");
  assert.equal(titleRequests.length, 1);
  assert.equal(titleRequests[0].url, "/second/v1/chat/completions");
  assert.deepEqual(titleRequests[0].messages.filter(message => message.role === "user").map(message => message.content), ["Say hello."]);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.turn-content')).fontSize"), "20px");
  await typePrompt("/model");
  await waitFor("document.querySelector('.composer-commands code')?.textContent === '/model'");
  await pressComposer("Enter");
  await waitFor("Array.from(document.querySelectorAll('.composer-commands button')).some(option => option.textContent === 'same-modelsecond')");
  await typePrompt("/model second/same-model");
  await pressComposer("Enter");
  await waitFor("window.draftOne.getModelSummary().then(summary => summary.activeProfileId === 'second')");
  await waitFor("!document.querySelector('.model-select').disabled");
  assert.deepEqual(await evaluate("Array.from(document.querySelector('.thinking-select').options, option => option.value)"), ["off", "low"]);
  await typePrompt("/thinking low");
  await pressComposer("Enter");
  await waitFor("window.draftOne.getModelSummary().then(summary => summary.thinkingLevel === 'low')");
  await evaluate("(() => { const editor = document.querySelector('.ProseMirror'); const body = editor.querySelector('p').firstChild; editor.focus(); window.getSelection().setBaseAndExtent(body, 0, body, body.length); document.dispatchEvent(new Event('selectionchange')); })()");
  await delay(150);
  await evaluate("document.querySelector('.ProseMirror').dispatchEvent(new MouseEvent('mouseup', {bubbles:true}))");
  await waitFor("document.querySelector('.selection-reference summary')?.textContent === 'Selected passage'");
  assert.equal(await evaluate("document.querySelector('.composer textarea').value"), "");
  assert.equal(await evaluate("!!document.querySelector('.selection-actions')"), false);
  await evaluate("document.querySelector('.selection-reference summary').click()");
  assert.equal(await evaluate("document.querySelector('.selection-reference blockquote').textContent"), "Original body with old details.");
  await sendPrompt("Revise the selected body.");
  await until(() => apiRequests.length > 1, "review request in progress");
  await waitFor("!!document.querySelector('.send-button.stop')");
  await evaluate("document.querySelector('.draft-row').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}))");
  await waitFor("!!document.querySelector('.file-context-menu .danger')");
  await evaluate("document.querySelector('.agent-pane-header .pane-title').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}))");
  await waitFor("!!document.querySelector('.session-context-menu .danger')");
  const concurrentFile = await evaluate("window.draftOne.createDraft('Parallel fixture')");
  await waitFor("Array.from(document.querySelectorAll('.draft-row')).some(row => row.textContent.includes('Parallel fixture'))");
  const openDraft = title => evaluate("Array.from(document.querySelectorAll('.draft-row')).find(row => row.textContent.includes(" + JSON.stringify(title) + ")).click()");
  await openDraft("Parallel fixture");
  await waitFor("document.querySelector('.draft-pane h1')?.textContent === 'Parallel fixture'");
  assert.equal(await evaluate("document.querySelector('.draft-pane .ProseMirror').contentEditable"), "true");
  await evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'New session').click()");
  await waitFor("document.querySelector('.agent-pane-header .pane-title').textContent === 'New session' && !document.querySelector('.send-button.stop')");
  await sendPrompt("Reply in the other session.");
  await waitFor("document.querySelector('.turn.assistant')?.textContent.includes('Parallel reply.') && !document.querySelector('.send-button.stop')");
  const pausedRequestCount = apiRequests.length;
  releaseReview();
  await until(() => apiRequests.length > pausedRequestCount, "review finished in the background");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.turn.assistant .turn-content'), turn => turn.textContent)"), ["Parallel reply."]);
  await evaluate("Array.from(document.querySelectorAll('.sessions-group button')).find(button => button.textContent.includes('Opening conversation')).click()");
  await waitFor("document.querySelector('.agent-pane-header .pane-title').textContent === 'Opening conversation' && document.querySelector('.draft-pane h1')?.textContent === 'Parallel fixture'");
  await openDraft("Fixture");
  await waitFor("document.querySelectorAll('.ProseMirror .paragraph-review').length === 2").catch(async (error) => {
    console.error(await evaluate("({ draft: document.querySelector('.draft-pane')?.innerText, editor: document.querySelector('.ProseMirror')?.innerHTML, error: document.querySelector('.inline-error')?.textContent })"));
    throw error;
  });
  assert.deepEqual(apiRequests[1], { url: "/second/v1/chat/completions", model: "same-model", effort: "low" });
  assert.match(await readFile(path.join(workspace, "library", draftPath), "utf8"), /Original body/);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.review-panel')).display"), "none");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.review-original[data-review-group=\"0\"]'), block => block.textContent)"), ["Original body with old details.", "Change this too."]);
  assert.equal(await evaluate("document.querySelector('.paragraph-review').previousElementSibling.textContent"), "Change this too.");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.review-original')).textDecorationLine"), "none");
  const hoverReview = () => evaluate("document.querySelector('.review-original').dispatchEvent(new MouseEvent('mouseover', {bubbles:true}))");
  await hoverReview();
  await waitFor("getComputedStyle(document.querySelector('.review-panel')).display === 'block'");
  assert.match(await evaluate("document.querySelector('.review-preview').textContent"), /AI revised body with fresh details.*Adjacent rewrite/s);
  await evaluate("document.querySelector('.review-panel .primary-button').click()");
  await waitFor("document.querySelectorAll('.ProseMirror .paragraph-review').length === 1 && !document.querySelector('.review-panel .subtle-button').disabled");
  assert.match(await readFile(path.join(workspace, "library", draftPath), "utf8"), /AI revised body with fresh details.*Adjacent rewrite.*Another old paragraph/s);
  await hoverReview();
  await evaluate("document.querySelector('.review-panel .subtle-button').click()");
  await waitFor("!document.querySelector('.paragraph-review')");
  assert.match(await readFile(path.join(workspace, "library", draftPath), "utf8"), /Another old paragraph/);
  const setEditMode = mode => evaluate("(() => { const select = document.querySelector('.edit-mode-select'); select.value = " + JSON.stringify(mode) + "; select.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await sendPrompt("Rewrite the whole draft.");
  await waitFor("document.querySelectorAll('.paragraph-review').length === 1 && !document.querySelector('.send-button.stop')");
  await hoverReview();
  assert.match(await evaluate("document.querySelector('.review-preview').textContent"), /Whole-draft proposal/);
  await evaluate("document.querySelector('.review-panel .subtle-button').click()");
  await waitFor("!document.querySelector('.paragraph-review')");
  assert.equal(await evaluate("document.querySelector('.edit-mode-select').value"), "review");
  await setEditMode("auto");
  await waitFor("window.draftOne.getAppSettings().then(settings => settings.ui.draftEditMode === 'auto')");
  await sendPrompt("Write automatically.");
  await waitFor("document.querySelector('.ProseMirror').textContent.includes('Automatically revised paragraph.') && !document.querySelector('.draft-review-bar')");
  assert.match(await readFile(path.join(workspace, "library", draftPath), "utf8"), /Automatically revised paragraph/);
  await sendPrompt("Check draft conflict.");
  await waitFor("!document.querySelector('.send-button.stop') && !!document.querySelector('.draft-review-bar') && !document.querySelector('.draft-review-bar button:last-child').disabled");
  assert.match(await readFile(path.join(workspace, "library", draftPath), "utf8"), /User-edited paragraph/);
  await evaluate("document.querySelector('.draft-review-bar button:last-child').click()");
  await waitFor("!document.querySelector('.draft-review-bar')");
  await setEditMode("review");
  await evaluate("window.draftOne.deleteMarkdown(" + JSON.stringify(concurrentFile.path) + ")");
  console.log("Passed: background generation, draft/session menus and navigation, grouped and whole-draft review, automatic writing and conflict handling.");
  await evaluate("(() => { const editor = document.querySelector('.ProseMirror'); const body = editor.querySelector('p').firstChild; editor.focus(); window.getSelection().collapse(body, 4); document.dispatchEvent(new Event('selectionchange')); })()");
  await waitFor("window.getSelection()?.anchorNode?.parentElement?.tagName === 'P'");
  await delay(150);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";
  await evaluate("(() => { const transfer = new DataTransfer(); transfer.items.add(new File([Uint8Array.from(atob(" + JSON.stringify(png) + "), c => c.charCodeAt(0))], 'pixel.png', {type:'image/png'})); document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', {bubbles:true, cancelable:true, clipboardData:transfer})); })()");
  await waitFor("!!document.querySelector('.ProseMirror img[src^=\"data:image/png\"]')");
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', {key:'s', ctrlKey:true}))");
  await until(async () => (await readFile(path.join(workspace, "library", draftPath), "utf8").catch(() => "")).includes("../../assets/"), "Markdown image saved");
  await send("Page.reload");
  await waitFor("!!document.querySelector('.draft-row')");
  await waitFor("document.documentElement.dataset.theme === 'light'");
  await evaluate("document.querySelector('.draft-row').click()");
  await waitFor("!!document.querySelector('.ProseMirror img[src^=\"data:image/png\"]')");
  const moved = await evaluate("window.draftOne.moveMarkdown(" + JSON.stringify(draftPath) + ", 'published')");
  assert.equal(moved.path, "published/Fixture.md");
  assert.match(await readFile(path.join(published, "Fixture.md"), "utf8"), /\]\(\.\.\/assets\//);
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', {key:'k', ctrlKey:true}))");
  await waitFor("!!document.querySelector('.quick-search button')");
  await evaluate("Array.from(document.querySelectorAll('.quick-search button')).find(button => button.textContent.includes('published/Fixture.md')).click()");
  await waitFor("!!document.querySelector('.article-body .ProseMirror img[src^=\"data:image/png\"]')");
  console.log("Passed: GFM, image paste, re-open, publish, and image preview through quick search.");

  await evaluate("window.draftOne.createDraft('Typing fixture')");
  await evaluate("document.querySelector('[aria-label=\"Writing mode\"]').click()");
  await waitFor("!!document.querySelector('.draft-row')");
  const saving = spawn(process.execPath, [path.join(appRoot, "scripts", "verify-saving.mjs")], {
    cwd: appRoot, windowsHide: true, env: { ...env, DRAFT_ONE_DEBUG_URL: debugUrl }, stdio: "inherit",
  });
  assert.equal((await once(saving, "exit"))[0], 0);

  const sessionsBefore = (await evaluate("window.draftOne.listSessions()")).length;
  const requestsBefore = apiRequests.length;
  await typePrompt("/thinking low");
  await pressComposer("Enter");
  await waitFor("window.draftOne.getModelSummary().then(summary => summary.thinkingLevel === 'low')");
  await typePrompt("/new");
  await waitFor("document.querySelector('.composer-commands code')?.textContent === '/new'");
  await pressComposer("Enter");
  await waitFor("window.draftOne.listSessions().then(sessions => sessions.length === " + (sessionsBefore + 1) + ")");
  await typePrompt("/name Slash fixture");
  await pressComposer("Enter");
  await waitFor("document.querySelector('.session-dialog input')?.value === 'Slash fixture'");
  await evaluate("document.querySelector('.session-dialog .primary-button').click()");
  await waitFor("document.querySelector('.agent-pane-header .pane-title').textContent === 'Slash fixture'");
  await typePrompt("/resume");
  await pressComposer("Enter");
  await waitFor("document.querySelector('.composer-commands button code')?.textContent === 'Opening conversation'");
  await pressComposer("Enter");
  await waitFor("document.querySelector('.agent-pane-header .pane-title').textContent === 'Opening conversation'");
  await waitFor("!!document.querySelector('.turn.assistant')");
  await evaluate("Object.defineProperty(navigator.clipboard, 'writeText', { value: async text => { window.copiedReply = text; }, configurable: true })");
  await typePrompt("/copy");
  await pressComposer("Enter");
  await waitFor("window.copiedReply === 'Review ready.'");
  await typePrompt("/settings");
  await pressComposer("Enter");
  await waitFor("document.querySelector('.settings-screen h1')?.textContent === 'General'");
  await evaluate("document.querySelector('.settings-screen .dialog-header button').click()");
  assert.equal(apiRequests.length, requestsBefore);
  await evaluate("document.querySelector('.agent-pane-header .pane-title').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}))");
  await waitFor("!!document.querySelector('.session-context-menu .danger')");
  await evaluate("document.querySelector('.session-context-menu .danger').click()");
  await waitFor("window.draftOne.listSessions().then(sessions => sessions.length === " + sessionsBefore + ")");
  assert.equal(await evaluate("!!document.querySelector('.session-dialog')"), false);
  await evaluate("document.querySelector('.draft-row').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}))");
  await waitFor("!!document.querySelector('.file-context-menu .danger')");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.file-context-menu [role=menuitem]'), item => item.textContent.trim())"), ["Delete"]);
  await evaluate("document.querySelector('.file-context-menu .danger').click()");
  await waitFor("window.draftOne.listMarkdown().then(files => !files.some(file => file.collection === 'drafts'))");
  console.log("Passed: theme persistence, pane controls, slash commands, and writing-mode context menus.");
} finally {
  releaseReview();
  socket?.close();
  api.closeAllConnections();
  await new Promise(resolve => api.close(resolve));
  child.kill();
  await exited.catch(() => {});
  assert.equal(path.dirname(fixture), os.tmpdir());
  assert.match(path.basename(fixture), /^draft-one-ui-/);
  await rm(fixture, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
