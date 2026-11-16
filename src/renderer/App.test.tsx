// @vitest-environment jsdom
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvent, WritingAgentApi } from "../shared/types";
import App from "./App";

vi.mock("./MarkdownEditor", () => ({ MarkdownEditor: () => <div data-testid="markdown-editor" /> }));
const listeners = new Set<(event: AgentEvent) => void>();
const session = { id: "test-session", title: "New session", updatedAt: new Date(2026, 10, 16, 12).getTime() };

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  window.writingAgent = {
    getWorkspace: vi.fn().mockResolvedValue({ path: "E:/writing", libraryPath: "E:/writing/library" }),
    getModelSummary: vi.fn().mockResolvedValue({ provider: "deepseek", model: "deepseek-flash", thinkingLevel: "medium", availableModels: ["deepseekv4-flash1017", "deepseekv4-pro1017"] }),
    listMarkdown: vi.fn().mockResolvedValue([]),
    searchMarkdown: vi.fn().mockResolvedValue([]),
    listSessions: vi.fn().mockResolvedValue([session]),
    getMessages: vi.fn().mockResolvedValue([]),
    onWorkspaceChanged: vi.fn(() => () => {}),
    onAgentEvent: vi.fn((listener) => { listeners.add(listener); return () => listeners.delete(listener); }),
    sendMessage: vi.fn().mockResolvedValue(undefined),
    setModel: vi.fn().mockResolvedValue(undefined),
    setThinkingLevel: vi.fn().mockResolvedValue(undefined),
  } as unknown as WritingAgentApi;
});
afterEach(cleanup);

it("commits one streamed response once under StrictMode, including duplicate done events", async () => {
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole("textbox", { name: "Message Writing Agent" });
  fireEvent.change(screen.getByRole("textbox", { name: "Message Writing Agent" }), { target: { value: "hello" } });
  fireEvent.click(screen.getByTitle("Send message"));
  await waitFor(() => expect(window.writingAgent.sendMessage).toHaveBeenCalledWith(session.id, "hello"));
  act(() => {
    for (const listener of listeners) {
      listener({ type: "text", text: "A single response" });
      listener({ type: "done" });
      listener({ type: "done" });
    }
  });
  expect(screen.getAllByText("A single response")).toHaveLength(1);
});

it("keeps model and thinking controls in the composer and submits selection through IPC", async () => {
  render(<App />);
  const model = await screen.findByRole("combobox", { name: "Model" });
  const thinking = screen.getByRole("combobox", { name: "Thinking strength" });
  expect(model.closest(".composer-footer")).toBeTruthy();
  expect(thinking.closest(".composer-footer")).toBeTruthy();
  expect(document.querySelector(".view-toolbar select")).toBeNull();
  expect(model.querySelector('option[value="deepseekv4-flash1017"]')?.textContent).toBe("deepseekv4-flash1017");
  expect(model.querySelector('option[value="deepseek-chat"]')).toBeNull();
  fireEvent.change(model, { target: { value: "deepseekv4-flash1017" } });
  await waitFor(() => expect(window.writingAgent.setModel).toHaveBeenCalledWith("deepseekv4-flash1017", session.id));
  fireEvent.change(thinking, { target: { value: "high" } });
  await waitFor(() => expect(window.writingAgent.setThinkingLevel).toHaveBeenCalledWith("high"));
});

it("places the editor before the right Agent pane and hides the Agent without clearing input", async () => {
  render(<App />);
  const input = await screen.findByRole("textbox", { name: "Message Writing Agent" });
  const columns = document.querySelector(".writing-columns")!;
  expect(columns.children[0].classList.contains("draft-pane")).toBe(true);
  expect(columns.children[1].classList.contains("chat-pane")).toBe(true);
  fireEvent.change(input, { target: { value: "Keep this unsent prompt" } });
  fireEvent.click(screen.getByRole("button", { name: "Hide Agent" }));
  expect(document.querySelector(".chat-pane")?.hasAttribute("hidden")).toBe(true);
  expect(document.querySelector(".draft-pane")).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Message Writing Agent" })).toBeNull();
  const show = screen.getByRole("button", { name: "Show Agent" });
  expect(show.textContent).toBe("");
  fireEvent.click(show);
  expect((screen.getByRole("textbox", { name: "Message Writing Agent" }) as HTMLTextAreaElement).value).toBe("Keep this unsent prompt");
});

it("uses heading mode icons and displays icon-free session names with numeric dates", async () => {
  render(<App />);
  const libraryButton = await screen.findByRole("button", { name: "Library mode" });
  const modeGroup = screen.getByRole("group", { name: "Workspace mode" });
  expect(modeGroup.closest(".sidebar-section-heading")).toBeTruthy();
  expect(document.querySelectorAll(".activity-rail button")).toHaveLength(1);
  expect(document.querySelector(".sidebar-row svg")).toBeNull();
  expect(document.querySelector(".sidebar-row time")?.textContent).toBe("11.16");
  expect(document.querySelector(".sidebar-mode-label")?.textContent).toBe("Writing");
  fireEvent.click(libraryButton);
  expect(document.querySelector(".sidebar-mode-label")?.textContent).toBe("Library");
  fireEvent.click(screen.getByRole("button", { name: "Writing mode" }));
  expect(document.querySelector(".sidebar-mode-label")?.textContent).toBe("Writing");
});
