// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppSettings, DraftOneApi } from "../shared/types";
import { SettingsDialog } from "./SettingsDialog";

const profile = { id: "main", name: "DeepSeek", provider: "deepseek" as const, baseUrl: "https://api.deepseek.com", model: "deepseek-flash", hasApiKey: true, availableModels: [] };
const settings: AppSettings = {
  activeProfileId: profile.id, profiles: [profile], thinkingLevel: "medium",
  ui: { language: "en", theme: "dark", editorFontSize: 16, agentFontSize: 15, draftEditMode: "review", sessionTitleModel: null, editorLineHeight: 1.7, editorWidth: "medium", showWordCount: true, autoSaveMinutes: 10, showThinking: true, customInstructions: "" },
};
beforeEach(() => {
  window.draftOne = {
    getAppSettings: vi.fn().mockResolvedValue(settings),
    fetchModelCatalog: vi.fn().mockResolvedValue([{ id: "flash", thinkingLevelMap: { low: "low", high: "high" } }, { id: "pro" }]),
    getModelThinkingMaps: vi.fn().mockResolvedValue([]),
    saveApiProfile: vi.fn().mockResolvedValue(profile),
    testProfileConnection: vi.fn().mockResolvedValue("Connected"),
    saveUiPreferences: vi.fn().mockResolvedValue({ ...settings.ui, language: "zh" }),
  } as unknown as DraftOneApi;
});
afterEach(cleanup);

it("tests unsaved profile fields, then saves only selected model IDs", async () => {
  render(<SettingsDialog initialPage="models" onClose={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Base URL"), { target: { value: "https://custom.test/v1" } });
  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  await screen.findByText("Connected");
  expect(window.draftOne.testProfileConnection).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://custom.test/v1", apiKey: "" }));
  expect(window.draftOne.saveApiProfile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
  await screen.findByRole("combobox", { name: "Add a model" });
  fireEvent.change(screen.getByRole("combobox", { name: "Add a model" }), { target: { value: "pro" } });
  const [, model] = screen.getAllByRole("combobox", { name: "Model ID" });
  fireEvent.change(model, { target: { value: "flash" } });
  fireEvent.click(screen.getByRole("button", { name: "Set default" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete deepseek-flash" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(window.draftOne.saveApiProfile).toHaveBeenCalledWith(expect.objectContaining({
    model: "flash", availableModels: ["flash"], apiKey: "",
    modelCatalog: [{ id: "flash", thinkingLevelMap: { low: "low", high: "high" } }, { id: "pro" }],
  })));
});

it("keeps manual model values after catalog errors and immediately translates General", async () => {
  vi.mocked(window.draftOne.fetchModelCatalog).mockRejectedValue(new Error("Model list access denied (401)."));
  const onPreferencesChange = vi.fn();
  render(<SettingsDialog onClose={() => {}} onPreferencesChange={onPreferencesChange} />);
  fireEvent.click(await screen.findByRole("button", { name: "APIs & Models" }));
  fireEvent.click(await screen.findByRole("button", { name: "Fetch models" }));
  await screen.findByText("Model list access denied (401).");
  expect((screen.getByLabelText("Model ID") as HTMLInputElement).value).toBe("deepseek-flash");
  fireEvent.click(screen.getByRole("button", { name: "General" }));
  fireEvent.change(screen.getByDisplayValue("English"), { target: { value: "zh" } });
  await screen.findByRole("button", { name: "接口与模型" });
  expect(onPreferencesChange).toHaveBeenCalledWith(expect.objectContaining({ language: "zh" }));
});
