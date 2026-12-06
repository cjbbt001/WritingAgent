import { describe, expect, it } from "vitest";
import { applyDraftChanges, draftChanges, relocateDraftChanges } from "./draft-changes";
import type { PendingDraftEdit } from "./types";

function makeEdit(originalContent: string, proposedContent: string, fullRewrite = false): PendingDraftEdit {
  return {
    id: "edit-1",
    path: "drafts/Test.md",
    title: "Test",
    workspacePath: "E:/writing",
    sessionId: "session-1",
    originalContent,
    proposedContent,
    ...(fullRewrite ? { fullRewrite: true } : {}),
  };
}

describe("draftChanges and relocateDraftChanges", () => {
  it("marks only the manually edited paragraph stale and relocates unaffected hunks", () => {
    const original = "# Title\n\nFirst paragraph.\n\nMiddle untouched.\n\nSecond paragraph.\n\nAnother untouched.\n\nThird paragraph.\n";
    const proposed = "# Title\n\nFirst improved.\n\nMiddle untouched.\n\nSecond improved.\n\nAnother untouched.\n\nThird improved.\n";
    const edit = makeEdit(original, proposed);

    const changes = draftChanges(edit);
    expect(changes).toHaveLength(3);

    const manuallyEdited = "# Title\n\nFirst rewritten by hand with extra words.\n\nMiddle untouched.\n\nSecond paragraph.\n\nAnother untouched.\n\nThird paragraph.\n";
    const relocated = relocateDraftChanges(edit, manuallyEdited);
    expect(relocated).toHaveLength(3);
    expect(relocated[0].stale).toBe(true);
    expect(relocated[1].stale).toBe(false);
    expect(relocated[2].stale).toBe(false);

    const appliedSecondOnly = applyDraftChanges(manuallyEdited, [
      { from: relocated[1].currentFrom, to: relocated[1].currentTo, text: relocated[1].text },
    ]);
    expect(appliedSecondOnly).toBe(
      "# Title\n\nFirst rewritten by hand with extra words.\n\nMiddle untouched.\n\nSecond improved.\n\nAnother untouched.\n\nThird paragraph.\n",
    );
  });

  it("shifts subsequent hunks accurately when an untouched middle paragraph is edited", () => {
    const original = "# Title\n\nPara A.\n\nMiddle.\n\nPara B.\n";
    const proposed = "# Title\n\nPara A!\n\nMiddle.\n\nPara B!\n";
    const edit = makeEdit(original, proposed);

    const editedMiddle = "# Title\n\nPara A.\n\nMiddle expanded with a lot more context.\n\nPara B.\n";
    const relocated = relocateDraftChanges(edit, editedMiddle);
    expect(relocated.every((item) => !item.stale)).toBe(true);

    const result = applyDraftChanges(
      editedMiddle,
      relocated.map((item) => ({ from: item.currentFrom, to: item.currentTo, text: item.text })),
    );
    expect(result).toBe("# Title\n\nPara A!\n\nMiddle expanded with a lot more context.\n\nPara B!\n");
  });

  it("splits fullRewrite proposals into paragraph-level hunks instead of a single whole-doc hunk", () => {
    const original = "# Title\n\nOpening one.\n\nShared middle.\n\nClosing one.\n";
    const proposed = "# Title\n\nOpening two.\n\nShared middle.\n\nClosing two.\n";
    const edit = makeEdit(original, proposed, true);

    const changes = draftChanges(edit);
    expect(changes).toHaveLength(2);
    expect(changes[0].originalText).toBe("Opening one.\n\n");
    expect(changes[0].text).toBe("Opening two.\n\n");
    expect(changes[1].originalText).toBe("Closing one.\n");
    expect(changes[1].text).toBe("Closing two.\n");
  });

  it("splits contiguous 1-to-1 rewritten paragraphs in fullRewrite mode for per-paragraph review", () => {
    const original = "# Title\n\nPara one.\n\nPara two.\n\nPara three.\n";
    const proposed = "# Title\n\nPara one v2.\n\nPara two v2.\n\nPara three v2.\n";
    const edit = makeEdit(original, proposed, true);

    const changes = draftChanges(edit);
    expect(changes).toHaveLength(3);
    expect(changes.map((c) => c.text)).toEqual(["Para one v2.\n\n", "Para two v2.\n\n", "Para three v2.\n"]);
  });

  it("handles CRLF documents and rejects conflicting edits on the target paragraph", () => {
    const original = "# Title\r\n\r\nAlpha.\r\n\r\nBridge.\r\n\r\nBeta.\r\n";
    const proposed = "# Title\r\n\r\nAlpha revised.\r\n\r\nBridge.\r\n\r\nBeta revised.\r\n";
    const edit = makeEdit(original, proposed);

    const conflicted = "# Title\r\n\r\nAlpha.\r\n\r\nBridge.\r\n\r\nBeta changed externally.\r\n";
    const relocated = relocateDraftChanges(edit, conflicted);
    expect(relocated[0].stale).toBe(false);
    expect(relocated[1].stale).toBe(true);

    const applied = applyDraftChanges(conflicted, [
      { from: relocated[0].currentFrom, to: relocated[0].currentTo, text: relocated[0].text },
    ]);
    expect(applied).toBe("# Title\r\n\r\nAlpha revised.\r\n\r\nBridge.\r\n\r\nBeta changed externally.\r\n");
  });
});
