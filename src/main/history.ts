import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { DocumentSnapshot, DocumentSnapshotSummary, MarkdownFile, SnapshotReason, WorkspaceInfo } from "../shared/types";
import { countDocumentWords } from "../shared/frontmatter";
import { readMarkdown, saveMarkdown } from "./workspace";

const MAX_SNAPSHOTS = 50;
const AUTOSAVE_WINDOW_MS = 5 * 60 * 1000;
const AUTOSAVE_WORD_THRESHOLD = 15;

let historyWrites: Promise<unknown> = Promise.resolve();

function serializeHistoryWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = historyWrites.catch(() => {}).then(task);
  historyWrites = next;
  return next;
}

function normalizeRelativePath(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.split("/").includes("..") || path.isAbsolute(normalized) || normalized.startsWith("@external/")) {
    throw new Error("Invalid document path for history.");
  }
  return normalized;
}

function docHash(relativePath: string): string {
  return createHash("sha256")
    .update(normalizeRelativePath(relativePath).toLowerCase())
    .digest("hex")
    .slice(0, 16);
}

function docHistoryDir(workspace: WorkspaceInfo, relativePath: string): string {
  return path.join(workspace.path, ".draft-one", "history", docHash(relativePath));
}

function contentDigest(content: string): string {
  return createHash("sha256").update(content.replace(/\r\n/g, "\n")).digest("hex").slice(0, 24);
}

async function readIndex(dir: string): Promise<DocumentSnapshotSummary[]> {
  try {
    const raw = await fs.readFile(path.join(dir, "index.json"), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DocumentSnapshotSummary[]) : [];
  } catch {
    return [];
  }
}

async function writeIndex(dir: string, entries: DocumentSnapshotSummary[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, "index.json");
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(entries, null, 2), "utf8");
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

export async function recordSnapshot(
  workspace: WorkspaceInfo,
  relativePath: string,
  content: string,
  reason: SnapshotReason,
  summary?: string,
): Promise<DocumentSnapshotSummary> {
  return serializeHistoryWrite(async () => {
    const cleanPath = normalizeRelativePath(relativePath);
    const dir = docHistoryDir(workspace, cleanPath);
    const entries = await readIndex(dir);
    const hash = contentDigest(content);
    const words = countDocumentWords(content);
    const now = Date.now();
    const latest = entries[0];

    if (latest && latest.contentHash === hash) {
      return latest;
    }

    if (
      reason === "autosave" &&
      latest &&
      now - latest.createdAt < AUTOSAVE_WINDOW_MS &&
      Math.abs(words - latest.wordCount) < AUTOSAVE_WORD_THRESHOLD
    ) {
      return latest;
    }

    await fs.mkdir(dir, { recursive: true });
    const id = `${now}-${randomUUID().slice(0, 8)}`;
    const entry: DocumentSnapshotSummary = {
      id,
      path: cleanPath,
      createdAt: now,
      reason,
      wordCount: words,
      contentHash: hash,
      ...(summary?.trim() ? { summary: summary.trim() } : {}),
    };

    await fs.writeFile(path.join(dir, `${id}.md`), content, "utf8");
    const updated = [entry, ...entries];
    const evicted = updated.splice(MAX_SNAPSHOTS);
    await writeIndex(dir, updated);
    await Promise.all(
      evicted.map((item) => fs.rm(path.join(dir, `${item.id}.md`), { force: true }).catch(() => {})),
    );
    return entry;
  });
}

export async function listSnapshots(
  workspace: WorkspaceInfo,
  relativePath: string,
): Promise<DocumentSnapshotSummary[]> {
  const dir = docHistoryDir(workspace, relativePath);
  const entries = await readIndex(dir);
  return entries.sort((a, b) => b.createdAt - a.createdAt);
}

export async function readSnapshot(
  workspace: WorkspaceInfo,
  relativePath: string,
  snapshotId: string,
): Promise<DocumentSnapshot> {
  const dir = docHistoryDir(workspace, relativePath);
  const entries = await readIndex(dir);
  const entry = entries.find((item) => item.id === snapshotId);
  if (!entry) throw new Error("Snapshot not found.");
  const content = await fs.readFile(path.join(dir, `${entry.id}.md`), "utf8");
  return { ...entry, content };
}

export async function migrateHistory(
  workspace: WorkspaceInfo,
  oldRelativePath: string,
  newRelativePath: string,
): Promise<void> {
  return serializeHistoryWrite(async () => {
    const oldClean = normalizeRelativePath(oldRelativePath);
    const newClean = normalizeRelativePath(newRelativePath);
    const oldDir = docHistoryDir(workspace, oldClean);
    const newDir = docHistoryDir(workspace, newClean);
    const oldEntries = await readIndex(oldDir);
    if (!oldEntries.length) return;

    if (oldDir === newDir) {
      await writeIndex(
        oldDir,
        oldEntries.map((entry) => ({ ...entry, path: newClean })),
      );
      return;
    }

    await fs.mkdir(newDir, { recursive: true });
    const existingNew = await readIndex(newDir);
    const seenIds = new Set(existingNew.map((item) => item.id));
    const merged: DocumentSnapshotSummary[] = [...existingNew];

    for (const entry of oldEntries) {
      if (seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      const srcFile = path.join(oldDir, `${entry.id}.md`);
      const dstFile = path.join(newDir, `${entry.id}.md`);
      try {
        await fs.copyFile(srcFile, dstFile);
        merged.push({ ...entry, path: newClean });
      } catch {
        // Skip missing snapshot file cleanly
      }
    }

    merged.sort((a, b) => b.createdAt - a.createdAt);
    const evicted = merged.splice(MAX_SNAPSHOTS);
    await writeIndex(newDir, merged);
    await Promise.all(
      evicted.map((item) => fs.rm(path.join(newDir, `${item.id}.md`), { force: true }).catch(() => {})),
    );
    await fs.rm(oldDir, { recursive: true, force: true }).catch(() => {});
  });
}

export async function restoreSnapshot(
  workspace: WorkspaceInfo,
  relativePath: string,
  snapshotId: string,
  currentUnsavedContent?: string,
): Promise<{ file: MarkdownFile; content: string }> {
  normalizeRelativePath(relativePath);
  const snapshot = await readSnapshot(workspace, relativePath, snapshotId);
  const disk = await readMarkdown(workspace, relativePath);
  const backupContent = currentUnsavedContent !== undefined ? currentUnsavedContent : disk;
  await recordSnapshot(workspace, relativePath, backupContent, "pre-restore");
  const file = await saveMarkdown(workspace, relativePath, snapshot.content, undefined, undefined, "manual");
  return { file, content: snapshot.content };
}
