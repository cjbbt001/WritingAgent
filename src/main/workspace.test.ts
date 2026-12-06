import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-settings-"));
const trash = vi.hoisted(() => ({ item: vi.fn() }));
vi.mock("electron", () => ({ app: { getPath: () => userData }, shell: { trashItem: trash.item } }));

const { createMarkdown, saveMarkdown, moveMarkdown, createDraft, deleteMarkdown, initializeWorkspace, publishDraft, quickCapture, readMarkdown, renameMarkdown, saveDraft, searchLibrary, searchMarkdown, updateDocumentMeta } = await import("./workspace");

describe("Markdown workspace", () => {
  let root: string;
  let workspace: Awaited<ReturnType<typeof initializeWorkspace>>;

  beforeEach(async () => {
    trash.item.mockImplementation(async (target: string) => {
      const { rename } = await import("node:fs/promises");
      await rename(target, path.join(userData, `trashed-${Date.now()}-${path.basename(target)}`));
    });
    root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-workspace-"));
    workspace = await initializeWorkspace(root);
    await writeFile(path.join(workspace.libraryPath, "architecture.md"), "# Civic space\n\nPublic space supports community life.", "utf8");
  });

  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("searches all Markdown collections and supports scoping to published articles", async () => {
    await mkdir(path.join(workspace.publishedPath, "Essays"));
    await writeFile(path.join(workspace.draftsPath, "private.md"), "# Civic space draft\n\nCommunity life", "utf8");
    await writeFile(path.join(workspace.publishedPath, "Essays", "published.md"), "# Civic space published\n\nCommunity life", "utf8");
    const results = await searchLibrary(workspace, "community");
    expect(results.map((item) => item.path).sort()).toEqual(["architecture.md", "drafts/private.md", "published/Essays/published.md"]);
    expect((await searchLibrary(workspace, "community", "published")).map((item) => item.path)).toEqual(["published/Essays/published.md"]);
    expect((await searchLibrary(workspace, "published/Essays/published.md"))[0]?.path).toBe("published/Essays/published.md");
  });

  it("allows draft writes only under library/drafts", async () => {
    const draft = await createDraft(workspace, "First essay");
    await saveDraft(workspace, draft.path, "# Updated\n\nDraft body.");
    expect(await readMarkdown(workspace, draft.path)).toContain("Updated");
    await expect(saveDraft(workspace, "architecture.md", "Overwritten")).rejects.toThrow(/only be saved/i);
    await expect(saveDraft(workspace, "../outside.md", "Overwritten")).rejects.toThrow(/outside the library/i);
    const published = await createMarkdown(workspace, "Read only for agent", "published");
    await expect(saveMarkdown(workspace, published.path, "Overwritten", undefined, "drafts")).rejects.toThrow(/only be saved/i);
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
    expect(trash.item).toHaveBeenCalledWith(path.join(workspace.libraryPath, "architecture.md"));
    await expect(readMarkdown(workspace, "architecture.md")).rejects.toThrow();
    await expect(deleteMarkdown(workspace, "../outside.md")).rejects.toThrow(/outside the library/i);
  });

  it("searches the full body within the selected collection", async () => {
    await writeFile(path.join(workspace.libraryPath, "long-note.md"), `# Long note\n\n${"Introductory text. ".repeat(20)}\n\nDistinctive full-text needle.`, "utf8");
    const draft = await createDraft(workspace, "Searchable draft");
    await saveDraft(workspace, draft.path, "# Searchable draft\n\nDistinctive full-text needle.");
    expect((await searchMarkdown(workspace, "distinctive full-text needle", "library")).map((file) => file.title)).toContain("long-note");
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
    expect(renamed.path).toBe("drafts/New name.md");
    await expect(readMarkdown(workspace, draft.path)).rejects.toThrow();
    const other = await createDraft(workspace, "Other");
    await expect(renameMarkdown(workspace, other.path, "New name")).rejects.toThrow(/already exists/i);
  });

  it("edits every collection and keeps title and filename synchronized without overwriting", async () => {
    for (const collection of ["library", "drafts", "published"] as const) {
      const file = await createMarkdown(workspace, "Original", collection);
      const original = await readMarkdown(workspace, file.path);
      const saved = await saveMarkdown(workspace, file.path, "# Revised title\n\nUpdated body.", original);
      expect(saved.name).toBe("Revised title.md");
      expect(saved.title).toBe("Revised title");
      expect(await readMarkdown(workspace, saved.path)).toContain("Updated body.");
      await expect(readMarkdown(workspace, file.path)).rejects.toThrow();
      const other = await createMarkdown(workspace, "Other", collection);
      await expect(saveMarkdown(workspace, other.path, "# Revised title\n\nOverwrite")).rejects.toThrow(/already exists/);
      expect(await readMarkdown(workspace, saved.path)).toContain("Updated body.");
      await expect(saveMarkdown(workspace, saved.path, "# Revised title\n\nConflict", "stale")).rejects.toThrow(/changed outside/);
    }
    await expect(saveMarkdown(workspace, "../outside.md", "text")).rejects.toThrow(/outside the library/);
  });

  it("moves notes between collections and keeps both files when names collide", async () => {
    const draft = await createDraft(workspace, "Move me");
    const published = await moveMarkdown(workspace, draft.path, "published");
    expect(published.collection).toBe("published");
    const duplicate = await createDraft(workspace, "Move me");
    const moved = await moveMarkdown(workspace, duplicate.path, "published");
    expect(moved.name).toBe("Move me-2.md");
    expect(await readMarkdown(workspace, published.path)).toContain("Move me");
    expect((await moveMarkdown(workspace, moved.path, "library")).collection).toBe("library");
  });

  it("leaves a file intact if the system recycle bin operation fails", async () => {
    trash.item.mockRejectedValueOnce(new Error("Recycle bin unavailable"));
    await expect(deleteMarkdown(workspace, "architecture.md")).rejects.toThrow(/Recycle bin/);
    expect(await readMarkdown(workspace, "architecture.md")).toContain("Public space");
  });

  it("rejects a linked drafts directory before creating files", async () => {
    await rm(workspace.draftsPath, { recursive: true });
    await symlink(workspace.publishedPath, workspace.draftsPath, "junction");
    await expect(createDraft(workspace, "Must not publish")).rejects.toThrow(/real directory/i);
    await expect(readFile(path.join(workspace.publishedPath, "Must not publish.md"), "utf8")).rejects.toThrow();
  });

  it("supports quick capture, frontmatter metadata updates, and multi-term snippet search", async () => {
    const captured = await quickCapture(workspace, "静谧写作工作台的核心在于减少干扰", ["产品", "极简"]);
    expect(captured.collection).toBe("library");
    expect(captured.tags).toEqual(["产品", "极简"]);

    const draft = await createDraft(workspace, "Focus Essay");
    const updated = await updateDocumentMeta(workspace, draft.path, {
      stage: "review",
      tags: ["观点"],
      targetWords: 1800,
    });
    expect(updated.file.stage).toBe("review");
    expect(updated.file.tags).toEqual(["观点"]);
    expect(updated.file.targetWords).toBe(1800);

    // Renaming via H1 heading preserves YAML frontmatter cleanly
    const renamed = await saveMarkdown(workspace, updated.file.path, updated.content.replace("# Focus Essay", "# Quiet Focus"), updated.content);
    expect(renamed.title).toBe("Quiet Focus");
    expect(renamed.stage).toBe("review");
    expect(renamed.tags).toEqual(["观点"]);

    // Multi-term scored search returns snippet preview
    const matches = await searchMarkdown(workspace, "工作台 干扰", "library");
    expect(matches).toHaveLength(1);
    expect(matches[0].path).toBe(captured.path);
    expect(matches[0].matchSnippet).toContain("干扰");
  });

  it("caches 300+ documents in memory and performs incremental updates on file changes", async () => {
    const fsPromises = (await import("node:fs")).promises;
    await Promise.all(
      Array.from({ length: 320 }, (_, i) => {
        const dir = i % 3 === 0 ? workspace.libraryPath : i % 3 === 1 ? workspace.draftsPath : workspace.publishedPath;
        return writeFile(
          path.join(dir, `note-${i}.md`),
          `# Note ${i}\n\n${i === 250 ? "Unique lighthouse beacon phrase" : i === 0 ? "Deleted phantom phrase" : `Routine entry number ${i}`}.\n`,
          "utf8",
        );
      }),
    );

    const firstHits = await searchMarkdown(workspace, "lighthouse", "drafts");
    expect(firstHits).toHaveLength(1);
    expect(firstHits[0].title).toBe("note-250");

    const spy = vi.spyOn(fsPromises, "readFile");
    try {
      const cachedHits = await searchMarkdown(workspace, "lighthouse", "drafts");
      expect(cachedHits).toHaveLength(1);
      const libHits = await searchLibrary(workspace, "Routine");
      expect(libHits.length).toBeGreaterThan(0);
      expect(spy).not.toHaveBeenCalled();

      // Modify one file and delete another; only the modified file should be re-read.
      const modifiedPath = path.join(workspace.draftsPath, "note-250.md");
      await writeFile(modifiedPath, "# Note 250\n\nUpdated harbor lantern phrase.\n", "utf8");
      await rm(path.join(workspace.libraryPath, "note-0.md"));

      const updatedHits = await searchMarkdown(workspace, "harbor lantern", "drafts");
      expect(updatedHits).toHaveLength(1);
      expect(spy).toHaveBeenCalledTimes(1);
      expect((await searchMarkdown(workspace, "lighthouse", "drafts"))).toHaveLength(0);
      expect((await searchMarkdown(workspace, "phantom", "library"))).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });
});

afterAll(async () => { await rm(userData, { recursive: true, force: true }); });
