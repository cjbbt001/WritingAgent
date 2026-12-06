import { app, shell } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { DocumentMeta, MarkdownFile, SnapshotReason, WorkspaceInfo } from "../shared/types";
import { countDocumentWords, normalizeTags, parseFrontmatter, serializeFrontmatter, stripFrontmatter, withFrontmatter } from "../shared/frontmatter";
import { listSnapshots, migrateHistory, recordSnapshot } from "./history";

const workspaceStatePath = () => path.join(app.getPath("userData"), "workspace.json");

export function isExternalDocumentPath(relativePath: string): boolean {
  return relativePath.replace(/\\/g, "/").replace(/^\/+/, "").startsWith("@external/");
}

export async function getWorkspace(): Promise<WorkspaceInfo | null> {
  try {
    const { path: root } = JSON.parse(await fs.readFile(workspaceStatePath(), "utf8")) as { path: string };
    return resolveWorkspace(root);
  } catch {
    return null;
  }
}

export async function initializeWorkspace(root: string): Promise<WorkspaceInfo> {
  const absoluteRoot = path.resolve(root);
  await fs.mkdir(absoluteRoot, { recursive: true });
  await Promise.all([
    fs.mkdir(path.join(absoluteRoot, "library", "drafts"), { recursive: true }),
    fs.mkdir(path.join(absoluteRoot, "library", "published"), { recursive: true }),
  ]);
  const workspace = resolveWorkspace(absoluteRoot);
  await fs.writeFile(workspaceStatePath(), JSON.stringify({ path: absoluteRoot }, null, 2), "utf8");
  return workspace;
}

export function resolveWorkspace(root: string): WorkspaceInfo {
  const absoluteRoot = path.resolve(root);
  const libraryPath = path.join(absoluteRoot, "library");
  return {
    path: absoluteRoot,
    libraryPath,
    draftsPath: path.join(libraryPath, "drafts"),
    publishedPath: path.join(libraryPath, "published"),
  };
}

function isInside(parent: string, target: string): boolean {
  const relative = path.relative(parent, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

export async function resolveLibraryPath(workspace: WorkspaceInfo, relativePath: string): Promise<string> {
  const target = path.resolve(workspace.libraryPath, relativePath);
  if (!isInside(workspace.libraryPath, target)) throw new Error("Path is outside the library.");
  const realLibrary = await fs.realpath(workspace.libraryPath);
  const realTarget = await fs.realpath(target);
  if (!isInside(realLibrary, realTarget)) throw new Error("Path resolves outside the library.");
  return realTarget;
}

async function requireCollectionDirectory(workspace: WorkspaceInfo, collection: "drafts" | "published"): Promise<string> {
  const directory = path.join(workspace.libraryPath, collection);
  const stat = await fs.lstat(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`library/${collection} must be a real directory, not a link.`);
  const real = await fs.realpath(directory);
  const realLibrary = await fs.realpath(workspace.libraryPath);
  if (!isInside(realLibrary, real)) throw new Error("Collection directory resolves outside the library.");
  return real;
}

async function resolveDraftPath(workspace: WorkspaceInfo, relativePath: string): Promise<string> {
  const realDrafts = await requireCollectionDirectory(workspace, "drafts");
  const target = await resolveLibraryPath(workspace, relativePath);
  if (!isInside(realDrafts, target) || !target.toLowerCase().endsWith(".md")) {
    throw new Error("Drafts can only be saved inside library/drafts.");
  }
  return target;
}

interface IndexedDocument {
  mtimeNs: bigint;
  size: bigint;
  file: MarkdownFile;
  content: string;
  lowerTitle: string;
  lowerPath: string;
  lowerTags: string;
  lowerBody: string;
  lowerHeadings: string;
}

const workspaceIndexes = new Map<string, Map<string, IndexedDocument>>();

export async function invalidateWorkspaceIndex(workspace: WorkspaceInfo, relativePath?: string): Promise<void> {
  const realLibrary = await fs.realpath(workspace.libraryPath).catch(() => path.resolve(workspace.libraryPath));
  if (!relativePath) {
    workspaceIndexes.delete(realLibrary);
    return;
  }
  const cache = workspaceIndexes.get(realLibrary);
  cache?.delete(relativePath.replace(/\\/g, "/"));
}

function buildIndexedDocument(
  relative: string,
  name: string,
  content: string,
  mtimeMs: number,
  mtimeNs: bigint,
  size: bigint,
): IndexedDocument {
  const parsed = parseFrontmatter(content);
  const title = path.basename(name, path.extname(name));
  const excerpt = parsed.body.replace(/^#+\s+/gm, "").replace(/[`*_\[\]()!>]/g, "").replace(/\s+/g, " ").trim().slice(0, 180);
  const topLevel = relative.split("/")[0];
  const collection = topLevel === "drafts" ? "drafts" : topLevel === "published" ? "published" : "library";
  const wordCount = countDocumentWords(content);
  const file: MarkdownFile = {
    path: relative,
    name,
    title,
    excerpt,
    modifiedAt: mtimeMs,
    collection,
    ...(parsed.meta.tags?.length ? { tags: parsed.meta.tags } : {}),
    ...(parsed.meta.stage ? { stage: parsed.meta.stage } : {}),
    ...(parsed.meta.targetWords ? { targetWords: parsed.meta.targetWords } : {}),
    ...(parsed.meta.platform ? { platform: parsed.meta.platform } : {}),
    ...(parsed.meta.style ? { style: parsed.meta.style } : {}),
    wordCount,
  };
  const lowerBody = parsed.body.toLocaleLowerCase();
  return {
    mtimeNs,
    size,
    file,
    content,
    lowerTitle: title.toLocaleLowerCase(),
    lowerPath: relative.toLocaleLowerCase(),
    lowerTags: (file.tags || []).map((tag) => tag.toLocaleLowerCase()).join(" "),
    lowerBody,
    lowerHeadings: (lowerBody.match(/^#+\s+.+$/gm) || []).join("\n"),
  };
}

async function syncWorkspaceIndex(workspace: WorkspaceInfo): Promise<Map<string, IndexedDocument>> {
  const realLibrary = await fs.realpath(workspace.libraryPath);
  let cache = workspaceIndexes.get(realLibrary);
  if (!cache) {
    cache = new Map();
    workspaceIndexes.set(realLibrary, cache);
  }
  const seen = new Set<string>();

  async function walk(root: string): Promise<void> {
    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const absolute = path.join(root, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        const relative = path.relative(realLibrary, absolute).split(path.sep).join("/");
        seen.add(relative);
        const stat = await fs.stat(absolute, { bigint: true });
        const existing = cache!.get(relative);
        if (existing && existing.mtimeNs === stat.mtimeNs && existing.size === stat.size) {
          continue;
        }
        const content = await fs.readFile(absolute, "utf8");
        cache!.set(
          relative,
          buildIndexedDocument(relative, entry.name, content, Number(stat.mtimeMs), stat.mtimeNs, stat.size),
        );
      }
    }
  }

  await walk(realLibrary);
  for (const key of cache.keys()) {
    if (!seen.has(key)) cache.delete(key);
  }
  return cache;
}

export async function listMarkdown(workspace: WorkspaceInfo): Promise<MarkdownFile[]> {
  const index = await syncWorkspaceIndex(workspace);
  return [...index.values()].map((entry) => entry.file).sort((a, b) => b.modifiedAt - a.modifiedAt);
}

function extractMatchSnippet(raw: string, terms: string[]): string | undefined {
  const plain = stripFrontmatter(raw)
    .replace(/^#+\s+/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return undefined;
  const lower = plain.toLocaleLowerCase();
  let hit = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx >= 0 && (hit === -1 || idx < hit)) hit = idx;
  }
  if (hit === -1) return plain.slice(0, 80);
  const start = Math.max(0, hit - 20);
  const end = Math.min(plain.length, hit + 64);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < plain.length ? "…" : "";
  return `${prefix}${plain.slice(start, end).trim()}${suffix}`;
}

function scoreDocument(doc: IndexedDocument, needle: string, terms: string[]): number {
  const { lowerTitle: title, lowerPath: filePath, lowerTags: tagsText, lowerBody: body, lowerHeadings: headings } = doc;
  const haystack = `${title}\n${filePath}\n${tagsText}\n${body}`;
  if (!terms.every((term) => haystack.includes(term))) return -1;

  let score = 0;
  if (filePath === needle) score += 140;
  if (title === needle) score += 120;
  if (title.includes(needle)) score += 60;
  if (filePath.includes(needle)) score += 25;
  for (const term of terms) {
    const cleanTerm = term.replace(/^#+/, "");
    if (title.includes(term) || (cleanTerm && title.includes(cleanTerm))) score += 28;
    if (cleanTerm && tagsText.includes(cleanTerm)) score += 24;
    if (headings.includes(term)) score += 14;
    if (filePath.includes(term)) score += 10;
    let pos = 0;
    let hits = 0;
    while (hits < 5) {
      const found = body.indexOf(term, pos);
      if (found === -1) break;
      hits++;
      pos = found + term.length;
    }
    score += hits * 3;
  }
  return score;
}

export async function searchMarkdown(workspace: WorkspaceInfo, query: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile[]> {
  const needle = query.trim().toLocaleLowerCase();
  const index = await syncWorkspaceIndex(workspace);
  const docs = [...index.values()].filter((doc) => doc.file.collection === collection);
  if (!needle) return docs.map((doc) => doc.file).sort((a, b) => b.modifiedAt - a.modifiedAt);
  const terms = needle.split(/\s+/).filter(Boolean);
  const scored: Array<{ file: MarkdownFile; score: number }> = [];
  for (const doc of docs) {
    const score = scoreDocument(doc, needle, terms);
    if (score >= 0) {
      scored.push({ file: { ...doc.file, matchSnippet: extractMatchSnippet(doc.content, terms) }, score });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score || b.file.modifiedAt - a.file.modifiedAt)
    .map(({ file }) => file);
}

export async function readMarkdown(workspace: WorkspaceInfo, relativePath: string): Promise<string> {
  const target = await resolveLibraryPath(workspace, relativePath);
  if (!target.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be read.");
  return fs.readFile(target, "utf8");
}

function safeSlug(value: string): string {
  const name = value.trim().normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/[. ]+$/g, "").slice(0, 100) || "Untitled";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name;
}

async function unusedPath(directory: string, name: string): Promise<string> {
  const initial = path.join(directory, `${safeSlug(name)}.md`);
  let candidate = initial;
  let suffix = 2;
  while (true) {
    try { await fs.access(candidate); candidate = path.join(directory, `${safeSlug(name)}-${suffix++}.md`); }
    catch { return candidate; }
  }
}

export async function createDraft(workspace: WorkspaceInfo, title: string): Promise<MarkdownFile> {
  return createMarkdown(workspace, title, "drafts");
}

export async function createMarkdown(workspace: WorkspaceInfo, title: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile> {
  if (!["library", "drafts", "published"].includes(collection)) throw new Error("Unknown collection.");
  const directory = collection === "library" ? await fs.realpath(workspace.libraryPath) : await requireCollectionDirectory(workspace, collection);
  const target = await unusedPath(directory, title);
  await fs.writeFile(target, `# ${path.basename(target, ".md")}\n\n`, { encoding: "utf8", flag: "wx" });
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === target)!;
}

export async function saveMarkdown(
  workspace: WorkspaceInfo,
  relativePath: string,
  content: string,
  expectedContent?: string,
  collection?: "drafts",
  reason: SnapshotReason = "manual",
): Promise<MarkdownFile> {
  if (isExternalDocumentPath(relativePath)) {
    throw new Error("External source documents are read-only.");
  }
  const source = collection === "drafts"
    ? await resolveDraftPath(workspace, relativePath)
    : await resolveLibraryPath(workspace, relativePath);
  if (!source.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be edited.");
  const previous = await fs.readFile(source, "utf8");
  if (expectedContent !== undefined && previous !== expectedContent) throw new Error("This file changed outside the editor. Reload it before saving to avoid overwriting changes.");
  const title = stripFrontmatter(content).match(/^#[ \t]+(.+?)(?:\r?\n|$)/)?.[1]?.trim() || path.basename(source, path.extname(source));
  const destination = path.join(path.dirname(source), `${safeSlug(title)}.md`);
  const caseOnly = source !== destination && source.toLowerCase() === destination.toLowerCase();
  if (source !== destination && !caseOnly) {
    await fs.link(source, destination).catch((error: NodeJS.ErrnoException) => { if (error.code === "EEXIST") throw new Error("A file with that title already exists."); throw error; });
  }
  try {
    await fs.writeFile(source, content, "utf8");
    if (caseOnly) await fs.rename(source, destination);
    else if (source !== destination) await fs.unlink(source);
  } catch (error) {
    if (source !== destination && !caseOnly) await fs.unlink(destination).catch(() => {});
    throw error;
  }
  const saved = (await (async () => {
    await invalidateWorkspaceIndex(workspace, relativePath);
    return listMarkdown(workspace);
  })()).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
  if (previous !== content) {
    const existing = await listSnapshots(workspace, relativePath);
    if (!existing.length) {
      await recordSnapshot(workspace, relativePath, previous, "autosave");
    }
    if (saved.path !== relativePath) {
      await migrateHistory(workspace, relativePath, saved.path);
    }
    await recordSnapshot(workspace, saved.path, content, reason);
  } else if (saved.path !== relativePath) {
    await migrateHistory(workspace, relativePath, saved.path);
  }
  return saved;
}

async function moveWithAssetLinks(workspace: WorkspaceInfo, sourcePath: string, destinationPath: string): Promise<void> {
  const content = await fs.readFile(sourcePath, "utf8");
  const assets = path.join(await fs.realpath(workspace.libraryPath), "assets");
  const sourceDirectory = path.dirname(sourcePath);
  const destinationDirectory = path.dirname(destinationPath);
  const updated = content.replace(/(!\[[^\]]*\]\()([^\s)]+)(\))/g, (match, before: string, target: string, after: string) => {
    if (/^(?:[a-z]+:|\/\/|#)/i.test(target)) return match;
    let resolved: string;
    try { resolved = path.resolve(sourceDirectory, decodeURIComponent(target)); } catch { return match; }
    if (!isInside(assets, resolved) || sourceDirectory === destinationDirectory) return match;
    const relative = path.relative(destinationDirectory, resolved).split(path.sep).map(encodeURIComponent).join("/");
    return before + relative + after;
  });
  if (updated === content) await fs.link(sourcePath, destinationPath);
  else await fs.writeFile(destinationPath, updated, { encoding: "utf8", flag: "wx" });
  try {
    if (updated !== content && (await fs.readFile(sourcePath, "utf8")) !== content) {
      throw new Error("This file changed while it was being moved. Try again.");
    }
    await fs.unlink(sourcePath);
  } catch (error) {
    await fs.rm(destinationPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function moveMarkdown(workspace: WorkspaceInfo, relativePath: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile> {
  if (isExternalDocumentPath(relativePath)) throw new Error("External source documents are read-only.");
  if (!["library", "drafts", "published"].includes(collection)) throw new Error("Unknown collection.");
  const source = await resolveLibraryPath(workspace, relativePath);
  if (!source.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be moved.");
  const directory = collection === "library" ? await fs.realpath(workspace.libraryPath) : await requireCollectionDirectory(workspace, collection);
  if (path.dirname(source) === directory) return (await listMarkdown(workspace)).find((file) => file.path === relativePath)!;
  const destination = await unusedPath(directory, path.basename(source, path.extname(source)));
  await moveWithAssetLinks(workspace, source, destination);
  const moved = (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
  if (moved.path !== relativePath) await migrateHistory(workspace, relativePath, moved.path);
  return moved;
}

export async function saveDraft(workspace: WorkspaceInfo, relativePath: string, content: string, expectedContent?: string): Promise<void> {
  if (isExternalDocumentPath(relativePath)) throw new Error("External source documents are read-only.");
  const target = await resolveDraftPath(workspace, relativePath);
  if (expectedContent !== undefined && await fs.readFile(target, "utf8") !== expectedContent) {
    throw new Error("This draft changed outside the editor. Reload it before saving to avoid overwriting changes.");
  }
  await fs.writeFile(target, content, "utf8");
  await invalidateWorkspaceIndex(workspace, relativePath);
}

export async function deleteMarkdown(workspace: WorkspaceInfo, relativePath: string): Promise<void> {
  if (isExternalDocumentPath(relativePath)) throw new Error("External source documents are read-only.");
  const target = await resolveLibraryPath(workspace, relativePath);
  if (!target.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be deleted.");
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error("Only Markdown files can be deleted.");
  await shell.trashItem(target);
  await invalidateWorkspaceIndex(workspace, relativePath);
}

export async function renameMarkdown(workspace: WorkspaceInfo, relativePath: string, name: string): Promise<MarkdownFile> {
  if (isExternalDocumentPath(relativePath)) throw new Error("External source documents are read-only.");
  const source = await resolveLibraryPath(workspace, relativePath);
  if (!source.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be renamed.");
  const fileName = `${safeSlug(name.replace(/\.md$/i, ""))}.md`;
  const destination = path.join(path.dirname(source), fileName);
  if (source !== destination) {
    try { await fs.access(destination); throw new Error("A file with that name already exists."); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await fs.rename(source, destination);
  }
  const renamed = (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
  if (renamed.path !== relativePath) await migrateHistory(workspace, relativePath, renamed.path);
  return renamed;
}

export async function publishDraft(workspace: WorkspaceInfo, relativePath: string): Promise<MarkdownFile> {
  if (isExternalDocumentPath(relativePath)) throw new Error("External source documents are read-only.");
  const realDrafts = await requireCollectionDirectory(workspace, "drafts");
  await requireCollectionDirectory(workspace, "published");
  const source = await resolveLibraryPath(workspace, relativePath);
  if (!isInside(realDrafts, source) || !source.toLowerCase().endsWith(".md")) {
    throw new Error("Only drafts can be published.");
  }
  const destination = await unusedPath(workspace.publishedPath, path.basename(source, ".md"));
  await moveWithAssetLinks(workspace, source, destination);
  const published = (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
  if (published.path !== relativePath) await migrateHistory(workspace, relativePath, published.path);
  await recordSnapshot(workspace, published.path, await fs.readFile(destination, "utf8"), "publish");
  return published;
}

export async function searchLibrary(workspace: WorkspaceInfo, query: string, collection?: MarkdownFile["collection"]): Promise<MarkdownFile[]> {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const terms = needle.split(/\s+/).filter(Boolean);
  const index = await syncWorkspaceIndex(workspace);
  const results: { file: MarkdownFile; score: number }[] = [];
  for (const doc of index.values()) {
    if (collection && doc.file.collection !== collection) continue;
    const score = scoreDocument(doc, needle, terms);
    if (score >= 0) {
      results.push({ file: { ...doc.file, matchSnippet: extractMatchSnippet(doc.content, terms) }, score });
    }
  }
  return results
    .sort((a, b) => b.score - a.score || b.file.modifiedAt - a.file.modifiedAt)
    .slice(0, 8)
    .map(({ file }) => file);
}

export async function quickCapture(workspace: WorkspaceInfo, rawText: string, tags?: string[]): Promise<MarkdownFile> {
  const text = rawText.trim();
  if (!text) throw new Error("Capture content cannot be empty.");
  const firstLine = text.split(/\r?\n/, 1)[0].replace(/^#+\s*/, "").trim();
  const baseTitle = firstLine.slice(0, 28) || "灵感速记";
  const directory = await fs.realpath(workspace.libraryPath);
  const target = await unusedPath(directory, baseTitle);
  const finalTitle = path.basename(target, ".md");
  const cleanTags = normalizeTags(tags);
  const header = cleanTags.length ? serializeFrontmatter({ tags: cleanTags }) : "";
  const body = text.includes("\n") ? `# ${finalTitle}\n\n${text}\n` : `# ${finalTitle}\n\n${text}\n`;
  await fs.writeFile(target, `${header}${body}`, { encoding: "utf8", flag: "wx" });
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === target)!;
}

export async function updateDocumentMeta(
  workspace: WorkspaceInfo,
  relativePath: string,
  patch: Partial<DocumentMeta>,
): Promise<{ file: MarkdownFile; content: string }> {
  if (isExternalDocumentPath(relativePath)) throw new Error("External source documents are read-only.");
  const source = await resolveLibraryPath(workspace, relativePath);
  if (!source.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be updated.");
  const previous = await fs.readFile(source, "utf8");
  const updated = withFrontmatter(previous, patch);
  if (updated !== previous) {
    await fs.writeFile(source, updated, "utf8");
    await invalidateWorkspaceIndex(workspace, relativePath);
  }
  const file = (await listMarkdown(workspace)).find((item) => path.join(workspace.libraryPath, item.path) === source)!;
  return { file, content: updated };
}

export async function getPinnedMaterialsContext(workspace: WorkspaceInfo, pinnedPaths: string[]): Promise<string> {
  const unique = [...new Set(pinnedPaths.map((p) => p.trim()).filter(Boolean))].slice(0, 4);
  if (!unique.length) return "";
  const all = await listMarkdown(workspace);
  const sections: string[] = [];
  for (const relativePath of unique) {
    const file = all.find((item) => item.path === relativePath);
    if (!file) continue;
    try {
      const content = stripFrontmatter(await readMarkdown(workspace, file.path)).trim();
      const limit = 4000;
      const excerpt = content.length > limit
        ? `${content.slice(0, limit)}\n...(truncated; call read_material with "${file.path}" for full text)`
        : content;
      sections.push(`### Reference: ${file.title} (${file.path})\n${excerpt}`);
    } catch {
      // Skip unreadable references cleanly
    }
  }
  return sections.length ? `Pinned library references:\n\n${sections.join("\n\n")}` : "";
}

export async function getDraftContext(workspace: WorkspaceInfo, relativePath?: string, snapshot?: string): Promise<string> {
  if (!relativePath) return "No draft is currently open.";
  const content = snapshot ?? await readMarkdown(workspace, relativePath);
  const limit = 12000;
  if (content.length > limit) {
    return `Open draft: ${relativePath} (truncated to first ${limit} of ${content.length} chars; call read_open_draft to read the full text)\n\n${content.slice(0, limit)}`;
  }
  return `Open draft: ${relativePath}\n\n${content}`;
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
};

export async function saveImageAsset(workspace: WorkspaceInfo, dataBase64: string, mimeType: string, sourceRelativePath?: string): Promise<string> {
  const ext = IMAGE_EXTENSIONS[mimeType.toLowerCase()];
  if (!ext) throw new Error("Unsupported image format.");
  const raw = dataBase64.replace(/^data:[^;]+;base64,/, "");
  const buffer = Buffer.from(raw, "base64");
  if (!buffer.length || buffer.length > 20 * 1024 * 1024) {
    throw new Error("Image is empty or exceeds the 20 MB limit.");
  }
  const realLibrary = await fs.realpath(workspace.libraryPath);
  const assetsDir = path.join(realLibrary, "assets");
  await fs.mkdir(assetsDir, { recursive: true });
  const realAssets = await fs.realpath(assetsDir);
  if (!isInside(realLibrary, realAssets)) throw new Error("Assets directory resolves outside the library.");
  const fileName = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
  const target = path.join(realAssets, fileName);
  await fs.writeFile(target, buffer, { flag: "wx" });
  const fromDir = sourceRelativePath ? path.dirname(path.join(realLibrary, sourceRelativePath)) : realLibrary;
  return path.relative(fromDir, target).split(path.sep).join("/");
}

export async function readImageAsset(workspace: WorkspaceInfo, documentPath: string, imagePath: string): Promise<string> {
  const document = await resolveLibraryPath(workspace, documentPath);
  const library = await fs.realpath(workspace.libraryPath);
  const assets = await fs.realpath(path.join(library, "assets"));
  if (!isInside(library, assets)) throw new Error("Invalid assets directory.");
  const image = await fs.realpath(path.resolve(path.dirname(document), decodeURIComponent(imagePath)));
  if (!isInside(assets, image)) throw new Error("Invalid image path.");
  const mime = Object.entries(IMAGE_EXTENSIONS).find(([, extension]) => extension === path.extname(image).toLowerCase())?.[0];
  const stat = await fs.stat(image);
  if (!mime || !stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error("Unsupported image.");
  return "data:" + mime + ";base64," + (await fs.readFile(image)).toString("base64");
}
