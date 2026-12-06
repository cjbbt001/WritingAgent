import { describe, expect, it } from "vitest";
import {
  combineFrontmatter,
  countDocumentWords,
  estimateReadingMinutes,
  extractOutline,
  parseFrontmatter,
  serializeFrontmatter,
  stripFrontmatter,
  withFrontmatter,
} from "./frontmatter";

describe("frontmatter utilities", () => {
  it("parses and preserves YAML frontmatter fields cleanly", () => {
    const raw = `---
stage: review
tags: [观点, 长期主义]
targetWords: 2000
platform: 微信公众号
---

# AI时代个人生存路径思考

第一段正文。`;
    const parsed = parseFrontmatter(raw);
    expect(parsed.meta).toEqual({
      stage: "review",
      tags: ["观点", "长期主义"],
      targetWords: 2000,
      platform: "微信公众号",
    });
    expect(parsed.body).toBe("# AI时代个人生存路径思考\n\n第一段正文。");
    expect(combineFrontmatter(parsed.rawFrontmatter, parsed.body)).toContain("stage: review");
  });

  it("handles plain markdown files without frontmatter losslessly", () => {
    const raw = "# Plain Title\n\nJust body text.";
    expect(parseFrontmatter(raw)).toEqual({ meta: {}, rawFrontmatter: "", body: raw });
    expect(stripFrontmatter(raw)).toBe(raw);
    expect(withFrontmatter(raw, { stage: "idea", tags: ["#随笔", "随笔", "观察"] })).toBe(
      "---\nstage: idea\ntags: [随笔, 观察]\n---\n\n# Plain Title\n\nJust body text.",
    );
  });

  it("removes frontmatter block completely when all metadata is cleared", () => {
    const raw = "---\nstage: drafting\ntags: [观点]\n---\n\n# Title\n\nBody";
    const cleared = withFrontmatter(raw, { stage: undefined, tags: [] });
    expect(cleared).toBe("# Title\n\nBody");
    expect(serializeFrontmatter({})).toBe("");
  });

  it("extracts H1-H3 outline headings while ignoring fenced code blocks", () => {
    const raw = `---
stage: review
---

# 主标题

## 第一节

\`\`\`md
## 代码块中的伪标题
\`\`\`

### 小节 *斜体*
`;
    expect(extractOutline(raw)).toEqual([
      { level: 1, text: "主标题", index: 0 },
      { level: 2, text: "第一节", index: 1 },
      { level: 3, text: "小节 斜体", index: 2 },
    ]);
  });

  it("counts CJK + Latin words excluding frontmatter and title, and estimates reading time", () => {
    const raw = "---\ntags: [测试]\n---\n\n# 标题不算字数\n\n内容创作 workbench 2026。";
    expect(countDocumentWords(raw)).toBe(6);
    expect(estimateReadingMinutes(6)).toBe(1);
    expect(estimateReadingMinutes(1400)).toBe(4);
    expect(estimateReadingMinutes(0)).toBe(0);
  });

  it("parses, serializes, and clears document-level style bindings", () => {
    const raw = "# Draft\n\nBody.";
    const bound = withFrontmatter(raw, { style: "short-note" });
    expect(bound).toBe("---\nstyle: short-note\n---\n\n# Draft\n\nBody.");
    expect(parseFrontmatter(bound).meta.style).toBe("short-note");
    expect(withFrontmatter(bound, { style: undefined })).toBe(raw);
  });
});
