// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WritingAgentApi } from "../shared/types";
import { SettingsDialog } from "./SettingsDialog";

beforeEach(() => {
  window.writingAgent = {
    getModelConfig: vi.fn().mockResolvedValue({ provider: "deepseek", baseUrl: "https://api.deepseek.com", model: "deepseek-flash", apiKey: "test-key", hasApiKey: true, thinkingLevel: "high", availableModels: [] }),
    fetchModelIds: vi.fn().mockResolvedValue(["deepseekv4-flash1017", "deepseekv4-pro1017"]),
    saveModelConfig: vi.fn().mockResolvedValue(undefined),
  } as unknown as WritingAgentApi;
});
afterEach(cleanup);

it("fetches with edited settings and saves the selected raw model ID and catalog", async () => {
  render(<SettingsDialog onClose={() => {}} />);
  const endpoint = await screen.findByLabelText("Base URL");
  fireEvent.change(endpoint, { target: { value: "https://custom.test/v1" } });
  fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
  const list = await screen.findByRole("combobox", { name: "Available model IDs" });
  expect(window.writingAgent.fetchModelIds).toHaveBeenCalledWith({ baseUrl: "https://custom.test/v1", apiKey: "test-key" });
  expect(window.writingAgent.saveModelConfig).not.toHaveBeenCalled();
  fireEvent.change(list, { target: { value: "deepseekv4-flash1017" } });
  expect((screen.getByLabelText("Model ID") as HTMLInputElement).value).toBe("deepseekv4-flash1017");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(window.writingAgent.saveModelConfig).toHaveBeenCalledWith(expect.objectContaining({ model: "deepseekv4-flash1017", availableModels: ["deepseekv4-flash1017", "deepseekv4-pro1017"] })));
  fireEvent.change(endpoint, { target: { value: "https://another.test" } });
  expect(screen.queryByRole("combobox", { name: "Available model IDs" })).toBeNull();
});

it("shows fetch failures while preserving the manually configured model ID", async () => {
  vi.mocked(window.writingAgent.fetchModelIds).mockRejectedValue(new Error("Model list access denied (401)."));
  render(<SettingsDialog onClose={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Fetch models" }));
  await screen.findByText("Model list access denied (401).");
  expect((screen.getByLabelText("Model ID") as HTMLInputElement).value).toBe("deepseek-flash");
  expect(screen.getByRole("button", { name: "Fetch models" }).hasAttribute("disabled")).toBe(false);
});
