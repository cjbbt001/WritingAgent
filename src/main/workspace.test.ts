import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-settings-"));
vi.mock("electron", () => ({ app: { getPath: () => userData } }));

const { createDraft, deleteMarkdown, initializeWorkspace, listMarkdown, publishDraft, readMarkdown, renameMarkdown, saveDraft, searchLibrary, searchMarkdown } = await import("./workspace");

describe("Markdown workspace", () => {
  let root: string;
  let workspace: Awaited<ReturnType<typeof initializeWorkspace>>;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-workspace-"));
    workspace = await initializeWorkspace(root);
    await writeFile(path.join(workspace.libraryPath, "architecture.md"), "# Civic space\n\nPublic space supports community life.", "utf8");
  });

  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("searches materials and excludes drafts and published articles", async () => {
    await mkdir(workspace.draftsPath, { recursive: true });
    await mkdir(workspace.publishedPath, { recursive: true });
    await writeFile(path.join(workspace.draftsPath, "private.md"), "# Civic space draft\n\nCommunity life", "utf8");
    await writeFile(path.join(workspace.publishedPath, "published.md"), "# Civic space published", "utf8");
    const results = await searchLibrary(workspace, "community");
    expect(results.map((item) => item.path)).toEqual(["architecture.md"]);
    expect((await listMarkdown(workspace)).map((file) => file.collection)).toContain("published");
  });

  it("allows draft writes only under library/drafts", async () => {
    const draft = await createDraft(workspace, "First essay");
    await saveDraft(workspace, draft.path, "# Updated\n\nDraft body.");
    expect(await readMarkdown(workspace, draft.path)).toContain("Updated");
    await expect(saveDraft(workspace, "architecture.md", "Overwritten")).rejects.toThrow(/only be saved/i);
    await expect(saveDraft(workspace, "../outside.md", "Overwritten")).rejects.toThrow(/outside the library/i);
    expect(await readFile(path.join(workspace.libraryPath, "architecture.md"), "utf8")).toContain("Public space");
  });

  it("publishes by moving a draft into the published collection", async () => {
    const draft = await createDraft(workspace, "Ready to publish");
    const published = await publishDraft(workspace, draft.path);
    expect(published.collection).toBe("published");
    await expect(readMarkdown(workspace, draft.path)).rejects.toThrow();
  });

  it("deletes only a Markdown file within the library", async () => {
    await deleteMarkdown(workspace, "architecture.md");
    await expect(readMarkdown(workspace, "architecture.md")).rejects.toThrow();
    await expect(deleteMarkdown(workspace, "../outside.md")).rejects.toThrow(/outside the library/i);
  });

  it("searches the full body within the selected collection", async () => {
    await writeFile(path.join(workspace.libraryPath, "long-note.md"), `# Long note\n\n${"Introductory text. ".repeat(20)}\n\nDistinctive full-text needle.`, "utf8");
    const draft = await createDraft(workspace, "Searchable draft");
    await saveDraft(workspace, draft.path, "# Searchable draft\n\nDistinctive full-text needle.");
    expect((await searchMarkdown(workspace, "distinctive full-text needle", "library")).map((file) => file.title)).toContain("Long note");
    expect((await searchMarkdown(workspace, "distinctive full-text needle", "drafts")).map((file) => file.title)).toContain("Searchable draft");
  });

  it("rejects a save when another editor changed the file", async () => {
    const draft = await createDraft(workspace, "Conflict");
    const original = await readMarkdown(workspace, draft.path);
    await saveDraft(workspace, draft.path, "External changes");
    await expect(saveDraft(workspace, draft.path, "My changes", original)).rejects.toThrow(/changed outside/i);
    expect(await readMarkdown(workspace, draft.path)).toBe("External changes");
  });

  it("renames a file without overwriting another note", async () => {
    const draft = await createDraft(workspace, "Rename me");
    const renamed = await renameMarkdown(workspace, draft.path, "New name");
    expect(renamed.path).toBe("drafts/New-name.md");
    await expect(readMarkdown(workspace, draft.path)).rejects.toThrow();
    const other = await createDraft(workspace, "Other");
    await expect(renameMarkdown(workspace, other.path, "New name")).rejects.toThrow(/already exists/i);
  });

  it("rejects a linked drafts directory before creating files", async () => {
    await rm(workspace.draftsPath, { recursive: true });
    await symlink(workspace.publishedPath, workspace.draftsPath, "junction");
    await expect(createDraft(workspace, "Must not publish")).rejects.toThrow(/real directory/i);
    await expect(readFile(path.join(workspace.publishedPath, "Must-not-publish.md"), "utf8")).rejects.toThrow();
  });
});

afterAll(async () => { await rm(userData, { recursive: true, force: true }); });
