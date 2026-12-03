import { describe, expect, it } from "vitest";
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
});
