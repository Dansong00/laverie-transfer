type BatchEditorStatus =
  | "idle"
  | "saving"
  | "saved"
  | "failed"
  | "conflict"
  | "confirming-send"
  | "sending"
  | "confirming-cancel"
  | "cancelling";

export type BatchEditorState = {
  status: BatchEditorStatus;
  rowIds: string[];
  retryable: boolean;
  conflictVersion: number | null;
};

export type BatchEditorEvent =
  | { type: "saveStarted"; rowIds: string[] }
  | { type: "saveSucceeded"; rowIds: string[] }
  | { type: "saveFailed" }
  | { type: "retryStarted" }
  | { type: "askSend" }
  | { type: "sendStarted" }
  | { type: "askCancel" }
  | { type: "cancelStarted" }
  | { type: "dismissConfirm" }
  | { type: "conflict"; version?: number }
  | { type: "conflictSettled" };

export function initialBatchEditorState(): BatchEditorState {
  return {
    status: "idle",
    rowIds: [],
    retryable: false,
    conflictVersion: null,
  };
}

export function editorSaveStatus(state: BatchEditorState): "saved" | "saving" | "error" {
  if (state.status === "saving" || state.status === "sending" || state.status === "cancelling") return "saving";
  if (state.status === "failed") return "error";
  return "saved";
}

export function editorConfirmingSend(state: BatchEditorState) {
  return state.status === "confirming-send";
}

export function editorConfirmingCancel(state: BatchEditorState) {
  return state.status === "confirming-cancel";
}

export function batchEditorReducer(state: BatchEditorState, event: BatchEditorEvent): BatchEditorState {
  switch (event.type) {
    case "saveStarted":
      return { ...state, status: "saving", rowIds: event.rowIds, retryable: false };
    case "saveSucceeded":
      return {
        ...state,
        status: "saved",
        rowIds: event.rowIds,
        retryable: false,
        conflictVersion: null,
      };
    case "saveFailed":
      return { ...state, status: "failed", retryable: true };
    case "retryStarted":
      if (state.status === "conflict" || !state.retryable) return state;
      return { ...state, status: "saving", retryable: false };
    case "askSend":
      if (state.status === "saving" || state.status === "sending" || state.status === "cancelling") return state;
      return { ...state, status: "confirming-send" };
    case "sendStarted":
      return { ...state, status: "sending", retryable: false };
    case "askCancel":
      if (state.status === "saving" || state.status === "sending" || state.status === "cancelling") return state;
      return { ...state, status: "confirming-cancel" };
    case "cancelStarted":
      return { ...state, status: "cancelling", retryable: false };
    case "dismissConfirm":
      if (state.status !== "confirming-send" && state.status !== "confirming-cancel") return state;
      return { ...state, status: "idle" };
    case "conflict":
      return {
        ...state,
        status: "conflict",
        retryable: false,
        conflictVersion: typeof event.version === "number" ? event.version : state.conflictVersion,
      };
    case "conflictSettled":
      return {
        ...state,
        status: "saved",
        retryable: false,
        conflictVersion: null,
      };
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}
