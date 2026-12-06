import { stripFrontmatter } from "../../../shared/frontmatter";
import type { ExportTheme } from "../../../shared/types";

interface ThemeSpec {
  bg: string;
  text: string;
  muted: string;
  heading: string;
  accent: string;
  quoteBg: string;
  quoteBorder: string;
  codeBg: string;
  divider: string;
}

const THEMES: Record<ExportTheme, ThemeSpec> = {
  paper: {
    bg: "#ffffff",
    text: "#1d1d1f",
    muted: "#6e6e73",
    heading: "#111113",
    accent: "#1d1d1f",
    quoteBg: "#f6f6f7",
    quoteBorder: "#c7c7cc",
    codeBg: "#f3f3f5",
    divider: "#e5e5ea",
  },
  charcoal: {
    bg: "#ffffff",
    text: "#242426",
    muted: "#707076",
    heading: "#141416",
    accent: "#141416",
    quoteBg: "#f4f4f6",
    quoteBorder: "#2c2c30",
    codeBg: "#f0f0f2",
    divider: "#dcdce0",
  },
  sage: {
    bg: "#ffffff",
    text: "#222624",
    muted: "#66706a",
    heading: "#264d3b",
    accent: "#2f5d46",
    quoteBg: "#f4f8f5",
    quoteBorder: "#7aa68d",
    codeBg: "#f1f5f2",
    divider: "#dce6df",
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(raw: string, spec: ThemeSpec): string {
  let html = escapeHtml(raw);
  const codeSpans: string[] = [];
  html = html.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSpans.push(
      `<code style="font-family:Menlo,Consolas,monospace;font-size:0.9em;padding:2px 5px;border-radius:4px;background:${spec.codeBg};color:${spec.heading};">${code}</code>`,
    ) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
    const safeHref = /^https?:\/\//i.test(href) ? href : "";
    if (!safeHref) return `<span style="color:${spec.accent};text-decoration:underline;">${label}</span>`;
    return `<a href="${safeHref}" style="color:${spec.accent};text-decoration:underline;text-underline-offset:3px;">${label}</a>`;
  });
  html = html.replace(/\*\*([^*]+)\*\*/g, `<strong style="font-weight:600;color:${spec.heading};">$1</strong>`);
  html = html.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
  html = html.replace(/\u0000CODE(\d+)\u0000/g, (_m, index: string) => codeSpans[Number(index)] || "");
  return html;
}

export function stripFrontmatterForExport(raw: string): string {
  return stripFrontmatter(raw).trimStart();
}

export function renderStyledHtml(rawMarkdown: string, theme: ExportTheme = "paper", customCss?: string): string {
  const spec = THEMES[theme] ?? THEMES.paper;
  const clean = stripFrontmatterForExport(rawMarkdown).replace(/\r\n/g, "\n");
  const lines = clean.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    if (/^```/.test(line.trim())) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        `<pre style="margin:18px 0;padding:14px 16px;border-radius:8px;background:${spec.codeBg};overflow-x:auto;font-family:Menlo,Consolas,monospace;font-size:13px;line-height:1.65;color:${spec.text};"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`,
      );
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)\s*$/.test(line.trim())) {
      blocks.push(`<hr style="border:0;border-top:1px solid ${spec.divider};margin:24px 0;" />`);
      i++;
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})[ \t]+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], spec);
      if (level === 1) {
        const accentRule = theme === "charcoal"
          ? `padding-bottom:14px;border-bottom:2px solid ${spec.accent};`
          : `padding-bottom:12px;border-bottom:1px solid ${spec.divider};`;
        blocks.push(
          `<h1 style="margin:0 0 22px;font-size:24px;font-weight:700;line-height:1.38;color:${spec.heading};letter-spacing:-0.01em;${accentRule}">${content}</h1>`,
        );
      } else if (level === 2) {
        const leftAccent = theme === "sage" ? `padding-left:10px;border-left:3px solid ${spec.accent};` : "";
        blocks.push(
          `<h2 style="margin:28px 0 12px;font-size:18px;font-weight:600;line-height:1.45;color:${spec.heading};${leftAccent}">${content}</h2>`,
        );
      } else {
        blocks.push(
          `<h3 style="margin:22px 0 10px;font-size:16px;font-weight:600;line-height:1.5;color:${spec.heading};">${content}</h3>`,
        );
      }
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        `<blockquote style="margin:18px 0;padding:12px 16px;border-left:3px solid ${spec.quoteBorder};background:${spec.quoteBg};border-radius:0 6px 6px 0;color:${spec.muted};font-size:14.5px;line-height:1.75;">${quoteLines.map((l) => renderInline(l, spec)).join("<br />")}</blockquote>`,
      );
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i++;
      }
      blocks.push(
        `<ul style="margin:14px 0;padding-left:22px;color:${spec.text};line-height:1.8;">${items.map((item) => `<li style="margin:6px 0;">${renderInline(item, spec)}</li>`).join("")}</ul>`,
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        `<ol style="margin:14px 0;padding-left:22px;color:${spec.text};line-height:1.8;">${items.map((item) => `<li style="margin:6px 0;">${renderInline(item, spec)}</li>`).join("")}</ol>`,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(?:#{1,3}[ \t]+|>\s?|```|\s*[-*+]\s+|\s*\d+\.\s+|(?:---+|\*\*\*+|___+)\s*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      `<p style="margin:0 0 16px;font-size:15.5px;line-height:1.85;color:${spec.text};letter-spacing:0.01em;">${paraLines.map((l) => renderInline(l, spec)).join("<br />")}</p>`,
    );
  }

  const safeCss = customCss?.trim().replace(/<\/style/gi, "<\\/style");
  const styleBlock = safeCss ? `<style>${safeCss}</style>` : "";
  return `${styleBlock}<section class="draft-one-export" style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI','Microsoft YaHei',sans-serif;background:${spec.bg};color:${spec.text};max-width:680px;margin:0 auto;padding:8px 4px;word-break:break-word;">${blocks.join("")}</section>`;
}

export function buildStandaloneHtml(title: string, rawMarkdown: string, theme: ExportTheme = "paper", customCss?: string): string {
  const bodyHtml = renderStyledHtml(rawMarkdown, theme);
  const safeCss = customCss?.trim().replace(/<\/style/gi, "<\\/style") ?? "";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title || "Draft One")}</title>
  <style>
    body { margin: 0; padding: 48px 24px; background: #fafafa; color: #1d1d1f; }
    main { max-width: 720px; margin: 0 auto; padding: 44px 48px; background: #ffffff; border-radius: 12px; box-shadow: 0 1px 4px rgba(0,0,0,0.05); }
    @media (max-width: 640px) { body { padding: 16px 12px; } main { padding: 24px 20px; } }${safeCss ? `\n    ${safeCss}` : ""}
  </style>
</head>
<body>
  <main>${bodyHtml}</main>
</body>
</html>`;
}
