// @vitest-environment jsdom
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvent, DraftOneApi, MarkdownFile } from "../shared/types";
import type { LoadedPluginSummary } from "../shared/plugin-types";
import { DEFAULT_BUILTIN_SUMMARIES } from "./plugin-registry";
import App from "./App";

vi.mock("./MarkdownEditor", () => ({
  MarkdownEditor: ({
    value,
    readOnly,
    forbiddenWords,
    onChange,
    onSelectionChange,
  }: {
    value: string;
    readOnly?: boolean;
    forbiddenWords?: string[];
    onChange: (text: string) => void;
    onSelectionChange?: (selection: { text: string; before: string; after: string } | null) => void;
  }) => (
    <textarea
      aria-label="Draft editor"
      value={value}
      readOnly={readOnly}
      data-forbidden-words={(forbiddenWords ?? []).join(",")}
      onChange={(event) => onChange(event.target.value)}
      onSelect={(event) => {
        if (!onSelectionChange) return;
        const el = event.currentTarget;
        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? 0;
        const selected = el.value.slice(start, end).trim();
        onSelectionChange(
          selected
            ? {
                text: selected,
                before: el.value.slice(Math.max(0, start - 140), start),
                after: el.value.slice(end, Math.min(el.value.length, end + 140)),
              }
            : null,
        );
      }}
    />
  ),
}));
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

it("keeps valid paragraph proposals acceptable after manually editing a different paragraph", async () => {
  const draft: MarkdownFile = { path: "drafts/Multi.md", name: "Multi.md", title: "Multi", excerpt: "", modifiedAt: 1, collection: "drafts" };
  const original = "# Multi\n\nFirst para.\n\nKeep me.\n\nSecond para.\n";
  const proposed = "# Multi\n\nFirst AI.\n\nKeep me.\n\nSecond AI.\n";
  const manuallyEdited = "# Multi\n\nFirst by hand.\n\nKeep me.\n\nSecond para.\n";
  const merged = "# Multi\n\nFirst by hand.\n\nKeep me.\n\nSecond AI.\n";

  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue(original);
  window.draftOne.saveMarkdown = vi.fn().mockResolvedValue(draft);
  window.draftOne.reviewDraftEdit = vi.fn().mockResolvedValue({
    pending: null,
    saved: { file: draft, content: merged },
  });

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Multi" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });

  act(() => {
    for (const listener of listeners) {
      listener({
        type: "draft-edit-proposed",
        edit: {
          id: "multi-edit",
          path: draft.path,
          title: draft.title,
          workspacePath: "E:/writing",
          sessionId: session.id,
          originalContent: original,
          proposedContent: proposed,
        },
      });
    }
  });

  expect(screen.getByText("2 proposed changes")).toBeTruthy();

  fireEvent.change(editor, { target: { value: manuallyEdited } });
  expect(screen.getByText("1 proposed changes (1 skipped after edit)")).toBeTruthy();
  const acceptAll = screen.getByRole("button", { name: "Accept all" });
  expect(acceptAll.hasAttribute("disabled")).toBe(false);

  fireEvent.click(acceptAll);
  await waitFor(() => expect(window.draftOne.saveMarkdown).toHaveBeenCalledWith(draft.path, manuallyEdited, original));
  await waitFor(() => expect(window.draftOne.reviewDraftEdit).toHaveBeenCalledWith(session.id, "multi-edit", 0, null, true));
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toBe(merged));
});

it("opens the version history drawer, previews snapshot diff, and restores a previous version", async () => {
  const draft: MarkdownFile = { path: "drafts/Story.md", name: "Story.md", title: "Story", excerpt: "", modifiedAt: 1, collection: "drafts" };
  const current = "# Story\n\nCurrent revised text.\n";
  const older = "# Story\n\nEarlier calm text.\n";
  const snapshot = {
    id: "snap-1",
    path: draft.path,
    createdAt: Date.now() - 60000,
    reason: "pre-ai" as const,
    wordCount: 3,
    contentHash: "abc123",
    summary: "Rewrite opening",
    content: older,
  };

  let diskContent = current;
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft]);
  window.draftOne.readMarkdown = vi.fn(async () => diskContent);
  window.draftOne.listSnapshots = vi.fn().mockResolvedValue([snapshot]);
  window.draftOne.readSnapshot = vi.fn().mockResolvedValue(snapshot);
  window.draftOne.restoreSnapshot = vi.fn(async () => {
    diskContent = older;
    return { file: draft, content: older };
  });

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Story" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  await waitFor(() => expect((editor as HTMLTextAreaElement).value).toBe(current));

  fireEvent.click(screen.getByRole("button", { name: "Version history" }));
  await screen.findByText("Before AI edit");
  await screen.findByText(/Earlier calm text/);

  fireEvent.click(screen.getByRole("button", { name: "Restore version" }));
  await waitFor(() => expect(window.draftOne.restoreSnapshot).toHaveBeenCalledWith(draft.path, "snap-1", current));
  await waitFor(() =>
    expect((screen.getByRole("textbox", { name: "Draft editor" }) as HTMLTextAreaElement).value).toBe(older),
  );
});

it("strips Studio, Style presets, and Export when builtin plugins are disabled and restores them when re-enabled", async () => {
  const draft: MarkdownFile = { path: "drafts/Core.md", name: "Core.md", title: "Core", excerpt: "", modifiedAt: 1, collection: "drafts" };
  let pluginState: LoadedPluginSummary[] = DEFAULT_BUILTIN_SUMMARIES.map((p) => ({ ...p }));

  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Core\n\nClean core text.");
  window.draftOne.listPlugins = vi.fn(async () => pluginState.map((p) => ({ ...p })));
  window.draftOne.setPluginEnabled = vi.fn(async (id: string, enabled: boolean) => {
    pluginState = pluginState.map((p) => (p.id === id ? { ...p, enabled } : p));
    return pluginState.map((p) => ({ ...p }));
  });
  window.draftOne.reloadPlugins = vi.fn(async () => pluginState.map((p) => ({ ...p })));
  window.draftOne.onPluginsChanged = vi.fn(() => () => {});

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Core" }));
  await screen.findByRole("button", { name: "Studio mode" });
  expect(screen.getByRole("button", { name: "Export" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Writing styles" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Plugins" }));

  const studioSwitch = await screen.findByRole("switch", { name: "Studio Kanban" });
  const styleSwitch = screen.getByRole("switch", { name: "Personal Style Engine" });
  const exportSwitch = screen.getByRole("switch", { name: "Channel Distributors & Export" });

  fireEvent.click(studioSwitch);
  fireEvent.click(styleSwitch);
  fireEvent.click(exportSwitch);
  await waitFor(() => expect(window.draftOne.setPluginEnabled).toHaveBeenCalledTimes(3));

  fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

  await waitFor(() => expect(screen.queryByRole("button", { name: "Studio mode" })).toBeNull());
  expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Writing styles" })).toBeNull();
  expect(screen.getByRole("button", { name: "Writing mode" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Library mode" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Plugins" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Studio Kanban" }));
  fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

  await screen.findByRole("button", { name: "Studio mode" });
});

it("shows floating selection actions when text is selected, dispatches selection payload, and respects plugin toggle", async () => {
  const draft: MarkdownFile = { path: "drafts/Essay.md", name: "Essay.md", title: "Essay", excerpt: "", modifiedAt: 1, collection: "drafts" };
  const body = "# Essay\n\nThis opening sentence is wordy and needs tightening.\n";
  let pluginState: LoadedPluginSummary[] = DEFAULT_BUILTIN_SUMMARIES.map((p) => ({ ...p }));

  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue(body);
  window.draftOne.listPlugins = vi.fn(async () => pluginState.map((p) => ({ ...p })));
  window.draftOne.setPluginEnabled = vi.fn(async (id: string, enabled: boolean) => {
    pluginState = pluginState.map((p) => (p.id === id ? { ...p, enabled } : p));
    return pluginState.map((p) => ({ ...p }));
  });
  window.draftOne.onPluginsChanged = vi.fn(() => () => {});

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Essay" }));
  const editor = (await screen.findByRole("textbox", { name: "Draft editor" })) as HTMLTextAreaElement;
  await waitFor(() => expect(editor.value).toBe(body));

  const target = "This opening sentence is wordy and needs tightening.";
  const start = body.indexOf(target);
  editor.setSelectionRange(start, start + target.length);
  fireEvent.select(editor);

  const toolbar = await screen.findByRole("toolbar", { name: "Selection actions" });
  expect(toolbar).toBeTruthy();
  const tightenButton = screen.getByRole("button", { name: "Tighten prose" });
  fireEvent.click(tightenButton);

  await waitFor(() =>
    expect(window.draftOne.sendMessage).toHaveBeenCalledWith(
      session.id,
      expect.stringContaining("精简压缩"),
      expect.objectContaining({ text: target }),
      "review",
      draft.path,
      "E:/writing",
    ),
  );

  // Disabling workflow-automation removes the selection action bar
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Plugins" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Workflow Automation & Selection Actions" }));
  fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

  await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Selection actions" })).toBeNull());
});

it("renders external read-only notes without write actions while allowing Pin to context", async () => {
  const externalNote: MarkdownFile = {
    path: "@external/Obsidian/Space.md",
    name: "Space.md",
    title: "Space",
    excerpt: "Civic space notes",
    modifiedAt: 2,
    collection: "library",
    readOnly: true,
    sourceLabel: "Obsidian",
    tags: ["urban"],
  };
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([externalNote]);
  vi.mocked(window.draftOne.searchMarkdown).mockResolvedValue([externalNote]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Space\n\nRead-only Obsidian note.");

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Library mode" }));
  fireEvent.click(await screen.findByRole("button", { name: "Space" }));

  const editor = (await screen.findByRole("textbox", { name: "Draft editor" })) as HTMLTextAreaElement;
  await waitFor(() => expect(editor.value).toBe("Read-only Obsidian note."));
  expect(editor.readOnly).toBe(true);
  expect(screen.getByText("EXTERNAL · Obsidian")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save document" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Mark published" })).toBeNull();
  expect(screen.queryByTitle("Delete")).toBeNull();

  const pinButton = screen.getByRole("button", { name: "Pin to context" });
  fireEvent.click(pinButton);
  expect(screen.getByRole("button", { name: "Pinned to context" })).toBeTruthy();
});

it("auto-switches active style from draft frontmatter and lets user remember rejected Diff feedback", async () => {
  const shortDraft: MarkdownFile = {
    path: "drafts/Note.md",
    name: "Note.md",
    title: "Note",
    excerpt: "",
    modifiedAt: 2,
    collection: "drafts",
    style: "short-note",
  };
  const essayDraft: MarkdownFile = {
    path: "drafts/Essay.md",
    name: "Essay.md",
    title: "Essay",
    excerpt: "",
    modifiedAt: 1,
    collection: "drafts",
    style: "quiet-essay",
  };
  const shortBody = "---\nstyle: short-note\n---\n\n# Note\n\nOriginal short sentence.\n";
  const shortProposed = "---\nstyle: short-note\n---\n\n# Note\n\nBloated AI empowerment sentence.\n";
  const essayBody = "---\nstyle: quiet-essay\n---\n\n# Essay\n\nQuiet opening.\n";

  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([shortDraft, essayDraft]);
  window.draftOne.readMarkdown = vi.fn(async (p) => (p === shortDraft.path ? shortBody : essayBody));
  window.draftOne.reviewDraftEdit = vi.fn().mockResolvedValue({ pending: null });
  window.draftOne.learnStyleFeedback = vi.fn().mockResolvedValue({
    rule: "Avoid hype words.",
    forbiddenWords: ["empowerment"],
    plugins: DEFAULT_BUILTIN_SUMMARIES,
  });

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Note" }));
  const editor = await screen.findByRole("textbox", { name: "Draft editor" });
  await waitFor(() =>
    expect((screen.getByRole("combobox", { name: "Writing styles" }) as HTMLSelectElement).value).toBe("short-note"),
  );
  expect(editor.getAttribute("data-forbidden-words")).toContain("赋能");

  // Rejecting a proposed edit surfaces the "Remember in style" chip
  act(() => {
    for (const listener of listeners) {
      listener({
        type: "draft-edit-proposed",
        edit: {
          id: "fb-1",
          path: shortDraft.path,
          title: shortDraft.title,
          workspacePath: "E:/writing",
          sessionId: session.id,
          originalContent: shortBody,
          proposedContent: shortProposed,
        },
      });
    }
  });

  fireEvent.click(await screen.findByRole("button", { name: "Reject all" }));
  const rememberBtn = await screen.findByRole("button", { name: "Remember in style" });
  fireEvent.click(rememberBtn);

  await waitFor(() =>
    expect(window.draftOne.learnStyleFeedback).toHaveBeenCalledWith(
      "short-note",
      expect.objectContaining({ kind: "rejected", aiText: expect.stringContaining("Bloated AI empowerment sentence") }),
    ),
  );

  // Switching to a draft bound to quiet-essay switches the active style and forbidden words
  fireEvent.click(screen.getByRole("button", { name: "Essay" }));
  await waitFor(() =>
    expect((screen.getByRole("combobox", { name: "Writing styles" }) as HTMLSelectElement).value).toBe("quiet-essay"),
  );
  expect((screen.getByRole("textbox", { name: "Draft editor" })).getAttribute("data-forbidden-words")).toContain("显而易见");
});

it("generates Studio topic briefs and opens a seeded idea draft with pinned sources", async () => {
  const createdIdea: MarkdownFile = {
    path: "drafts/Local Calm Tools.md",
    name: "Local Calm Tools.md",
    title: "Local Calm Tools",
    excerpt: "",
    modifiedAt: 10,
    collection: "drafts",
    stage: "idea",
  };
  let files: MarkdownFile[] = [
    { path: "Quiet Tools.md", name: "Quiet Tools.md", title: "Quiet Tools", excerpt: "", modifiedAt: 5, collection: "library" },
  ];
  vi.mocked(window.draftOne.listMarkdown).mockImplementation(async () => files);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("---\nstage: idea\n---\n\n# Local Calm Tools\n\n## Outline\n\n- Calm core\n");
  window.draftOne.generateTopicBrief = vi.fn().mockResolvedValue([
    {
      title: "Local Calm Tools",
      angle: "Why local Markdown outlasts noisy cloud suites.",
      outline: ["Calm core", "Plugin boundaries"],
      sourcePaths: ["Quiet Tools.md"],
    },
  ]);
  window.draftOne.createIdeaFromBrief = vi.fn(async () => {
    files = [...files, createdIdea];
    return { file: createdIdea, pinnedPaths: ["Quiet Tools.md"] };
  });

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Studio mode" }));
  fireEvent.click(await screen.findByRole("button", { name: "Topic brief" }));

  expect(await screen.findByText("Why local Markdown outlasts noisy cloud suites.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Start idea draft" }));

  await waitFor(() => expect(window.draftOne.createIdeaFromBrief).toHaveBeenCalledTimes(1));
  const editor = (await screen.findByRole("textbox", { name: "Draft editor" })) as HTMLTextAreaElement;
  await waitFor(() => expect(editor.value).toContain("Calm core"));
  expect(document.querySelector(".pinned-context-pill")?.textContent).toContain("Quiet Tools");
});

it("renders Xiaohongshu cards and Douyin prose pacing inside ExportDialog without altering the draft", async () => {
  const draft: MarkdownFile = {
    path: "drafts/Editorial.md",
    name: "Editorial.md",
    title: "Editorial",
    excerpt: "",
    modifiedAt: 3,
    collection: "drafts",
  };
  vi.mocked(window.draftOne.listMarkdown).mockResolvedValue([draft]);
  window.draftOne.readMarkdown = vi.fn().mockResolvedValue("# Editorial\n\n## First Point\n\nFirst sentence. Second sentence.\n\n## Second Point\n\nThird paragraph body.");
  window.draftOne.saveMarkdown = vi.fn();
  window.draftOne.exportPngCards = vi.fn().mockResolvedValue("E:/exports");

  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Editorial" }));
  await screen.findByRole("textbox", { name: "Draft editor" });
  fireEvent.click(screen.getByRole("button", { name: "Export" }));

  fireEvent.click(await screen.findByRole("button", { name: "Platform adaptation" }));
  fireEvent.click(await screen.findByRole("button", { name: "Xiaohongshu cards" }));

  expect(document.querySelectorAll(".xhs-card-preview").length).toBeGreaterThanOrEqual(2);
  fireEvent.click(screen.getByRole("button", { name: "Export PNG cards" }));
  await waitFor(() => expect(window.draftOne.exportPngCards).toHaveBeenCalledTimes(1));

  fireEvent.click(screen.getByRole("button", { name: "Douyin prose pacing" }));
  expect(document.querySelector(".douyin-prose-preview")?.textContent).toContain("First sentence.");
  expect(window.draftOne.saveMarkdown).not.toHaveBeenCalled();
});
