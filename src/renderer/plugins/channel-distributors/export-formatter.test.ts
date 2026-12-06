import { describe, expect, it } from "vitest";
import { formatDouyinProse, splitMarkdownIntoCards } from "./channel-derivatives";
import { buildStandaloneHtml, renderStyledHtml, stripFrontmatterForExport } from "./export-formatter";

describe("export formatter", () => {
  it("strips YAML frontmatter and renders inline-styled HTML with themes", () => {
    const md = `---
stage: ready
tags: [观点]
---

# 测试标题

这是一段包含**加粗**和\`代码\`的正文。

## 第二节

> 一句克制的引用。

- 要点一
- 要点二`;

    expect(stripFrontmatterForExport(md).startsWith("# 测试标题")).toBe(true);
    const paperHtml = renderStyledHtml(md, "paper");
    expect(paperHtml).toContain("<h1");
    expect(paperHtml).toContain("<strong");
    expect(paperHtml).toContain("<blockquote");
    expect(paperHtml).toContain("<ul");
    expect(paperHtml).not.toContain("stage: ready");

    const sageHtml = renderStyledHtml(md, "sage");
    expect(sageHtml).toContain("#264d3b");
    expect(sageHtml).toContain("border-left:3px solid #2f5d46");
  });

  it("escapes raw HTML tags and unsafe links safely", () => {
    const md = `# <script>alert(1)</script>\n\n[Click](javascript:alert(1)) and [Safe](https://example.com)`;
    const html = renderStyledHtml(md, "paper");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://example.com"');
  });

  it("wraps standalone HTML document with escaped title", () => {
    const html = buildStandaloneHtml('A & "B"', "# Hello\n\nWorld", "charcoal");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<title>A &amp; &quot;B&quot;</title>");
    expect(html).toContain("World");
  });

  it("injects custom CSS safely without allowing </style> breakout", () => {
    const css = ".draft-one-export p { letter-spacing: 0.04em; }</style><script>alert(1)</script>";
    const snippet = renderStyledHtml("# Heading\n\nBody text", "paper", css);
    expect(snippet).toContain(".draft-one-export p { letter-spacing: 0.04em; }");
    expect(snippet).toContain("<\\/style>");

    const standalone = buildStandaloneHtml("Custom", "# Heading\n\nBody text", "paper", ".draft-one-export h1 { color: #222; }");
    expect(standalone).toContain(".draft-one-export h1 { color: #222; }");
  });

  it("splits markdown into paginated Xiaohongshu cards and paces Douyin prose cleanly", () => {
    const md = `---
stage: ready
---

# 为什么好工具让人安静

## 少即是多

真正的工具不会抢占注意力，而是把选择权还给人。每一段都保持清晰、克制的节奏。

## 可插拔能力

当核心足够干净时，工作流和分发通道都能按需替换。这样才不会越用越重！现在就试试看。`;

    const cards = splitMarkdownIntoCards(md, 100);
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(cards[0].index).toBe(1);
    expect(cards[0].total).toBe(cards.length);
    expect(cards[0].heading).toBe("少即是多");

    const douyin = formatDouyinProse(md);
    expect(douyin).not.toContain("stage: ready");
    expect(douyin).not.toContain("## ");
    expect(douyin.split("\n\n").length).toBeGreaterThanOrEqual(4);
  });
});
