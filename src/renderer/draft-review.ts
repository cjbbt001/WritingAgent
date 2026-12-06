import { diffChars } from "diff";
import { DOMSerializer, type Node } from "@milkdown/kit/prose/model";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { relocateDraftChanges } from "../shared/draft-changes";
import { combineFrontmatter, parseFrontmatter } from "../shared/frontmatter";
import type { PendingDraftEdit } from "../shared/types";

export interface InlineReview {
  edit: PendingDraftEdit;
  currentContent?: string;
  disabled: boolean;
  acceptLabel: string;
  rejectLabel: string;
  removalLabel: string;
  insertionLabel: string;
  onResolve: (index: number, accept: boolean) => void;
}

export function reviewDecorations(
  doc: Node,
  review: InlineReview,
  parse: (markdown: string) => Node | null,
  editorMarkdown?: string,
): DecorationSet {
  const parsedOriginal = parseFrontmatter(review.edit.originalContent);
  const fullCurrent =
    review.currentContent ??
    (editorMarkdown !== undefined
      ? combineFrontmatter(parsedOriginal.rawFrontmatter, editorMarkdown)
      : review.edit.originalContent);
  const relocated = relocateDraftChanges(review.edit, fullCurrent).filter((item) => !item.stale);
  const parsedCurrent = parseFrontmatter(fullCurrent);
  const fmOffset = parsedCurrent.rawFrontmatter
    ? fullCurrent.length - parsedCurrent.body.length
    : 0;
  const source = parsedCurrent.body;
  const blocks: { from: number; to: number; start: number; end: number }[] = [];
  let visible = "";
  doc.forEach((block, offset) => {
    const text = block.textBetween(0, block.content.size, "\n", (node) => node.isInline ? String(node.attrs.alt ?? "") : "");
    if (visible) visible += "\n";
    const start = visible.length;
    visible += text;
    blocks.push({ from: offset, to: offset + block.nodeSize, start, end: visible.length });
  });

  const alignment = diffChars(source, visible, { maxEditLength: 2600, timeout: 80 });
  const ranges: { from: number; to: number; start: number }[] = [];
  let raw = 0;
  let rendered = 0;
  for (const part of alignment ?? []) {
    if (!part.added && !part.removed) ranges.push({ from: raw, to: raw + part.value.length, start: rendered });
    if (!part.added) raw += part.value.length;
    if (!part.removed) rendered += part.value.length;
  }

  const serializer = DOMSerializer.fromSchema(doc.type.schema);
  const decorations: Decoration[] = [];
  for (const item of relocated) {
    const change = {
      from: Math.max(0, item.currentFrom - fmOffset),
      to: Math.max(0, item.currentTo - fmOffset),
      text: item.text,
    };
    const index = item.index;
    const group = String(index);
    const whole = change.from === 0 && change.to === source.length;
    const intersecting = ranges.filter(({ from, to }) => from < change.to && to > change.from);
    const first = intersecting[0];
    const last = intersecting.at(-1);
    const start = first && first.start + Math.max(0, change.from - first.from);
    const end = last && last.start + Math.min(last.to, change.to) - last.from;
    let originals = whole ? blocks : blocks.filter((block) => start !== undefined && end !== undefined && block.start < end && block.end > start);

    const nextRange = ranges.find(({ to }) => to > change.from);
    const nextPosition = nextRange && nextRange.start + Math.max(0, change.from - nextRange.from);
    const nextBlock = blocks.find((block) => nextPosition !== undefined && block.end > nextPosition);
    if (change.from < change.to && !originals.length && blocks.length) {
      const nearest = nextBlock ?? blocks.at(-1)!;
      originals = [nearest];
    }
    const anchor = originals.at(-1)?.to ?? nextBlock?.from ?? doc.content.size;
    for (const block of originals) {
      decorations.push(Decoration.node(block.from, block.to, {
        class: "review-original",
        "data-review-group": group,
        tabindex: "0",
      }));
    }

    decorations.push(Decoration.widget(anchor, () => {
      const widget = document.createElement("div");
      widget.className = "paragraph-review";
      widget.dataset.reviewGroup = group;
      widget.contentEditable = "false";
      if (!originals.length) {
        const insertion = document.createElement("button");
        insertion.type = "button";
        insertion.className = "review-insertion";
        insertion.textContent = review.insertionLabel;
        widget.append(insertion);
      }

      const panel = document.createElement("div");
      panel.className = "review-panel";
      const preview = document.createElement("div");
      preview.className = "review-preview";
      const replacement = change.text.trim();
      let parsed: Node | null = null;
      if (replacement) {
        try { parsed = parse(replacement); } catch { /* Fall back to the supplied Markdown. */ }
      }
      if (parsed) {
        preview.append(serializer.serializeFragment(parsed.content));
        for (const image of preview.querySelectorAll("img")) image.replaceWith(image.alt);
        for (const link of preview.querySelectorAll("a")) link.removeAttribute("href");
      } else {
        preview.textContent = replacement || review.removalLabel;
      }
      panel.append(preview);
      const actions = document.createElement("div");
      actions.className = "review-actions";
      for (const [label, accept] of [[review.acceptLabel, true], [review.rejectLabel, false]] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = accept ? "primary-button" : "subtle-button";
        button.disabled = review.disabled;
        button.textContent = label;
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", () => review.onResolve(index, accept));
        actions.append(button);
      }
      panel.append(actions);
      widget.append(panel);
      return widget;
    }, { stopEvent: () => true, ignoreSelection: true, side: -1 }));
  }
  return DecorationSet.create(doc, decorations);
}

export function forbiddenWordDecorations(doc: Node, words: string[], labelPrefix = "Avoid"): Decoration[] {
  const cleanWords = [...new Set(words.map((w) => w.trim()).filter((w) => w.length >= 2))];
  if (!cleanWords.length) return [];
  const escaped = cleanWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(node.text)) !== null) {
      const matched = match[0];
      decorations.push(
        Decoration.inline(pos + match.index, pos + match.index + matched.length, {
          class: "forbidden-word-hint",
          "data-forbidden-word": matched,
          title: `${labelPrefix}: ${matched}`,
        }),
      );
    }
  });
  return decorations;
}
