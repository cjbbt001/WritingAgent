import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const userData = await mkdtemp(path.join(os.tmpdir(), "writing-agent-history-user-"));
vi.mock("electron", () => ({ app: { getPath: () => userData }, shell: { trashItem: vi.fn() } }));

const { createDraft, initializeWorkspace, readMarkdown, saveMarkdown } = await import("./workspace");
const { listSnapshots, migrateHistory, readSnapshot, recordSnapshot, restoreSnapshot } = await import("./history");

describe("Document version history", () => {
  let root: string;
  let workspace: Awaited<ReturnType<typeof initializeWorkspace>>;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "writing-agent-history-"));
    workspace = await initializeWorkspace(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  afterAll(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("records snapshots, deduplicates identical content, and creates baseline before first edit", async () => {
    const draft = await createDraft(workspace, "Notes");
    await saveMarkdown(workspace, draft.path, "# Notes\n\nFirst body.", undefined, undefined, "manual");
    const first = await listSnapshots(workspace, draft.path);
    expect(first).toHaveLength(2);
    expect(first[0].reason).toBe("manual");
    expect(first[1].reason).toBe("autosave");

    const dup = await recordSnapshot(workspace, draft.path, "# Notes\n\nFirst body.", "manual");
    expect(dup.id).toBe(first[0].id);
    expect(await listSnapshots(workspace, draft.path)).toHaveLength(2);
  });

  it("caps retained snapshots per document at 50 and removes evicted files", async () => {
    const draft = await createDraft(workspace, "Many");
    for (let i = 1; i <= 55; i++) {
      await recordSnapshot(workspace, draft.path, `# Many\n\nVersion ${i}`, "manual");
    }
    const list = await listSnapshots(workspace, draft.path);
    expect(list).toHaveLength(50);
    const oldestKept = await readSnapshot(workspace, draft.path, list.at(-1)!.id);
    expect(oldestKept.content).toContain("Version 6");

    const historyBase = path.join(workspace.path, ".draft-one", "history");
    const [docFolder] = await readdir(historyBase);
    const files = await readdir(path.join(historyBase, docFolder));
    expect(files.filter((name) => name.endsWith(".md"))).toHaveLength(50);
  });

  it("migrates history on title rename and creates a pre-restore backup before rolling back", async () => {
    const draft = await createDraft(workspace, "Initial");
    await saveMarkdown(workspace, draft.path, "# Initial\n\nDraft version one.", undefined, undefined, "manual");
    const renamed = await saveMarkdown(workspace, draft.path, "# Renamed\n\nDraft v2.", undefined, undefined, "manual");
    expect(renamed.path).toBe("drafts/Renamed.md");

    const list = await listSnapshots(workspace, renamed.path);
    expect(list.length).toBeGreaterThanOrEqual(2);
    const targetV1 = list.find((item) => item.wordCount === 3 && item.reason === "manual")!;
    expect(targetV1).toBeTruthy();

    const restored = await restoreSnapshot(workspace, renamed.path, targetV1.id, "# Renamed\n\nUnsaved v3.");
    expect(restored.content).toBe("# Initial\n\nDraft version one.");
    expect(restored.file.path).toBe("drafts/Initial.md");
    expect(await readMarkdown(workspace, "drafts/Initial.md")).toBe("# Initial\n\nDraft version one.");

    const afterList = await listSnapshots(workspace, restored.file.path);
    expect(afterList.some((item) => item.reason === "pre-restore")).toBe(true);
    const preRestoreSnap = await readSnapshot(
      workspace,
      restored.file.path,
      afterList.find((item) => item.reason === "pre-restore")!.id,
    );
    expect(preRestoreSnap.content).toBe("# Renamed\n\nUnsaved v3.");
  });

  it("rejects unknown snapshot IDs and merges migrated directories safely", async () => {
    const draft = await createDraft(workspace, "Alpha");
    await recordSnapshot(workspace, draft.path, "# Alpha\n\nOne.", "manual");
    await migrateHistory(workspace, draft.path, "drafts/Beta.md");
    const migrated = await listSnapshots(workspace, "drafts/Beta.md");
    expect(migrated).toHaveLength(1);
    expect(migrated[0].path).toBe("drafts/Beta.md");
    await expect(readSnapshot(workspace, "drafts/Beta.md", "../escape")).rejects.toThrow("Snapshot not found");
  });
});
