import type { DocumentMeta, DraftStage } from "./types";

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const VALID_STAGES = new Set<DraftStage>(["idea", "drafting", "review", "ready"]);

export interface ParsedDocument {
  meta: DocumentMeta;
  rawFrontmatter: string;
  body: string;
}

export interface OutlineHeading {
  level: 1 | 2 | 3;
  text: string;
  index: number;
}

function unquote(raw: string): string {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).replace(/\\(["'\\])/g, "$1").trim();
  }
  return trimmed;
}

function formatScalar(value: string): string {
  if (!value) return '""';
  if (/[:#\[\]{},&*?|>!'"%@`]|^\s|\s$/.test(value)) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return value;
}

export function normalizeTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const clean = String(tag).trim().replace(/^#+/, "").replace(/[\r\n,[\]]/g, "").slice(0, 28);
    if (!clean) continue;
    const key = clean.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result.slice(0, 12);
}

export function parseFrontmatter(raw: string): ParsedDocument {
  const match = raw.match(FRONTMATTER_RE);
  if (!match) {
    return { meta: {}, rawFrontmatter: "", body: raw };
  }
  const block = match[1];
  const meta: DocumentMeta = {};
  const lines = block.split(/\r?\n/);
  let currentListKey: "tags" | null = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (currentListKey === "tags") {
      const itemMatch = line.match(/^\s+-\s+(.+)$/);
      if (itemMatch) {
        meta.tags = normalizeTags([...(meta.tags ?? []), unquote(itemMatch[1])]);
        continue;
      }
      currentListKey = null;
    }
    const kv = line.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const value = kv[2].trim();
    if (key === "stage") {
      const cleaned = unquote(value) as DraftStage;
      if (VALID_STAGES.has(cleaned)) meta.stage = cleaned;
    } else if (key === "platform") {
      const cleaned = unquote(value);
      if (cleaned) meta.platform = cleaned.slice(0, 40);
    } else if (key === "style") {
      const cleaned = unquote(value);
      if (cleaned) meta.style = cleaned.slice(0, 60);
    } else if (key === "targetWords" || key === "target_words") {
      const parsed = Number(unquote(value));
      if (Number.isFinite(parsed) && parsed > 0) meta.targetWords = Math.min(200000, Math.round(parsed));
    } else if (key === "tags") {
      if (!value) {
        currentListKey = "tags";
      } else if (value.startsWith("[") && value.endsWith("]")) {
        const inner = value.slice(1, -1).trim();
        meta.tags = inner ? normalizeTags(inner.split(",").map((part) => unquote(part))) : [];
      } else {
        meta.tags = normalizeTags(value.split(/[,，]/).map((part) => unquote(part)));
      }
    }
  }

  const rest = raw.slice(match[0].length);
  const body = rest.replace(/^\r?\n/, "");
  return { meta, rawFrontmatter: match[0], body };
}

export function stripFrontmatter(raw: string): string {
  return parseFrontmatter(raw).body;
}

export function serializeFrontmatter(meta: DocumentMeta): string {
  const lines: string[] = [];
  if (meta.stage && VALID_STAGES.has(meta.stage)) {
    lines.push(`stage: ${meta.stage}`);
  }
  const tags = normalizeTags(meta.tags);
  if (tags.length > 0) {
    lines.push(`tags: [${tags.map(formatScalar).join(", ")}]`);
  }
  if (meta.targetWords && Number.isFinite(meta.targetWords) && meta.targetWords > 0) {
    lines.push(`targetWords: ${Math.min(200000, Math.round(meta.targetWords))}`);
  }
  if (meta.platform?.trim()) {
    lines.push(`platform: ${formatScalar(meta.platform.trim().slice(0, 40))}`);
  }
  if (meta.style?.trim()) {
    lines.push(`style: ${formatScalar(meta.style.trim().slice(0, 60))}`);
  }
  if (!lines.length) return "";
  return `---\n${lines.join("\n")}\n---\n\n`;
}

export function withFrontmatter(raw: string, patch: Partial<DocumentMeta>): string {
  const parsed = parseFrontmatter(raw);
  const next: DocumentMeta = { ...parsed.meta };
  if ("stage" in patch) next.stage = patch.stage;
  if ("tags" in patch) next.tags = normalizeTags(patch.tags);
  if ("targetWords" in patch) next.targetWords = patch.targetWords && patch.targetWords > 0 ? Math.round(patch.targetWords) : undefined;
  if ("platform" in patch) next.platform = patch.platform?.trim() || undefined;
  if ("style" in patch) next.style = patch.style?.trim() || undefined;
  const header = serializeFrontmatter(next);
  const body = parsed.body;
  return header ? `${header}${body}` : body;
}

export function combineFrontmatter(rawFrontmatter: string, body: string): string {
  if (!rawFrontmatter) return body;
  const normalized = rawFrontmatter.endsWith("\n\n") || rawFrontmatter.endsWith("\r\n\r\n")
    ? rawFrontmatter
    : `${rawFrontmatter}\n`;
  return `${normalized}${body}`;
}

export function countDocumentWords(raw: string): number {
  const body = stripFrontmatter(raw).replace(/^#[ \t]*[^\n]*(?:\r?\n|$)/, "");
  const visible = body.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  const cjk = (visible.match(/\p{Script=Han}/gu) || []).length;
  const latin = (visible.match(/[\p{Script=Latin}\p{Number}]+(?:[-'’][\p{Script=Latin}\p{Number}]+)*/gu) || []).length;
  return cjk + latin;
}

export function estimateReadingMinutes(words: number): number {
  if (words <= 0) return 0;
  return Math.max(1, Math.round(words / 350));
}

export function extractOutline(raw: string): OutlineHeading[] {
  const body = stripFrontmatter(raw);
  const headings: OutlineHeading[] = [];
  let inFence = false;
  let index = 0;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^(#{1,3})[ \t]+(.+?)\s*#*$/);
    if (!match) continue;
    const level = match[1].length as 1 | 2 | 3;
    const text = match[2].replace(/[*_`~]/g, "").trim();
    if (!text) continue;
    headings.push({ level, text, index: index++ });
  }
  return headings;
}
