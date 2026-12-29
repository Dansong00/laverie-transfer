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
  expect(idle.save).toBe("idle");
  expect(editorSaveStatus(idle)).toBe("saved");
  const saving = reduce(idle, { type: "saveStarted", rowIds: ["1"] });
  expect(saving.save).toBe("saving");
  expect(saving.rowIds).toEqual(["1"]);
  expect(editorSaveStatus(saving)).toBe("saving");
});

test("a confirmed save moves saving to saved", () => {
  const saved = reduce(
    reduce(initialBatchEditorState(), { type: "saveStarted", rowIds: ["1"] }),
    { type: "saveSucceeded", rowIds: ["1"] },
  );
  expect(saved.save).toBe("saved");
  expect(editorSaveStatus(saved)).toBe("saved");
});

test("a transport failure moves saving to failed and keeps a retry target", () => {
  const failed = reduce(
    reduce(initialBatchEditorState(), { type: "saveStarted", rowIds: ["2"] }),
    { type: "saveFailed" },
  );
  expect(failed.save).toBe("failed");
  expect(failed.retryable).toBe(true);
  expect(editorSaveStatus(failed)).toBe("error");
});

test("a version conflict drops the stale retry target and settles so staff can confirm again", () => {
  const conflict = reduce(
    reduce(initialBatchEditorState(), { type: "sendStarted" }),
    { type: "conflict", version: 4 },
  );
  expect(conflict.save).toBe("conflict");
  expect(conflict.retryable).toBe(false);
  expect(conflict.conflictVersion).toBe(4);
  expect(reduce(conflict, { type: "retryStarted" }).save).toBe("conflict");
  const settled = reduce(conflict, { type: "conflictSettled" });
  expect(settled.save).toBe("saved");
  expect(settled.retryable).toBe(false);
  expect(settled.conflictVersion).toBeNull();
  expect(editorSaveStatus(settled)).toBe("saved");
});

test("send and cancel confirmations are explicit command states", () => {
  const confirmingSend = reduce(initialBatchEditorState(), { type: "askSend" });
  expect(confirmingSend.command).toBe("confirming-send");
  expect(editorConfirmingSend(confirmingSend)).toBe(true);
  expect(reduce(confirmingSend, { type: "dismissConfirm" }).command).toBe("idle");
  const sending = reduce(confirmingSend, { type: "sendStarted" });
  expect(sending.command).toBe("sending");
  expect(editorSaveStatus(sending)).toBe("saving");

  const confirmingCancel = reduce(initialBatchEditorState(), { type: "askCancel" });
  expect(confirmingCancel.command).toBe("confirming-cancel");
  expect(editorConfirmingCancel(confirmingCancel)).toBe(true);
  expect(reduce(confirmingCancel, { type: "cancelStarted" }).command).toBe("cancelling");
});

test("a send conflict does not keep a send retry target", () => {
  const conflict = reduce(
    reduce(reduce(initialBatchEditorState(), { type: "askSend" }), { type: "sendStarted" }),
    { type: "conflict", version: 5 },
  );
  expect(conflict.save).toBe("conflict");
  expect(conflict.retryable).toBe(false);
  expect(reduce(conflict, { type: "retryStarted" }).save).toBe("conflict");
});

test("a cancel conflict drops the retry target so staff must confirm again", () => {
  const conflict = reduce(
    reduce(reduce(initialBatchEditorState(), { type: "askCancel" }), { type: "cancelStarted" }),
    { type: "conflict", version: 6 },
  );
  expect(conflict.save).toBe("conflict");
  expect(conflict.command).toBe("idle");
  expect(conflict.retryable).toBe(false);
  expect(reduce(conflict, { type: "retryStarted" }).retryable).toBe(false);
  const settled = reduce(conflict, { type: "conflictSettled" });
  expect(settled.save).toBe("saved");
  expect(settled.command).toBe("idle");
});

test("retry from failed returns to saving", () => {
  const saving = reduce(
    reduce(
      reduce(initialBatchEditorState(), { type: "saveStarted", rowIds: ["1"] }),
      { type: "saveFailed" },
    ),
    { type: "retryStarted" },
  );
  expect(saving.save).toBe("saving");
});

test("a failed Send or Cancel resets the command so the editor can show Not saved and Retry", () => {
  const failedSend = reduce(
    reduce(reduce(initialBatchEditorState(), { type: "askSend" }), { type: "sendStarted" }),
    { type: "saveFailed" },
  );
  expect(failedSend.command).toBe("idle");
  expect(failedSend.save).toBe("failed");
  expect(failedSend.retryable).toBe(true);
  expect(editorSaveStatus(failedSend)).toBe("error");

  const failedCancel = reduce(
    reduce(reduce(initialBatchEditorState(), { type: "askCancel" }), { type: "cancelStarted" }),
    { type: "saveFailed" },
  );
  expect(failedCancel.command).toBe("idle");
  expect(failedCancel.save).toBe("failed");
  expect(failedCancel.retryable).toBe(true);
  expect(editorSaveStatus(failedCancel)).toBe("error");

  const retried = reduce(failedSend, { type: "saveStarted", rowIds: [] });
  expect(retried.command).toBe("idle");
  expect(retried.save).toBe("saving");
  const succeeded = reduce(retried, { type: "saveSucceeded", rowIds: [] });
  expect(succeeded.command).toBe("idle");
  expect(succeeded.save).toBe("saved");
});

test("opening or dismissing Send or Cancel after a failed save keeps Not saved and Retry", () => {
  const failed = reduce(
    reduce(initialBatchEditorState(), { type: "saveStarted", rowIds: ["1"] }),
    { type: "saveFailed" },
  );
  const confirmingSend = reduce(failed, { type: "askSend" });
  expect(confirmingSend.command).toBe("confirming-send");
  expect(confirmingSend.save).toBe("failed");
  expect(editorSaveStatus(confirmingSend)).toBe("error");
  expect(confirmingSend.retryable).toBe(true);
  const dismissedSend = reduce(confirmingSend, { type: "dismissConfirm" });
  expect(dismissedSend.command).toBe("idle");
  expect(dismissedSend.save).toBe("failed");
  expect(editorSaveStatus(dismissedSend)).toBe("error");
  expect(dismissedSend.retryable).toBe(true);

  const confirmingCancel = reduce(failed, { type: "askCancel" });
  expect(confirmingCancel.command).toBe("confirming-cancel");
  expect(confirmingCancel.save).toBe("failed");
  expect(editorSaveStatus(confirmingCancel)).toBe("error");
  const dismissedCancel = reduce(confirmingCancel, { type: "dismissConfirm" });
  expect(dismissedCancel.command).toBe("idle");
  expect(dismissedCancel.save).toBe("failed");
  expect(editorSaveStatus(dismissedCancel)).toBe("error");
  expect(dismissedCancel.retryable).toBe(true);
});
