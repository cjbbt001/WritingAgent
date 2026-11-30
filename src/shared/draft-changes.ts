import { diffArrays } from "diff";
import type { DraftChange, PendingDraftEdit } from "./types";

function paragraphs(text: string): string[] {
  const parts = text.split(/(\r?\n(?:[^\S\r\n]*\r?\n)+)/);
  const blocks: string[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const block = parts[index] + (parts[index + 1] ?? "");
    if (block) blocks.push(block);
  }
  return blocks;
}

export function draftChanges(edit: PendingDraftEdit): DraftChange[] {
  if (edit.changes) return edit.changes;
  const { originalContent, proposedContent } = edit;
  if (originalContent === proposedContent) return [];
  const whole = { from: 0, to: originalContent.length, text: proposedContent };
  if (edit.fullRewrite) return [whole];
  const parts = diffArrays(paragraphs(originalContent), paragraphs(proposedContent), { maxEditLength: 600 });
  if (!parts) return [whole];

  const changes: DraftChange[] = [];
  let position = 0;
  let change: DraftChange | undefined;
  for (const part of parts) {
    const text = part.value.join("");
    if (part.added || part.removed) {
      change ??= { from: position, to: position, text: "" };
      if (part.added) change.text += text;
      else change.to = position += text.length;
    } else {
      if (change) changes.push(change);
      change = undefined;
      position += text.length;
    }
  }
  if (change) changes.push(change);
  return changes;
}

export function applyDraftChanges(original: string, changes: DraftChange[]): string {
  let cursor = 0;
  const parts = changes.map(({ from, to, text }) => {
    const part = original.slice(cursor, from) + text;
    cursor = to;
    return part;
  });
  return parts.join("") + original.slice(cursor);
}
