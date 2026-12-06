import { diffArrays, diffLines } from "diff";
import type { DraftChange, PendingDraftEdit } from "./types";

export interface RelocatedDraftChange extends DraftChange {
  index: number;
  currentFrom: number;
  currentTo: number;
  stale: boolean;
}

function paragraphs(text: string): string[] {
  const parts = text.split(/(\r?\n(?:[^\S\r\n]*\r?\n)+)/);
  const blocks: string[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const block = parts[index] + (parts[index + 1] ?? "");
    if (block) blocks.push(block);
  }
  return blocks;
}

function withAnchors(originalContent: string, from: number, to: number, text: string): DraftChange {
  return {
    from,
    to,
    text,
    originalText: originalContent.slice(from, to),
    beforeContext: originalContent.slice(Math.max(0, from - 120), from),
    afterContext: originalContent.slice(to, Math.min(originalContent.length, to + 120)),
  };
}

export function draftChanges(edit: PendingDraftEdit): DraftChange[] {
  if (edit.changes) return edit.changes;
  const { originalContent, proposedContent } = edit;
  if (originalContent === proposedContent) return [];
  const whole = withAnchors(originalContent, 0, originalContent.length, proposedContent);
  const parts = diffArrays(paragraphs(originalContent), paragraphs(proposedContent), { maxEditLength: 1200 });
  if (!parts) return [whole];

  const changes: DraftChange[] = [];
  let position = 0;
  let hunkStart = 0;
  let removedBlocks: string[] = [];
  let addedBlocks: string[] = [];

  const flushHunk = () => {
    if (!removedBlocks.length && !addedBlocks.length) return;
    if (edit.fullRewrite && removedBlocks.length > 1 && removedBlocks.length === addedBlocks.length) {
      let cursor = hunkStart;
      for (let i = 0; i < removedBlocks.length; i++) {
        const from = cursor;
        const to = cursor + removedBlocks[i].length;
        changes.push(withAnchors(originalContent, from, to, addedBlocks[i]));
        cursor = to;
      }
    } else {
      changes.push(withAnchors(originalContent, hunkStart, position, addedBlocks.join("")));
    }
    removedBlocks = [];
    addedBlocks = [];
  };

  for (const part of parts) {
    if (part.added || part.removed) {
      if (!removedBlocks.length && !addedBlocks.length) hunkStart = position;
      if (part.added) {
        addedBlocks.push(...part.value);
      } else {
        removedBlocks.push(...part.value);
        position += part.value.join("").length;
      }
    } else {
      flushHunk();
      position += part.value.join("").length;
    }
  }
  flushHunk();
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

interface OffsetMaps {
  norm: string;
  rawToNorm: number[];
  normToRaw: number[];
}

function buildOffsetMaps(raw: string): OffsetMaps {
  const rawToNorm = new Array<number>(raw.length + 1);
  const normToRaw: number[] = [];
  let normIndex = 0;
  for (let i = 0; i < raw.length; i++) {
    rawToNorm[i] = normIndex;
    if (raw[i] === "\r" && raw[i + 1] === "\n") {
      continue;
    }
    normToRaw.push(i);
    normIndex++;
  }
  rawToNorm[raw.length] = normIndex;
  normToRaw.push(raw.length);
  return { norm: raw.replace(/\r\n/g, "\n"), rawToNorm, normToRaw };
}

interface UnchangedSpan {
  origStart: number;
  origEnd: number;
  currStart: number;
  currEnd: number;
}

function unchangedLineSpans(origNorm: string, currNorm: string): UnchangedSpan[] {
  const parts = diffLines(origNorm, currNorm);
  const spans: UnchangedSpan[] = [];
  let origPos = 0;
  let currPos = 0;
  for (const part of parts) {
    const len = part.value.length;
    if (!part.added && !part.removed) {
      spans.push({ origStart: origPos, origEnd: origPos + len, currStart: currPos, currEnd: currPos + len });
      origPos += len;
      currPos += len;
    } else if (part.removed) {
      origPos += len;
    } else {
      currPos += len;
    }
  }
  return spans;
}

function mapApproxNorm(origPos: number, spans: UnchangedSpan[], origLen: number, currLen: number): number {
  for (const span of spans) {
    if (origPos >= span.origStart && origPos <= span.origEnd) {
      return span.currStart + (origPos - span.origStart);
    }
    if (origPos < span.origStart) {
      return Math.min(currLen, span.currStart);
    }
  }
  if (origPos >= origLen) return currLen;
  const last = spans.at(-1);
  return last ? last.currEnd : 0;
}

function adaptLineEndings(text: string, useCrlf: boolean): string {
  const lf = text.replace(/\r\n/g, "\n");
  return useCrlf ? lf.replace(/\n/g, "\r\n") : lf;
}

function findContextMatch(
  currNorm: string,
  origNorm: string,
  core: string,
  beforeContext?: string,
  afterContext?: string,
): number {
  const positions: number[] = [];
  let cursor = 0;
  while (cursor <= currNorm.length - core.length) {
    const found = currNorm.indexOf(core, cursor);
    if (found === -1) break;
    positions.push(found);
    cursor = found + 1;
  }
  if (!positions.length) return -1;

  const beforeNorm = (beforeContext ?? "").replace(/\r\n/g, "\n").trimEnd().slice(-40);
  const afterNorm = (afterContext ?? "").replace(/\r\n/g, "\n").trimStart().slice(0, 40);

  if (beforeNorm || afterNorm) {
    const ctxMatches = positions.filter((pos) => {
      const currBefore = currNorm.slice(0, pos).trimEnd();
      const currAfter = currNorm.slice(pos + core.length).trimStart();
      const beforeOk = !beforeNorm || currBefore.endsWith(beforeNorm);
      const afterOk = !afterNorm || currAfter.startsWith(afterNorm);
      return beforeOk && afterOk;
    });
    if (ctxMatches.length === 1) return ctxMatches[0];

    const partialMatches = positions.filter((pos) => {
      const currBefore = currNorm.slice(0, pos).trimEnd();
      const currAfter = currNorm.slice(pos + core.length).trimStart();
      return (beforeNorm && currBefore.endsWith(beforeNorm)) || (afterNorm && currAfter.startsWith(afterNorm));
    });
    if (partialMatches.length === 1) return partialMatches[0];
  }

  if (positions.length === 1) {
    const origFirst = origNorm.indexOf(core);
    if (origFirst >= 0 && origNorm.indexOf(core, origFirst + 1) === -1) {
      return positions[0];
    }
  }
  return -1;
}

export function relocateDraftChanges(edit: PendingDraftEdit, currentContent: string): RelocatedDraftChange[] {
  const changes = draftChanges(edit);
  if (!changes.length) return [];
  if (currentContent === edit.originalContent) {
    return changes.map((change, index) => ({
      ...change,
      index,
      currentFrom: change.from,
      currentTo: change.to,
      stale: Boolean(change.stale),
    }));
  }

  const origMap = buildOffsetMaps(edit.originalContent);
  const currMap = buildOffsetMaps(currentContent);
  const spans = unchangedLineSpans(origMap.norm, currMap.norm);
  const useCrlf = currentContent.includes("\r\n");

  return changes.map((change, index) => {
    const clampedFrom = Math.max(0, Math.min(change.from, edit.originalContent.length));
    const clampedTo = Math.max(clampedFrom, Math.min(change.to, edit.originalContent.length));
    const oFrom = origMap.rawToNorm[clampedFrom];
    const oTo = origMap.rawToNorm[clampedTo];

    const fallbackNorm = mapApproxNorm(oFrom, spans, origMap.norm.length, currMap.norm.length);
    const fallbackRaw = currMap.normToRaw[fallbackNorm];

    if (change.stale) {
      return { ...change, index, currentFrom: fallbackRaw, currentTo: fallbackRaw, stale: true };
    }

    const origSlice = (change.originalText ?? edit.originalContent.slice(clampedFrom, clampedTo)).replace(/\r\n/g, "\n");
    const adaptedText = adaptLineEndings(change.text, useCrlf);

    if (origSlice.length === 0) {
      const span = spans.find((item) => item.origStart <= oFrom && oFrom <= item.origEnd);
      if (span) {
        const currPosNorm = span.currStart + (oFrom - span.origStart);
        const currPosRaw = currMap.normToRaw[currPosNorm];
        return { ...change, text: adaptedText, index, currentFrom: currPosRaw, currentTo: currPosRaw, stale: false };
      }
      const beforeNorm = (change.beforeContext ?? "").replace(/\r\n/g, "\n").trimEnd().slice(-40);
      const afterNorm = (change.afterContext ?? "").replace(/\r\n/g, "\n").trimStart().slice(0, 40);
      if (beforeNorm && afterNorm) {
        let matchPos = -1;
        let matches = 0;
        let searchAt = 0;
        while (searchAt <= currMap.norm.length) {
          const hit = currMap.norm.indexOf(beforeNorm, searchAt);
          if (hit === -1) break;
          const boundary = hit + beforeNorm.length;
          let afterStart = boundary;
          while (currMap.norm[afterStart] === "\n") afterStart++;
          if (currMap.norm.startsWith(afterNorm, afterStart)) {
            matchPos = afterStart;
            matches++;
          }
          searchAt = hit + 1;
        }
        if (matches === 1) {
          const currPosRaw = currMap.normToRaw[matchPos];
          return { ...change, text: adaptedText, index, currentFrom: currPosRaw, currentTo: currPosRaw, stale: false };
        }
      }
      return { ...change, text: adaptedText, index, currentFrom: fallbackRaw, currentTo: fallbackRaw, stale: true };
    }

    const core = origSlice.replace(/\n+$/, "");
    const trailingNl = origSlice.length - core.length;

    if (core.length === 0) {
      const span = spans.find((item) => item.origStart <= oFrom && oTo <= item.origEnd);
      if (!span) {
        return { ...change, text: adaptedText, index, currentFrom: fallbackRaw, currentTo: fallbackRaw, stale: true };
      }
      const currStartNorm = span.currStart + (oFrom - span.origStart);
      const currEndNorm = currStartNorm + (oTo - oFrom);
      return {
        ...change,
        text: adaptedText,
        index,
        currentFrom: currMap.normToRaw[currStartNorm],
        currentTo: currMap.normToRaw[currEndNorm],
        stale: false,
      };
    }

    let currCoreStart = -1;
    const span = spans.find((item) => item.origStart <= oFrom && oFrom + core.length <= item.origEnd);
    if (span) {
      const candidate = span.currStart + (oFrom - span.origStart);
      if (currMap.norm.slice(candidate, candidate + core.length) === core) {
        currCoreStart = candidate;
      }
    }
    if (currCoreStart === -1) {
      currCoreStart = findContextMatch(currMap.norm, origMap.norm, core, change.beforeContext, change.afterContext);
    }
    if (currCoreStart === -1) {
      return { ...change, text: adaptedText, index, currentFrom: fallbackRaw, currentTo: fallbackRaw, stale: true };
    }

    let currEndNorm = currCoreStart + core.length;
    let consumedNl = 0;
    while (consumedNl < trailingNl && currMap.norm[currEndNorm] === "\n") {
      currEndNorm++;
      consumedNl++;
    }

    let finalText = adaptedText;
    if (consumedNl === 0 && trailingNl > 0 && currEndNorm === currMap.norm.length && finalText.trimEnd()) {
      finalText = finalText.replace(/(?:\r?\n)+$/, "");
    }

    return {
      ...change,
      text: finalText,
      index,
      currentFrom: currMap.normToRaw[currCoreStart],
      currentTo: currMap.normToRaw[currEndNorm],
      stale: false,
    };
  });
}
