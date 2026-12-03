// @vitest-environment jsdom
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvent, DraftOneApi, MarkdownFile } from "../shared/types";
import App from "./App";

vi.mock("./MarkdownEditor", () => ({ MarkdownEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) => <textarea aria-label="Draft editor" value={value} onChange={(event) => onChange(event.target.value)} /> }));
const listeners = new Set<(event: AgentEvent) => void>();
const session = { id: "test-session", title: "New session", updatedAt: new Date(2026, 10, 16, 12).getTime() };

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  window.draftOne = {
    getWorkspace: vi.fn().mockResolvedValue({ path: "E:/writing", libraryPath: "E:/writing/library" }),
    getAppSettings: vi.fn().mockResolvedValue({ ui: { language: "en", autoSaveMinutes: 10 } }),
    getModelSummary: vi.fn().mockResolvedValue({ provider: "deepseek", model: "deepseek-flash", thinkingLevel: "medium", thinkingLevels: ["off", "medium", "high"], activeProfileId: "first", profiles: [{id: "first", name: "DeepSeek", model: "deepseek-flash", availableModels: ["deepseekv4-flash1017"]}, {id: "second", name: "Local", model: "deepseekv4-flash1017", availableModels: []}] }),
    listMarkdown: vi.fn().mockResolvedValue([]),
    searchMarkdown: vi.fn().mockResolvedValue([]),
    listDraftEdits: vi.fn().mockResolvedValue([]),
    listSessions: vi.fn().mockResolvedValue([session]),
    getMessages: vi.fn().mockResolvedValue([]),
    onWorkspaceChanged: vi.fn(() => () => {}),
    onAgentEvent: vi.fn((listener) => { listeners.add(listener); return () => listeners.delete(listener); }),
    sendMessage: vi.fn().mockResolvedValue(undefined),
    attachDraft: vi.fn().mockResolvedValue(undefined),
    setActiveProfile: vi.fn().mockResolvedValue(undefined),
    setThinkingLevel: vi.fn().mockResolvedValue(undefined),
  } as unknown as DraftOneApi;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("commits one streamed response once under StrictMode, including duplicate done events", async () => {
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole("textbox", { name: "Message Draft One" });
  fireEvent.change(screen.getByRole("textbox", { name: "Message Draft One" }), { target: { value: "hello" } });
  fireEvent.click(screen.getByTitle("Send message"));
  await waitFor(() => expect(window.draftOne.sendMessage).toHaveBeenCalledWith(session.id, "hello", undefined, "review", null, "E:/writing"));
  act(() => {
    for (const listener of listeners) {
      listener({ type: "text", text: "A single response" });
      listener({ type: "done" });
      listener({ type: "done" });
    }
  });
  expect(screen.getAllByText("A single response")).toHaveLength(1);
  expect(document.querySelector(".turn.assistant .turn-role")?.textContent).toBe("deepseek-flash · Medium");
});

it("keeps model and thinking controls in the composer and submits selection through IPC", async () => {
  render(<App />);
  const model = await screen.findByRole("combobox", { name: "Model" });
  const thinking = screen.getByRole("combobox", { name: "Thinking strength" });
  expect(model.closest(".composer-footer")).toBeTruthy();
  expect(thinking.closest(".composer-footer")).toBeTruthy();
  expect(model.closest(".composer-controls")).toBeTruthy();
  expect(thinking.closest(".composer-controls")).toBeTruthy();
  expect(document.querySelector(".view-toolbar select")).toBeNull();
  expect(model.querySelectorAll("optgroup")).toHaveLength(2);
  expect(model.querySelector('option[value="deepseek-chat"]')).toBeNull();
  fireEvent.change(model, { target: { value: JSON.stringify(["second", "deepseekv4-flash1017"]) } });
  await waitFor(() => expect(window.draftOne.setActiveProfile).toHaveBeenCalledWith("second", "deepseekv4-flash1017", session.id));
  await waitFor(() => expect(thinking.hasAttribute("disabled")).toBe(false));
  fireEvent.change(thinking, { target: { value: "high" } });
  await waitFor(() => expect(window.draftOne.setThinkingLevel).toHaveBeenCalledWith("high"));
});

it("switches sidebar drafts after saving edits and attaches the selected draft to the session", async () => {
  const drafts: MarkdownFile[] = ["First", "Second"].map((title) => ({ path: `drafts/${title}.md`, name: `${title}.md`, title, excerpt: "", modifiedAt: 1, collection: "drafts" }));
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue(drafts);
  window.draftOne.readMarkdown = vi.fn(async (path) => path === drafts[0].path ? "First text" : "Second text");
  window.draftOne.saveMarkdown = vi.fn(async (path) => drafts.find((file) => file.path === path)!);
  window.draftOne.attachDraft = vi.fn().mockResolvedValue(undefined);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "First" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toBe("First text"));
  fireEvent.change(editor, { target: { value: "Edited first" } });
  fireEvent.click(screen.getByRole("button", { name: "Second" }));
  await waitFor(() => expect((screen.getByRole("textbox", { name: "Draft editor" }) as HTMLTextAreaElement).value).toBe("Second text"));
  expect(window.draftOne.saveMarkdown).toHaveBeenCalledWith(drafts[0].path, "Edited first", "First text");
  expect(window.draftOne.attachDraft).toHaveBeenLastCalledWith(session.id, drafts[1].path);
  expect(screen.getByRole("button", { name: "Second" }).getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector(".draft-context")?.textContent).toBe("Second.md");
  expect(screen.getByRole("button", { name: "Draft saved" }).textContent).toBe("");
  expect(screen.getByRole("button", { name: "Choose workspace" }).closest(".workspace-sidebar")).toBeTruthy();
  expect(document.querySelector(".composer-workspace")).toBeNull();
});

it("keeps the open draft when creating a separate session", async () => {
  const draft: MarkdownFile = { path: "drafts/Current.md", name: "Current.md", title: "Current", excerpt: "", modifiedAt: 1, collection: "drafts" };
  const created = { id: "new-session", title: "New session", updatedAt: 2 };
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Current\n\nDraft stays open.");
  window.draftOne.createSession = vi.fn().mockResolvedValue(created);
  window.draftOne.attachDraft = vi.fn().mockResolvedValue(undefined);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Current" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toContain("Draft stays open."));
  fireEvent.click(document.querySelector(".sidebar-create-actions .sidebar-action")!);
  await waitFor(() => expect(window.draftOne.attachDraft).toHaveBeenCalledWith(created.id, draft.path));
  expect((screen.getByRole("textbox", { name: "Draft editor" }) as HTMLTextAreaElement).value).toContain("Draft stays open.");
  expect(screen.getByRole("button", { name: "Current" }).getAttribute("aria-pressed")).toBe("true");
});

it("deletes a session immediately from its context menu", async () => {
  let deleted = false;
  window.draftOne.deleteSession = vi.fn(async () => { deleted = true; });
  window.draftOne.listSessions = vi.fn(async () => deleted ? [] : [session]);
  render(<App />);
  const sessionRow = await screen.findByText("New session", { selector: ".sessions-group .sidebar-row span" }).then(node => node.closest("button")!);
  fireEvent.contextMenu(sessionRow);
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  await waitFor(() => expect(window.draftOne.deleteSession).toHaveBeenCalledWith(session.id));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps historical response identities when the selected model changes", async () => {
  vi.mocked(window.draftOne.getMessages).mockResolvedValue([{ role: "assistant", text: "Earlier answer", model: "earlier-model", thinkingLevel: "low" }]);
  render(<App />);
  await screen.findByText("Earlier answer");
  fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: JSON.stringify(["second", "deepseekv4-flash1017"]) } });
  await waitFor(() => expect(window.draftOne.setActiveProfile).toHaveBeenCalled());
  expect(document.querySelector(".turn.assistant .turn-role")?.textContent).toBe("earlier-model · Low");
});

it("places the editor before the right Agent pane and hides the Agent without clearing input", async () => {
  render(<App />);
  const input = await screen.findByRole("textbox", { name: "Message Draft One" });
  const columns = document.querySelector(".writing-columns")!;
  expect(columns.children[0].classList.contains("draft-pane")).toBe(true);
  expect(columns.children[1].classList.contains("chat-pane")).toBe(true);
  fireEvent.change(input, { target: { value: "Keep this unsent prompt" } });
  fireEvent.click(screen.getByRole("button", { name: "Hide Agent" }));
  expect(document.querySelector(".chat-pane")?.hasAttribute("hidden")).toBe(true);
  expect(document.querySelector(".draft-pane")).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Message Draft One" })).toBeNull();
  const show = screen.getByRole("button", { name: "Show Agent" });
  expect(show.textContent).toBe("");
  fireEvent.click(show);
  expect((screen.getByRole("textbox", { name: "Message Draft One" }) as HTMLTextAreaElement).value).toBe("Keep this unsent prompt");
});

it("uses segmented mode navigation and displays icon-free session names with numeric dates", async () => {
  render(<App />);
  const libraryButton = await screen.findByRole("button", { name: "Library mode" });
  const studioButton = screen.getByRole("button", { name: "Studio mode" });
  const modeGroup = screen.getByRole("group", { name: "Workspace mode" });
  expect(modeGroup.closest(".sidebar-section-heading")).toBeTruthy();
  expect(document.querySelector(".activity-rail")).toBeNull();
  expect(document.querySelector(".sidebar-bottom .sidebar-settings-button")).toBeTruthy();
  expect(document.querySelector(".sidebar-row svg")).toBeNull();
  expect(document.querySelector(".sidebar-row time")?.textContent).toBe("11.16");
  expect(document.querySelector(".sidebar-mode-label")?.textContent).toBe("Writing");
  fireEvent.click(studioButton);
  await waitFor(() => expect(document.querySelector(".sidebar-mode-label")?.textContent).toBe("Studio"));
  fireEvent.click(libraryButton);
  await waitFor(() => expect(document.querySelector(".sidebar-mode-label")?.textContent).toBe("Library"));
  fireEvent.click(screen.getByRole("button", { name: "Writing mode" }));
  await waitFor(() => expect(document.querySelector(".sidebar-mode-label")?.textContent).toBe("Writing"));
});

it("edits published documents, renames from the title, and exposes recycle-bin actions", async () => {
  const file: MarkdownFile = { path: "published/Original.md", name: "Original.md", title: "Original", excerpt: "", modifiedAt: 1, collection: "published" };
  const renamed = { ...file, path: "published/Revised.md", name: "Revised.md", title: "Revised" };
  window.draftOne.searchMarkdown = vi.fn(async (_, collection) => collection === "published" ? [file] : []);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Original\n\nExisting body.");
  window.draftOne.saveMarkdown = vi.fn().mockResolvedValue(renamed);
  window.draftOne.deleteMarkdown = vi.fn().mockResolvedValue(undefined);
  window.draftOne.listMarkdown = vi.fn().mockResolvedValue([file]);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Library mode" }));
  fireEvent.click(await screen.findByRole("button", { name: /Published/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Original" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  fireEvent.change(editor, { target: { value: "Edited published body." } });
  fireEvent.change(screen.getByRole("textbox", { name: "Document title" }), { target: { value: "" } });
  expect((screen.getByRole("textbox", { name: "Draft editor" }) as HTMLTextAreaElement).value).toBe("Edited published body.");
  fireEvent.change(screen.getByRole("textbox", { name: "Document title" }), { target: { value: "Revised" } });
  await waitFor(() => expect(window.draftOne.saveMarkdown).toHaveBeenCalledWith(file.path, "# Revised\n\nExisting body.", "# Original\n\nExisting body."));
  expect(screen.getByRole("button", { name: "Save document" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save document" }));
  await waitFor(() => expect(window.draftOne.saveMarkdown).toHaveBeenLastCalledWith(renamed.path, "# Revised\n\nEdited published body.", "# Revised\n\nExisting body."));
  expect(screen.queryByText("Rename")).toBeNull();
  expect(document.querySelector(".library-location-row")).toBeNull();
  expect(document.querySelector(".file-row small")).toBeNull();
  fireEvent.contextMenu(screen.getByRole("button", { name: "Original" }), { clientX: 100, clientY: 100 });
  expect(screen.getByRole("menuitem", { name: "New" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Drafts" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
});

it("keeps body edits unsaved until Ctrl+S or the ten-minute interval", async () => {
  const file: MarkdownFile = { path: "drafts/Timing.md", name: "Timing.md", title: "Timing", excerpt: "", modifiedAt: 1, collection: "drafts" };
  window.draftOne.listMarkdown = vi.fn().mockResolvedValue([file]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Timing\n\nOriginal body.");
  window.draftOne.saveMarkdown = vi.fn().mockResolvedValue(file);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Timing" }));
  await screen.findByRole("textbox", { name: "Draft editor" });
  vi.useFakeTimers();
  fireEvent.change(screen.getByRole("textbox", { name: "Draft editor" }), { target: { value: "# Timing\n\nManual save." } });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(window.draftOne.saveMarkdown).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Save draft" }).querySelector('.lucide-circle')).toBeTruthy();
  fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  await act(async () => { await Promise.resolve(); });
  expect(window.draftOne.saveMarkdown).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Draft saved" })).toBeTruthy();
  vi.useRealTimers();
});

it("registers ten-minute autosave and preserves newer edits while saving", async () => {
  const interval = vi.spyOn(window, "setInterval");
  const file: MarkdownFile = { path: "drafts/Interval.md", name: "Interval.md", title: "Interval", excerpt: "", modifiedAt: 1, collection: "drafts" };
  window.draftOne.listMarkdown = vi.fn().mockResolvedValue([file]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Interval\n\nOriginal.");
  let resolveSave!: (file: MarkdownFile) => void;
  window.draftOne.saveMarkdown = vi.fn(() => new Promise<MarkdownFile>((resolve) => { resolveSave = resolve; }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Interval" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  fireEvent.change(editor, { target: { value: "# Interval\n\nFirst edit." } });
  const callback = interval.mock.calls.find((call) => call[1] === 600000)?.[0];
  expect(typeof callback).toBe("function");
  await act(async () => { (callback as () => void)(); await Promise.resolve(); });
  expect(window.draftOne.saveMarkdown).toHaveBeenCalledWith(file.path, "# Interval\n\nFirst edit.", "# Interval\n\nOriginal.");
  fireEvent.change(editor, { target: { value: "# Interval\n\nNewer edit." } });
  vi.mocked(window.draftOne.readMarkdown).mockResolvedValue("# Interval\n\nFirst edit.");
  await act(async () => { resolveSave(file); });
  expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();
  expect((screen.getByRole("textbox", { name: "Draft editor" }) as HTMLTextAreaElement).value).toContain("Newer edit.");
  interval.mockRestore();
});

it("reviews a scoped diff and preserves unsaved changes when accepting an outdated proposal", async () => {
  const draft: MarkdownFile = { path: "drafts/Review.md", name: "Review.md", title: "Review", excerpt: "", modifiedAt: 1, collection: "drafts" };
  const original = "# Review\n\nOld body\n";
  const proposed = "# Review\n\nNew body\n";
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue(original);
  window.draftOne.saveMarkdown = vi.fn().mockResolvedValue(draft);
  window.draftOne.reviewDraftEdit = vi.fn(async (_session, _id, _revision, _index, accept) => ({
    pending: null, saved: accept ? { file: draft, content: proposed } : undefined,
  }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Review" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  act(() => { for (const listener of listeners) listener({ type: "draft-edit-proposed", edit: { id: "review", path: draft.path, title: draft.title, workspacePath: "E:/writing", sessionId: session.id, originalContent: original, proposedContent: proposed } }); });
  expect(screen.getByText("1 proposed changes")).toBeTruthy();
  fireEvent.change(editor, { target: { value: "# Review\n\nManual changes" } });
  fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
  await screen.findByText(/regenerate these edits/);
  expect(window.draftOne.reviewDraftEdit).not.toHaveBeenCalled();
  fireEvent.change(editor, { target: { value: original } });
  fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
  await waitFor(() => expect(window.draftOne.reviewDraftEdit).toHaveBeenCalledWith(session.id, "review", 0, null, true));
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toBe(proposed));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Reject all" })).toBeNull());
  act(() => { for (const listener of listeners) listener({ type: "draft-edit-proposed", edit: { id: "second-proposal", path: draft.path, title: draft.title, workspacePath: "E:/writing", sessionId: session.id, originalContent: proposed, proposedContent: original } }); });
  fireEvent.click(screen.getByRole("button", { name: "Reject all" }));
  await waitFor(() => expect(window.draftOne.reviewDraftEdit).toHaveBeenLastCalledWith(session.id, "second-proposal", 0, null, false));
  expect(window.draftOne.saveMarkdown).not.toHaveBeenCalled();
});

it("opens a nested published file from quick search with the keyboard", async () => {
  const draft: MarkdownFile = { path: "drafts/Review.md", name: "Review.md", title: "Review", excerpt: "", modifiedAt: 1, collection: "drafts" };
  const article: MarkdownFile = { ...draft, collection: "published", title: "Walk", name: "Walk.md", path: "published/City/Walk.md" };
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft, article]);
  vi.mocked(window.draftOne.searchMarkdown).mockResolvedValue([article]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Walk\n\nArticle contents");
  render(<App />);
  await screen.findByRole("button", { name: "Review" });
  fireEvent.keyDown(window, { ctrlKey: true, key: "k" });
  const input = screen.getByPlaceholderText("Search materials, drafts and published files");
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(window.draftOne.readMarkdown).toHaveBeenCalledWith(article.path));
  await screen.findByText("City", { selector: "summary" });
});

it("supports Studio quick capture, outline navigation, @ material pinning, styles, and export studio", async () => {
  const draft: MarkdownFile = {
    path: "drafts/Essay.md",
    name: "Essay.md",
    title: "Essay",
    excerpt: "Draft excerpt",
    modifiedAt: Date.now(),
    collection: "drafts",
    stage: "review",
    tags: ["opinion"],
    targetWords: 2000,
    wordCount: 420,
  };
  const refNote: MarkdownFile = {
    path: "published/Attention.md",
    name: "Attention.md",
    title: "Attention",
    excerpt: "Reference note",
    modifiedAt: Date.now(),
    collection: "published",
    tags: ["opinion"],
    wordCount: 1100,
  };
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft, refNote]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("---\nstage: review\ntags: [opinion]\ntargetWords: 2000\n---\n\n# Essay\n\n## Core Thesis\n\nBody text.");
  window.draftOne.quickCapture = vi.fn().mockResolvedValue({
    path: "Fleeting.md",
    name: "Fleeting.md",
    title: "Fleeting",
    excerpt: "Fleeting idea",
    modifiedAt: Date.now(),
    collection: "library",
  });
  window.draftOne.exportFile = vi.fn().mockResolvedValue("E:/writing/Essay.md");
  window.draftOne.saveUiPreferences = vi.fn(async (ui) => ({
    language: "en",
    theme: "dark",
    editorFontSize: 16,
    agentFontSize: 15,
    draftEditMode: "review",
    sessionTitleModel: null,
    editorLineHeight: 1.7,
    editorWidth: "medium",
    showWordCount: true,
    autoSaveMinutes: 10,
    showThinking: true,
    customInstructions: "",
    styles: [{ id: "deep", name: "Deep Essay", platform: "WeChat", rules: "Stay concise.", referencePaths: [] }],
    activeStyleId: ui.activeStyleId ?? null,
    ...ui,
  }));
  window.draftOne.getAppSettings = vi.fn().mockResolvedValue({
    ui: {
      language: "en",
      autoSaveMinutes: 10,
      styles: [{ id: "deep", name: "Deep Essay", platform: "WeChat", rules: "Stay concise.", referencePaths: [] }],
      activeStyleId: null,
    },
  });

  render(<App />);
  // 1. Switch to Studio board and submit Quick Capture
  fireEvent.click(await screen.findByRole("button", { name: "Studio mode" }));
  const captureInput = await screen.findByRole("textbox", { name: "Quick capture placeholder" });
  fireEvent.change(captureInput, { target: { value: "A quiet idea worth exploring" } });
  fireEvent.submit(captureInput.closest("form")!);
  await waitFor(() => expect(window.draftOne.quickCapture).toHaveBeenCalledWith("A quiet idea worth exploring"));

  // 2. Open draft from Studio card -> enters Writing mode with frontmatter stripped in editor
  fireEvent.click(screen.getByText("Essay"));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toBe("# Essay\n\n## Core Thesis\n\nBody text."));

  // 3. Toggle Outline drawer
  fireEvent.click(screen.getByRole("button", { name: "Outline" }));
  expect(screen.getByRole("button", { name: "Core Thesis" })).toBeTruthy();

  // 4. Open Export modal and trigger .md export
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  const exportDialog = await screen.findByRole("dialog", { name: "Export & Distribute" });
  expect(exportDialog).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Export .md" }));
  await waitFor(() => expect(window.draftOne.exportFile).toHaveBeenCalledWith("Essay", "# Essay\n\n## Core Thesis\n\nBody text.", "md"));
  fireEvent.keyDown(exportDialog, { key: "Escape" });

  // 5. Pin reference via @ mention and send message with pinnedPaths
  const composer = screen.getByRole("textbox", { name: "Message Draft One" });
  fireEvent.change(composer, { target: { value: "@Att" } });
  const option = await screen.findByRole("option", { name: /@Attention/ });
  fireEvent.click(option);
  fireEvent.change(composer, { target: { value: "Compare with my earlier essay" } });
  fireEvent.click(screen.getByTitle("Send message"));
  await waitFor(() =>
    expect(window.draftOne.sendMessage).toHaveBeenCalledWith(
      session.id,
      "Compare with my earlier essay",
      undefined,
      "review",
      draft.path,
      "E:/writing",
      [refNote.path],
    ),
  );
});
