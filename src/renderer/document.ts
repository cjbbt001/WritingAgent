export function documentBody(text: string): string {
  return text.replace(/^#[ \t]*[^\n]*(?:\n|$)/, "").replace(/^\r?\n/, "");
}

export function sameDocument(left: string, right: string): boolean {
  const normalize = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  return normalize(left) === normalize(right);
}

export function withTitle(text: string, title: string, stripHeading = true): string {
  return `# ${title}\n\n${stripHeading ? documentBody(text) : text}`;
}

export function documentTitle(text: string): string {
  return text.match(/^#[ \t]+([^\r\n]*)/)?.[1]?.trim() || "";
}

export function wordCount(text: string): number {
  const visible = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  const cjk = (visible.match(/\p{Script=Han}/gu) || []).length;
  const latin = (visible.match(/[\p{Script=Latin}\p{Number}]+(?:[-'’][\p{Script=Latin}\p{Number}]+)*/gu) || []).length;
  return cjk + latin;
}

export type SaveState = "saved" | "dirty" | "saving" | "error";
