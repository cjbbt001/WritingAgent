import { promises as fs } from "node:fs";
import path from "node:path";

function isInside(parent, target) {
  const relative = path.relative(parent, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function parseFrontmatterTagsAndBody(raw) {
  const match = raw.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return { tags: [], body: raw };
  const tags = [];
  let inTagsList = false;
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (inTagsList) {
      const item = line.match(/^\s+-\s+(.+)$/);
      if (item) {
        const clean = item[1].trim().replace(/^["']|["']$/g, "").replace(/^#+/, "");
        if (clean) tags.push(clean);
        continue;
      }
      inTagsList = false;
    }
    const kv = line.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    if (kv[1] === "tags") {
      const val = kv[2].trim();
      if (!val) {
        inTagsList = true;
      } else {
        const inner = val.startsWith("[") && val.endsWith("]") ? val.slice(1, -1) : val;
        for (const part of inner.split(/[,，]/)) {
          const clean = part.trim().replace(/^["']|["']$/g, "").replace(/^#+/, "");
          if (clean) tags.push(clean);
        }
      }
    }
  }
  const body = raw.slice(match[0].length).replace(/^\r?\n/, "");
  return { tags, body };
}

function countWords(rawBody) {
  const visible = rawBody
    .replace(/^#[ \t]*[^\n]*(?:\r?\n|$)/, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  const cjk = (visible.match(/\p{Script=Han}/gu) || []).length;
  const latin = (visible.match(/[\p{Script=Latin}\p{Number}]+(?:[-'’][\p{Script=Latin}\p{Number}]+)*/gu) || []).length;
  return cjk + latin;
}

function extractMatchSnippet(rawBody, terms) {
  const plain = rawBody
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
  return `${start > 0 ? "…" : ""}${plain.slice(start, end).trim()}${end < plain.length ? "…" : ""}`;
}

function parseSourceEntries(rawList) {
  if (!Array.isArray(rawList)) return [];
  const usedAliases = new Set();
  const entries = [];
  for (const raw of rawList) {
    const line = String(raw || "").trim();
    if (!line) continue;
    const match = line.match(/^([^=:\\/]+)=(.+)$/);
    const rawAlias = match ? match[1].trim() : path.basename(line.replace(/[\\/]+$/, "")) || "External";
    const folderPath = (match ? match[2] : line).trim();
    if (!folderPath) continue;
    const safeBase = rawAlias.replace(/[/\\:*?"<>|]/g, "-").trim() || "External";
    let alias = safeBase;
    let suffix = 2;
    while (usedAliases.has(alias.toLocaleLowerCase())) {
      alias = `${safeBase}-${suffix++}`;
    }
    usedAliases.add(alias.toLocaleLowerCase());
    entries.push({ alias, folderPath });
  }
  return entries;
}

export function activate(ctx) {
  const cache = new Map();

  async function resolveMounts() {
    const config = ctx.getConfig();
    const specs = parseSourceEntries(config.sources);
    const mounts = [];
    for (const spec of specs) {
      try {
        const realRoot = await fs.realpath(spec.folderPath);
        const stat = await fs.stat(realRoot);
        if (stat.isDirectory()) {
          mounts.push({ alias: spec.alias, realRoot });
        }
      } catch {
        // Ignore unavailable external mounts gracefully
      }
    }
    return mounts;
  }

  async function syncCache() {
    const mounts = await resolveMounts();
    const seenPaths = new Set();

    for (const mount of mounts) {
      async function walk(dir) {
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
          if (entry.name.startsWith(".")) continue;
          const abs = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(abs);
          } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
            const rel = path.relative(mount.realRoot, abs).split(path.sep).join("/");
            const virtualPath = `@external/${mount.alias}/${rel}`;
            seenPaths.add(virtualPath);
            const stat = await fs.stat(abs, { bigint: true });
            const existing = cache.get(virtualPath);
            if (existing && existing.mtimeNs === stat.mtimeNs && existing.size === stat.size) {
              continue;
            }
            const content = await fs.readFile(abs, "utf8");
            const { tags, body } = parseFrontmatterTagsAndBody(content);
            const title = path.basename(entry.name, path.extname(entry.name));
            const excerpt = body
              .replace(/^#+\s+/gm, "")
              .replace(/[`*_\[\]()!>]/g, "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 180);
            const lowerBody = body.toLocaleLowerCase();
            const file = {
              path: virtualPath,
              name: entry.name,
              title,
              excerpt,
              modifiedAt: Number(stat.mtimeMs),
              collection: "library",
              readOnly: true,
              sourceLabel: mount.alias,
              ...(tags.length ? { tags } : {}),
              wordCount: countWords(body),
            };
            cache.set(virtualPath, {
              mtimeNs: stat.mtimeNs,
              size: stat.size,
              file,
              body,
              lowerTitle: title.toLocaleLowerCase(),
              lowerPath: virtualPath.toLocaleLowerCase(),
              lowerTags: tags.map((t) => t.toLocaleLowerCase()).join(" "),
              lowerBody,
              lowerHeadings: (lowerBody.match(/^#+\s+.+$/gm) || []).join("\n"),
            });
          }
        }
      }
      await walk(mount.realRoot);
    }

    for (const key of cache.keys()) {
      if (!seenPaths.has(key)) cache.delete(key);
    }
    return cache;
  }

  ctx.registerSourceProvider({
    id: "external-folders",
    label: "External Folders",
    async listDocuments() {
      const idx = await syncCache();
      return [...idx.values()].map((entry) => entry.file).sort((a, b) => b.modifiedAt - a.modifiedAt);
    },
    async readDocument(virtualPath) {
      const normalized = String(virtualPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
      if (!normalized.startsWith("@external/")) {
        throw new Error("External document not found or outside mounted folder.");
      }
      const rest = normalized.slice("@external/".length);
      const slash = rest.indexOf("/");
      if (slash <= 0) throw new Error("External document not found or outside mounted folder.");
      const alias = rest.slice(0, slash);
      const innerRel = rest.slice(slash + 1);
      const mounts = await resolveMounts();
      const mount = mounts.find((m) => m.alias === alias);
      if (!mount || !innerRel) throw new Error("External document not found or outside mounted folder.");
      const candidate = path.resolve(mount.realRoot, innerRel);
      if (!isInside(mount.realRoot, candidate) || !candidate.toLowerCase().endsWith(".md")) {
        throw new Error("External document not found or outside mounted folder.");
      }
      const realTarget = await fs.realpath(candidate);
      if (!isInside(mount.realRoot, realTarget)) {
        throw new Error("External document not found or outside mounted folder.");
      }
      return fs.readFile(realTarget, "utf8");
    },
    async searchDocuments(query) {
      const needle = String(query || "").trim().toLocaleLowerCase();
      const idx = await syncCache();
      if (!needle) {
        return [...idx.values()].map((entry) => entry.file).sort((a, b) => b.modifiedAt - a.modifiedAt);
      }
      const terms = needle.split(/\s+/).filter(Boolean);
      const scored = [];
      for (const doc of idx.values()) {
        const haystack = `${doc.lowerTitle}\n${doc.lowerPath}\n${doc.lowerTags}\n${doc.lowerBody}`;
        if (!terms.every((term) => haystack.includes(term))) continue;
        let score = 0;
        if (doc.lowerPath === needle) score += 140;
        if (doc.lowerTitle === needle) score += 120;
        if (doc.lowerTitle.includes(needle)) score += 60;
        if (doc.lowerPath.includes(needle)) score += 25;
        for (const term of terms) {
          const cleanTerm = term.replace(/^#+/, "");
          if (doc.lowerTitle.includes(term) || (cleanTerm && doc.lowerTitle.includes(cleanTerm))) score += 28;
          if (cleanTerm && doc.lowerTags.includes(cleanTerm)) score += 24;
          if (doc.lowerHeadings.includes(term)) score += 14;
          if (doc.lowerPath.includes(term)) score += 10;
          let pos = 0;
          let hits = 0;
          while (hits < 5) {
            const found = doc.lowerBody.indexOf(term, pos);
            if (found === -1) break;
            hits++;
            pos = found + term.length;
          }
          score += hits * 3;
        }
        scored.push({
          score,
          file: { ...doc.file, matchSnippet: extractMatchSnippet(doc.body, terms) },
        });
      }
      return scored
        .sort((a, b) => b.score - a.score || b.file.modifiedAt - a.file.modifiedAt)
        .map((item) => item.file);
    },
  });
}
