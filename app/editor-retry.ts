import type { StoreId } from "../db/stores";
import type { BatchChange } from "../transfer/commands";
import type { BatchSubmitResult } from "./use-batch-change";

export type FailedEditorAction =
  | { kind: "send"; origin: StoreId; batchId: string; expectedVersion: number }
  | { kind: "cancel"; origin: StoreId; batchId: string; expectedVersion: number };

export function rememberFailedEditorAction(input: {
  kind: "send" | "cancel";
  origin: StoreId;
  batchId: string;
  expectedVersion: number;
  outcome: BatchSubmitResult;
}): { failed: FailedEditorAction | null; needsReview: boolean; version?: number } {
  if (input.outcome.ok || input.outcome.pending) {
    return { failed: null, needsReview: false };
  }
  if (input.outcome.code === "BATCH_VERSION_CONFLICT") {
    return {
      failed: null,
      needsReview: true,
      ...(typeof input.outcome.version === "number" && { version: input.outcome.version }),
    };
  }
  return {
    failed: {
      kind: input.kind,
      origin: input.origin,
      batchId: input.batchId,
      expectedVersion: input.expectedVersion,
    },
    needsReview: false,
  };
}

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

export async function retryFailedEditorAction(input: {
  uncertain: boolean;
  failed: FailedEditorAction | null;
  conflictVersion: number | null;
  submit: (change?: BatchChange, checkOnly?: boolean, stay?: boolean) => Promise<BatchSubmitResult>;
  stay?: boolean;
}) {
  if (input.conflictVersion !== null) return { ok: false as const };
  return retryEditorAction(input);
}
