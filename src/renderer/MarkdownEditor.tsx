import { useEffect, useRef } from "react";
import { Editor, defaultValueCtx, editorViewCtx, parserCtx, rootCtx, serializerCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { Plugin } from "@milkdown/kit/prose/state";
import { $prose, getMarkdown, replaceAll } from "@milkdown/kit/utils";
import type { Node } from "@milkdown/kit/prose/model";
import { DecorationSet } from "@milkdown/kit/prose/view";
import { forbiddenWordDecorations, reviewDecorations, type InlineReview } from "./draft-review";

interface Props {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  review?: InlineReview;
  forbiddenWords?: string[];
  onCompositionChange?: (composing: boolean) => void;
  onSelectionChange?: (selection: { text: string; before: string; after: string } | null) => void;
  documentPath?: string;
  onImageError?: (message: string) => void;
  onImagePaste?: (file: File) => Promise<string>;
}

export function MarkdownEditor({
  value,
  onChange,
  readOnly = false,
  review,
  forbiddenWords,
  onCompositionChange,
  onSelectionChange,
  onImagePaste,
  documentPath,
  onImageError,
}: Props) {
  const pathRef = useRef(documentPath);
  pathRef.current = documentPath;
  const root = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const onChangeRef = useRef(onChange);
  const readOnlyRef = useRef(readOnly);
  const externalUpdate = useRef(false);
  const lastEmitted = useRef(value);
  const composing = useRef(false);
  const reviewClose = useRef<number | undefined>(undefined);
  const reviewRef = useRef<InlineReview | undefined>(review);
  const forbiddenRef = useRef<string[] | undefined>(forbiddenWords);
  const valueRef = useRef(value);
  reviewRef.current = review;
  forbiddenRef.current = forbiddenWords;
  valueRef.current = value;
  onChangeRef.current = onChange;
  readOnlyRef.current = readOnly;

  useEffect(() => {
    if (!root.current) return;
    let cancelled = false;
    let decorationCache:
      | { doc: Node; review: InlineReview | undefined; value: string; forbiddenKey: string; decorations: DecorationSet | null }
      | undefined;
    const instance = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root.current!);
        ctx.set(defaultValueCtx, value);
      })
      // Publish edits synchronously so an immediate Ctrl+S includes the last key.
      .use(
        $prose(
          (ctx) =>
            new Plugin({
              view: () => ({
                update(view, previous) {
                  if (cancelled || externalUpdate.current || readOnlyRef.current || view.state.doc.eq(previous.doc))
                    return;
                  const markdown = ctx.get(serializerCtx)(view.state.doc);
                  if (markdown === lastEmitted.current) return;
                  lastEmitted.current = markdown;
                  onChangeRef.current(markdown);
                },
              }),
            }),
        ),
      )
      .use(commonmark)
      .use(gfm);
    void instance.create().then((created) => {
      if (cancelled) {
        void instance.destroy();
        return;
      }
      editor.current = created;
      created.action((ctx) =>
        ctx.get(editorViewCtx).setProps({
          editable: () => !readOnlyRef.current,
          decorations: ({ doc }) => {
            const active = reviewRef.current;
            const words = forbiddenRef.current ?? [];
            const forbiddenKey = words.join("|");
            if (!active && !words.length) return null;
            if (
              decorationCache?.doc !== doc ||
              decorationCache.review !== active ||
              decorationCache.value !== valueRef.current ||
              decorationCache.forbiddenKey !== forbiddenKey
            ) {
              const reviewSet = active ? reviewDecorations(doc, active, ctx.get(parserCtx), valueRef.current) : null;
              const forbidden = forbiddenWordDecorations(doc, words);
              const combined =
                reviewSet && forbidden.length
                  ? reviewSet.add(doc, forbidden)
                  : reviewSet ?? (forbidden.length ? DecorationSet.create(doc, forbidden) : null);
              decorationCache = {
                doc,
                review: active,
                value: valueRef.current,
                forbiddenKey,
                decorations: combined,
              };
            }
            return decorationCache.decorations;
          },
          nodeViews: {
            image: (node) => {
              const dom = document.createElement("img");
              dom.alt = node.attrs.alt || "";
              dom.title = node.attrs.title || "";
              const src = String(node.attrs.src || "");
              const localPath = pathRef.current;
              if (localPath && /(?:^|\/)assets\//.test(src) && !/^(?:[a-z]+:|\/)/i.test(src)) {
                void window.draftOne
                  .readImage(localPath, src)
                  .then((url) => {
                    dom.src = url;
                  })
                  .catch(() => {});
              } else if (/^https?:\/\//i.test(src)) dom.src = src;
              return { dom };
            },
          },
        }),
      );
    });
    return () => {
      cancelled = true;
      window.clearTimeout(reviewClose.current);
      editor.current = null;
      void instance.destroy();
    };
  }, []);

  useEffect(() => {
    editor.current?.action((ctx) => ctx.get(editorViewCtx).setProps({ editable: () => !readOnly }));
  }, [readOnly, review, forbiddenWords]);

  useEffect(() => {
    const current = editor.current;
    // React echoes local edits back as props. Replacing that document resets the
    // selection and interrupts IME composition, even if only formatting differs.
    if (!current || composing.current || value === lastEmitted.current || current.action(getMarkdown()) === value)
      return;
    lastEmitted.current = value;
    externalUpdate.current = true;
    try {
      current.action(replaceAll(value));
    } finally {
      externalUpdate.current = false;
    }
  }, [value]);

  const updateSelection = () => {
    editor.current?.action((ctx) => {
      const { doc, selection } = ctx.get(editorViewCtx).state;
      if (selection.empty) {
        onSelectionChange?.(null);
        return;
      }
      const { from, to } = selection;
      const visibleText = (start: number, end: number) =>
        doc.textBetween(start, end, "\n", (node) => node.type.name === "hardbreak" ? "\n" : "");
      const text = visibleText(from, to).trim();
      onSelectionChange?.(
        text
          ? {
              text,
              before: visibleText(Math.max(0, from - 140), from),
              after: visibleText(to, Math.min(doc.content.size, to + 140)),
            }
          : null,
      );
    });
  };

  const showReview = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return;
    const group = target.closest<HTMLElement>("[data-review-group]")?.dataset.reviewGroup;
    if (group === undefined) return;
    window.clearTimeout(reviewClose.current);
    for (const panel of root.current?.querySelectorAll<HTMLElement>(".paragraph-review") ?? []) {
      panel.toggleAttribute("data-open", panel.dataset.reviewGroup === group);
    }
  };
  const hideReview = (target: EventTarget | null, next: EventTarget | null) => {
    if (!(target instanceof Element)) return;
    const group = target.closest<HTMLElement>("[data-review-group]")?.dataset.reviewGroup;
    if (group === undefined || (next instanceof Element && next.closest<HTMLElement>("[data-review-group]")?.dataset.reviewGroup === group)) return;
    window.clearTimeout(reviewClose.current);
    reviewClose.current = window.setTimeout(() => {
      const panel = root.current?.querySelector<HTMLElement>(".paragraph-review[data-open]");
      if (panel?.dataset.reviewGroup === group) panel.removeAttribute("data-open");
    }, 220);
  };

  return (
    <div
      ref={root}
      className={`markdown-editor${readOnly ? " is-readonly" : ""}`}
      onMouseUp={updateSelection}
      onKeyUp={updateSelection}
      onMouseOver={(event) => showReview(event.target)}
      onMouseOut={(event) => hideReview(event.target, event.relatedTarget)}
      onFocus={(event) => showReview(event.target)}
      onBlur={(event) => hideReview(event.target, event.relatedTarget)}
      onPasteCapture={async (event) => {
        if (readOnly || !onImagePaste || !editor.current) return;
        const file =
          Array.from(event.clipboardData?.files || []).find((item) => item.type.startsWith("image/")) ||
          Array.from(event.clipboardData?.items || [])
            .find((item) => item.type.startsWith("image/"))
            ?.getAsFile();
        if (!file) return;
        event.preventDefault();
        event.stopPropagation();
        const current = editor.current;
        const view = current.action((ctx) => ctx.get(editorViewCtx));
        const original = view.state.doc;
        const selection = view.state.selection;
        try {
          const url = await onImagePaste(file);
          if (editor.current !== current || readOnlyRef.current) return;
          const tr = view.state.tr;
          if (view.state.doc.eq(original)) tr.setSelection(selection);
          view.dispatch(tr.replaceSelectionWith(view.state.schema.nodes.image.create({ src: url, alt: file.name })));
        } catch (error) {
          onImageError?.(error instanceof Error ? error.message : String(error));
        }
      }}
      onCompositionStart={() => {
        composing.current = true;
        onCompositionChange?.(true);
      }}
      onCompositionEnd={() => {
        composing.current = false;
        onCompositionChange?.(false);
      }}
    />
  );
}
