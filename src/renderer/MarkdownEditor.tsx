import { useEffect, useRef } from "react";
import { Editor, defaultValueCtx, editorViewCtx, rootCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
import { getMarkdown, replaceAll } from "@milkdown/kit/utils";

interface Props {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}

export function MarkdownEditor({ value, onChange, readOnly = false }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const onChangeRef = useRef(onChange);
  const readOnlyRef = useRef(readOnly);
  const externalUpdate = useRef(false);
  onChangeRef.current = onChange;
  readOnlyRef.current = readOnly;

  useEffect(() => {
    if (!root.current) return;
    let cancelled = false;
    const instance = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root.current!);
        ctx.set(defaultValueCtx, value);
        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown) => { if (!externalUpdate.current && !readOnlyRef.current) onChangeRef.current(markdown); });
      })
      .use(listener)
      .use(commonmark);
    void instance.create().then((created) => {
      editor.current = created;
      created.action((ctx) => ctx.get(editorViewCtx).setProps({ editable: () => !readOnlyRef.current }));
      if (cancelled) void instance.destroy();
    });
    return () => {
      cancelled = true;
      editor.current = null;
      void instance.destroy();
    };
  }, []);

  useEffect(() => { editor.current?.action((ctx) => ctx.get(editorViewCtx).setProps({ editable: () => !readOnly })); }, [readOnly]);

  useEffect(() => {
    const current = editor.current;
    if (!current || current.action(getMarkdown()) === value) return;
    externalUpdate.current = true;
    try { current.action(replaceAll(value)); }
    finally { externalUpdate.current = false; }
  }, [value]);

  return <div ref={root} className={`markdown-editor${readOnly ? " is-readonly" : ""}`} />;
}
