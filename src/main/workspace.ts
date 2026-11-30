import { app, shell } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { MarkdownFile, WorkspaceInfo } from "../shared/types";

const workspaceStatePath = () => path.join(app.getPath("userData"), "workspace.json");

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

async function walkMarkdown(root: string, base = root): Promise<MarkdownFile[]> {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const files: MarkdownFile[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...await walkMarkdown(absolute, base));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      const [content, stat] = await Promise.all([fs.readFile(absolute, "utf8"), fs.stat(absolute)]);
      const title = path.basename(entry.name, path.extname(entry.name));
      const excerpt = content.replace(/^---\s*$[\s\S]*?^---\s*$\n?/m, "").replace(/^#+\s+/gm, "").replace(/[`*_\[\]()!>]/g, "").replace(/\s+/g, " ").trim().slice(0, 180);
      const relative = path.relative(base, absolute).split(path.sep).join("/");
      const topLevel = relative.split("/")[0];
      const collection = topLevel === "drafts" ? "drafts" : topLevel === "published" ? "published" : "library";
      files.push({ path: relative, name: entry.name, title, excerpt, modifiedAt: stat.mtimeMs, collection });
    }
  }
  return files;
}

export async function listMarkdown(workspace: WorkspaceInfo): Promise<MarkdownFile[]> {
  return (await walkMarkdown(workspace.libraryPath)).sort((a, b) => b.modifiedAt - a.modifiedAt);
}

export async function searchMarkdown(workspace: WorkspaceInfo, query: string, collection: MarkdownFile["collection"]): Promise<MarkdownFile[]> {
  const needle = query.trim().toLocaleLowerCase();
  const files = (await listMarkdown(workspace)).filter((file) => file.collection === collection);
  if (!needle) return files;
  const matches: MarkdownFile[] = [];
  for (const file of files) {
    const content = await readMarkdown(workspace, file.path);
    if (`${file.title}\n${file.path}\n${content}`.toLocaleLowerCase().includes(needle)) matches.push(file);
  }
  return matches;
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

export async function saveMarkdown(workspace: WorkspaceInfo, relativePath: string, content: string, expectedContent?: string, collection?: "drafts"): Promise<MarkdownFile> {
  const source = collection === "drafts"
    ? await resolveDraftPath(workspace, relativePath)
    : await resolveLibraryPath(workspace, relativePath);
  if (!source.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be edited.");
  const previous = await fs.readFile(source, "utf8");
  if (expectedContent !== undefined && previous !== expectedContent) throw new Error("This file changed outside the editor. Reload it before saving to avoid overwriting changes.");
  const title = content.match(/^#[ \t]+(.+?)(?:\r?\n|$)/)?.[1]?.trim() || path.basename(source, path.extname(source));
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
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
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
  if (!["library", "drafts", "published"].includes(collection)) throw new Error("Unknown collection.");
  const source = await resolveLibraryPath(workspace, relativePath);
  if (!source.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be moved.");
  const directory = collection === "library" ? await fs.realpath(workspace.libraryPath) : await requireCollectionDirectory(workspace, collection);
  if (path.dirname(source) === directory) return (await listMarkdown(workspace)).find((file) => file.path === relativePath)!;
  const destination = await unusedPath(directory, path.basename(source, path.extname(source)));
  await moveWithAssetLinks(workspace, source, destination);
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
}

export async function saveDraft(workspace: WorkspaceInfo, relativePath: string, content: string, expectedContent?: string): Promise<void> {
  const target = await resolveDraftPath(workspace, relativePath);
  if (expectedContent !== undefined && await fs.readFile(target, "utf8") !== expectedContent) {
    throw new Error("This draft changed outside the editor. Reload it before saving to avoid overwriting changes.");
  }
  await fs.writeFile(target, content, "utf8");
}

export async function deleteMarkdown(workspace: WorkspaceInfo, relativePath: string): Promise<void> {
  const target = await resolveLibraryPath(workspace, relativePath);
  if (!target.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be deleted.");
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error("Only Markdown files can be deleted.");
  await shell.trashItem(target);
}

export async function renameMarkdown(workspace: WorkspaceInfo, relativePath: string, name: string): Promise<MarkdownFile> {
  const source = await resolveLibraryPath(workspace, relativePath);
  if (!source.toLowerCase().endsWith(".md")) throw new Error("Only Markdown files can be renamed.");
  const fileName = `${safeSlug(name.replace(/\.md$/i, ""))}.md`;
  const destination = path.join(path.dirname(source), fileName);
  if (source !== destination) {
    try { await fs.access(destination); throw new Error("A file with that name already exists."); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await fs.rename(source, destination);
  }
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
}

export async function publishDraft(workspace: WorkspaceInfo, relativePath: string): Promise<MarkdownFile> {
  const realDrafts = await requireCollectionDirectory(workspace, "drafts");
  await requireCollectionDirectory(workspace, "published");
  const source = await resolveLibraryPath(workspace, relativePath);
  if (!isInside(realDrafts, source) || !source.toLowerCase().endsWith(".md")) {
    throw new Error("Only drafts can be published.");
  }
  const destination = await unusedPath(workspace.publishedPath, path.basename(source, ".md"));
  await moveWithAssetLinks(workspace, source, destination);
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
}

export async function searchLibrary(workspace: WorkspaceInfo, query: string, collection?: MarkdownFile["collection"]): Promise<MarkdownFile[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const results: { file: MarkdownFile; score: number }[] = [];
  for (const file of await listMarkdown(workspace)) {
    if (collection && file.collection !== collection) continue;
    const filePath = file.path.toLowerCase();
    if (filePath === needle) results.push({ file, score: 0 });
    else if (file.title.toLowerCase().includes(needle)) results.push({ file, score: 1 });
    else if (filePath.includes(needle)) results.push({ file, score: 2 });
    else if ((await readMarkdown(workspace, file.path)).toLowerCase().includes(needle)) results.push({ file, score: 3 });
  }
  return results.sort((a, b) => a.score - b.score).slice(0, 8).map(({ file }) => file);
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
