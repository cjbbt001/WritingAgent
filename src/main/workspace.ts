import { app } from "electron";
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
      const title = content.match(/^#\s+(.+)$/m)?.[1]?.trim() || path.basename(entry.name, path.extname(entry.name));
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
  return value.trim().normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "Untitled";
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
  await requireCollectionDirectory(workspace, "drafts");
  const target = await unusedPath(workspace.draftsPath, title);
  await fs.writeFile(target, `# ${title.trim() || "Untitled"}\n\n`, { encoding: "utf8", flag: "wx" });
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === target)!;
}

export async function saveDraft(workspace: WorkspaceInfo, relativePath: string, content: string, expectedContent?: string): Promise<void> {
  const realDrafts = await requireCollectionDirectory(workspace, "drafts");
  const target = await resolveLibraryPath(workspace, relativePath);
  if (!isInside(realDrafts, target) || !target.toLowerCase().endsWith(".md")) {
    throw new Error("Drafts can only be saved inside library/drafts.");
  }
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
  await fs.unlink(target);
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
  await fs.rename(source, destination);
  return (await listMarkdown(workspace)).find((file) => path.join(workspace.libraryPath, file.path) === destination)!;
}

export async function searchLibrary(workspace: WorkspaceInfo, query: string, limit = 8): Promise<Array<{ path: string; title: string; excerpt: string }>> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const files = (await listMarkdown(workspace)).filter((file) => file.collection === "library");
  const results: Array<{ path: string; title: string; excerpt: string; score: number }> = [];
  for (const file of files) {
    const content = await readMarkdown(workspace, file.path);
    const titleMatch = file.title.toLowerCase().includes(needle);
    const bodyMatch = content.toLowerCase().includes(needle);
    if (titleMatch || bodyMatch) results.push({ path: file.path, title: file.title, excerpt: file.excerpt, score: titleMatch ? 0 : 1 });
  }
  return results.sort((a, b) => a.score - b.score).slice(0, limit).map(({ score: _score, ...result }) => result);
}

export async function getDraftContext(workspace: WorkspaceInfo, relativePath?: string): Promise<string> {
  if (!relativePath) return "No draft is currently open.";
  const content = await readMarkdown(workspace, relativePath);
  return `Open draft: ${relativePath}\n\n${content.slice(0, 12000)}`;
}
