import { stripFrontmatter } from "../../../shared/frontmatter";

export interface XiaohongshuCard {
  index: number;
  total: number;
  heading: string;
  body: string;
}

const FALLBACK_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW0cAAAAASUVORK5CYII=";

function cleanInlineSyntax(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^>\s?/gm, "")
    .trim();
}

function splitLongParagraph(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.split(/(?<=[。！？!?\.])\s*/).filter(Boolean);
  if (sentences.length <= 1) {
    const chunks: string[] = [];
    for (let cursor = 0; cursor < text.length; cursor += maxChars) {
      chunks.push(text.slice(cursor, cursor + maxChars).trim());
    }
    return chunks.filter(Boolean);
  }
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const candidate = current ? `${current} ${sentence}`.trim() : sentence.trim();
    if (candidate.length > maxChars && current) {
      chunks.push(current.trim());
      current = sentence.trim();
    } else {
      current = candidate;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

export function splitMarkdownIntoCards(rawMarkdown: string, maxCharsPerCard = 220): XiaohongshuCard[] {
  const source = stripFrontmatter(rawMarkdown).trim();
  if (!source) return [];

  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let docTitle = "";
  let startIndex = 0;
  if (/^#\s+/.test(lines[0])) {
    docTitle = cleanInlineSyntax(lines[0].replace(/^#\s+/, ""));
    startIndex = 1;
  }

  interface RawSection {
    heading: string;
    paragraphs: string[];
  }

  const sections: RawSection[] = [];
  let current: RawSection = { heading: docTitle || "要点卡片", paragraphs: [] };
  let buffer: string[] = [];

  const flushBuffer = () => {
    const joined = cleanInlineSyntax(buffer.join("\n"));
    buffer = [];
    if (joined) current.paragraphs.push(joined);
  };

  for (let i = startIndex; i < lines.length; i += 1) {
    const line = lines[i];
    const headingMatch = line.match(/^#{2,3}\s+(.+)$/);
    if (headingMatch) {
      flushBuffer();
      if (current.paragraphs.length > 0 || current.heading !== (docTitle || "要点卡片")) {
        sections.push(current);
      }
      current = { heading: cleanInlineSyntax(headingMatch[1]), paragraphs: [] };
      continue;
    }
    if (!line.trim()) {
      flushBuffer();
      continue;
    }
    if (/^(?:---+|\*\*\*+|___+)\s*$/.test(line)) continue;
    buffer.push(line.trim());
  }
  flushBuffer();
  if (current.paragraphs.length > 0 || sections.length === 0) {
    sections.push(current);
  }

  const rawCards: Array<{ heading: string; body: string }> = [];
  for (const section of sections) {
    const expanded = section.paragraphs.flatMap((para) => splitLongParagraph(para, maxCharsPerCard));
    if (expanded.length === 0) {
      if (section.heading) rawCards.push({ heading: section.heading, body: "" });
      continue;
    }
    let chunk = "";
    for (const para of expanded) {
      const next = chunk ? `${chunk}\n\n${para}` : para;
      if (next.length > maxCharsPerCard && chunk) {
        rawCards.push({ heading: section.heading, body: chunk });
        chunk = para;
      } else {
        chunk = next;
      }
    }
    if (chunk) rawCards.push({ heading: section.heading, body: chunk });
  }

  const filtered = rawCards.filter((card) => card.heading || card.body);
  return filtered.map((card, index) => ({
    index: index + 1,
    total: filtered.length,
    heading: card.heading,
    body: card.body,
  }));
}

export function formatDouyinProse(rawMarkdown: string): string {
  const source = stripFrontmatter(rawMarkdown).trim();
  if (!source) return "";

  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const beats: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^(?:---+|\*\*\*+|___+)\s*$/.test(trimmed)) continue;

    if (/^#{1,3}\s+/.test(trimmed)) {
      const headingText = cleanInlineSyntax(trimmed.replace(/^#{1,3}\s+/, ""));
      if (headingText) beats.push(headingText);
      continue;
    }

    const listStripped = trimmed.replace(/^[-*+]\s+/, "").replace(/^\d+\.\s+/, "");
    const plain = cleanInlineSyntax(listStripped);
    if (!plain) continue;

    const sentences = plain
      .split(/(?<=[。！？!?])\s*|(?<=\.)\s+(?=[A-Z0-9\u4e00-\u9fa5])/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (sentences.length <= 1) {
      beats.push(plain);
      continue;
    }

    for (let i = 0; i < sentences.length; i += 2) {
      const pair = sentences.slice(i, i + 2).join(" ");
      if (pair) beats.push(pair);
    }
  }

  return beats.join("\n\n");
}

function wrapCanvasLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const output: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!paragraph.trim()) {
      output.push("");
      continue;
    }
    let line = "";
    for (const ch of paragraph) {
      const candidate = line + ch;
      if (ctx.measureText(candidate).width > maxWidth && line) {
        output.push(line);
        line = ch;
      } else {
        line = candidate;
      }
    }
    if (line) output.push(line);
  }
  return output;
}

export function renderCardToPngDataUrl(card: XiaohongshuCard, docTitle: string): string {
  if (typeof document === "undefined" || (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent))) {
    return FALLBACK_PNG_DATA_URL;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext("2d");
  if (!ctx) return FALLBACK_PNG_DATA_URL;

  ctx.fillStyle = "#faf8f4";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "#e6dfd3";
  ctx.lineWidth = 3;
  ctx.strokeRect(44, 44, canvas.width - 88, canvas.height - 88);

  ctx.fillStyle = "#8a7f72";
  ctx.font = "500 28px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(docTitle || "Draft One", 88, 118);

  const pageBadge = `${card.index} / ${card.total}`;
  const badgeWidth = ctx.measureText(pageBadge).width;
  ctx.fillText(pageBadge, canvas.width - 88 - badgeWidth, 118);

  ctx.fillStyle = "#1d1a16";
  ctx.font = "700 50px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  const headingLines = wrapCanvasLines(ctx, card.heading, canvas.width - 176).slice(0, 3);
  let cursorY = 220;
  for (const line of headingLines) {
    ctx.fillText(line, 88, cursorY);
    cursorY += 68;
  }

  ctx.strokeStyle = "#d9d0c1";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(88, cursorY + 12);
  ctx.lineTo(208, cursorY + 12);
  ctx.stroke();

  cursorY += 76;
  ctx.fillStyle = "#2b2723";
  ctx.font = "400 36px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  const bodyLines = wrapCanvasLines(ctx, card.body, canvas.width - 176).slice(0, 17);
  for (const line of bodyLines) {
    if (line === "") {
      cursorY += 28;
    } else {
      ctx.fillText(line, 88, cursorY);
      cursorY += 56;
    }
  }

  ctx.fillStyle = "#9b9184";
  ctx.font = "500 24px 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("Draft One", 88, canvas.height - 86);

  try {
    return canvas.toDataURL("image/png");
  } catch {
    return FALLBACK_PNG_DATA_URL;
  }
}
