import { combineFrontmatter, countDocumentWords, estimateReadingMinutes, parseFrontmatter, stripFrontmatter } from "../shared/frontmatter";

export function documentBody(text: string): string {
  return stripFrontmatter(text).replace(/^#[ \t]*[^\n]*(?:\r?\n|$)/, "").replace(/^\r?\n/, "");
}

export function documentWithoutFrontmatter(text: string): string {
  return stripFrontmatter(text);
}

export function replaceBodyPreservingFrontmatter(raw: string, nextBody: string): string {
  const { rawFrontmatter } = parseFrontmatter(raw);
  return combineFrontmatter(rawFrontmatter, nextBody);
}

export function sameDocument(left: string, right: string): boolean {
  const normalize = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  return normalize(left) === normalize(right);
}

export function withTitle(text: string, title: string, stripHeading = true): string {
  const { rawFrontmatter, body } = parseFrontmatter(text);
  const content = stripHeading ? documentBody(text) : body;
  return combineFrontmatter(rawFrontmatter, `# ${title}\n\n${content}`);
}

export function documentTitle(text: string): string {
  return stripFrontmatter(text).match(/^#[ \t]+([^\r\n]*)/)?.[1]?.trim() || "";
}

export function wordCount(text: string): number {
  return countDocumentWords(text);
}

export function readingMinutes(words: number): number {
  return estimateReadingMinutes(words);
}

export function formatCompactCount(count: number): string {
  if (count >= 1000) {
    const k = count / 1000;
    return `${k >= 10 ? Math.round(k) : Number(k.toFixed(1))}k`;
  }
  return String(count);
}

export type SaveState = "saved" | "dirty" | "saving" | "error";
