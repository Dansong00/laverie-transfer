import { expect, test } from "vitest";
import {
  batchEditorReducer,
  editorConfirmingCancel,
  editorConfirmingSend,
  editorSaveStatus,
  initialBatchEditorState,
  type BatchEditorState,
} from "../app/orders/batch-editor-state";

function reduce(state: BatchEditorState, event: Parameters<typeof batchEditorReducer>[1]) {
  return batchEditorReducer(state, event);
}

test("the editor starts idle and a membership save moves it to saving", () => {
  const idle = initialBatchEditorState();
  expect(idle.status).toBe("idle");
  expect(editorSaveStatus(idle)).toBe("saved");
  const saving = reduce(idle, { type: "saveStarted", rowIds: ["1"] });
  expect(saving.status).toBe("saving");
  expect(saving.rowIds).toEqual(["1"]);
  expect(editorSaveStatus(saving)).toBe("saving");
});

test("a confirmed save moves saving to saved", () => {
  const saved = reduce(
    reduce(initialBatchEditorState(), { type: "saveStarted", rowIds: ["1"] }),
    { type: "saveSucceeded", rowIds: ["1"] },
  );
  expect(saved.status).toBe("saved");
  expect(editorSaveStatus(saved)).toBe("saved");
});

test("a transport failure moves saving to failed and keeps a retry target", () => {
  const failed = reduce(
    reduce(initialBatchEditorState(), { type: "saveStarted", rowIds: ["2"] }),
    { type: "saveFailed" },
  );
  expect(failed.status).toBe("failed");
  expect(failed.retryable).toBe(true);
  expect(editorSaveStatus(failed)).toBe("error");
});

test("a version conflict drops the stale retry target and settles so staff can confirm again", () => {
  const conflict = reduce(
    reduce(initialBatchEditorState(), { type: "sendStarted" }),
    { type: "conflict", version: 4 },
  );
  expect(conflict.status).toBe("conflict");
  expect(conflict.retryable).toBe(false);
  expect(conflict.conflictVersion).toBe(4);
  expect(reduce(conflict, { type: "retryStarted" }).status).toBe("conflict");
  const settled = reduce(conflict, { type: "conflictSettled" });
  expect(settled.status).toBe("saved");
  expect(settled.retryable).toBe(false);
  expect(settled.conflictVersion).toBeNull();
  expect(editorSaveStatus(settled)).toBe("saved");
});

test("send and cancel confirmations are explicit states", () => {
  const confirmingSend = reduce(initialBatchEditorState(), { type: "askSend" });
  expect(confirmingSend.status).toBe("confirming-send");
  expect(editorConfirmingSend(confirmingSend)).toBe(true);
  expect(reduce(confirmingSend, { type: "dismissConfirm" }).status).toBe("idle");
  const sending = reduce(confirmingSend, { type: "sendStarted" });
  expect(sending.status).toBe("sending");
  expect(editorSaveStatus(sending)).toBe("saving");

  const confirmingCancel = reduce(initialBatchEditorState(), { type: "askCancel" });
  expect(confirmingCancel.status).toBe("confirming-cancel");
  expect(editorConfirmingCancel(confirmingCancel)).toBe(true);
  expect(reduce(confirmingCancel, { type: "cancelStarted" }).status).toBe("cancelling");
});

test("a send conflict does not keep a send retry target", () => {
  const conflict = reduce(
    reduce(reduce(initialBatchEditorState(), { type: "askSend" }), { type: "sendStarted" }),
    { type: "conflict", version: 5 },
  );
  expect(conflict.status).toBe("conflict");
  expect(conflict.retryable).toBe(false);
  expect(reduce(conflict, { type: "retryStarted" }).status).toBe("conflict");
});

test("retry from failed returns to saving", () => {
  const saving = reduce(
    reduce(
      reduce(initialBatchEditorState(), { type: "saveStarted", rowIds: ["1"] }),
      { type: "saveFailed" },
    ),
    { type: "retryStarted" },
  );
  expect(saving.status).toBe("saving");
});
