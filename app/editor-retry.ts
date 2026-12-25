import type { StoreId } from "../db/stores";
import type { BatchChange } from "../transfer/commands";
import type { BatchSubmitResult } from "./use-batch-change";

export type FailedEditorAction =
  | { kind: "send"; origin: StoreId; batchId: string; expectedVersion: number }
  | { kind: "cancel"; origin: StoreId; batchId: string; expectedVersion: number };

function retryEditorChange(failed: FailedEditorAction): BatchChange {
  if (failed.kind === "send") {
    return {
      kind: "runAction",
      action: "send",
      origin: failed.origin,
      batchId: failed.batchId,
      expectedVersion: failed.expectedVersion,
    };
  }
  return {
    kind: "deleteBatch",
    origin: failed.origin,
    batchId: failed.batchId,
    expectedVersion: failed.expectedVersion,
  };
}

export async function retryEditorAction(input: {
  uncertain: boolean;
  failed: FailedEditorAction | null;
  submit: (change?: BatchChange, checkOnly?: boolean, stay?: boolean) => Promise<BatchSubmitResult>;
  stay?: boolean;
}) {
  if (input.uncertain) return input.submit(undefined, false, input.stay);
  if (!input.failed) return { ok: false as const };
  return input.submit(retryEditorChange(input.failed));
}
