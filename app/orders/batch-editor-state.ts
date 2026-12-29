type SaveOutcome = "idle" | "saving" | "saved" | "failed" | "conflict";
type CommandStatus =
  | "idle"
  | "confirming-send"
  | "sending"
  | "confirming-cancel"
  | "cancelling";

export type BatchEditorState = {
  save: SaveOutcome;
  command: CommandStatus;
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
    save: "idle",
    command: "idle",
    rowIds: [],
    retryable: false,
    conflictVersion: null,
  };
}

export function editorSaveStatus(state: BatchEditorState): "saved" | "saving" | "error" {
  if (state.save === "saving" || state.command === "sending" || state.command === "cancelling") return "saving";
  if (state.save === "failed") return "error";
  return "saved";
}

export function editorConfirmingSend(state: BatchEditorState) {
  return state.command === "confirming-send";
}

export function editorConfirmingCancel(state: BatchEditorState) {
  return state.command === "confirming-cancel";
}

function commandBusy(state: BatchEditorState) {
  return state.save === "saving" || state.command === "sending" || state.command === "cancelling";
}

export function batchEditorReducer(state: BatchEditorState, event: BatchEditorEvent): BatchEditorState {
  switch (event.type) {
    case "saveStarted":
      return { ...state, save: "saving", command: "idle", rowIds: event.rowIds, retryable: false };
    case "saveSucceeded":
      return {
        ...state,
        save: "saved",
        command: "idle",
        rowIds: event.rowIds,
        retryable: false,
        conflictVersion: null,
      };
    case "saveFailed":
      return { ...state, save: "failed", command: "idle", retryable: true };
    case "retryStarted":
      if (state.save === "conflict" || !state.retryable) return state;
      return { ...state, save: "saving", command: "idle", retryable: false };
    case "askSend":
      if (commandBusy(state)) return state;
      return { ...state, command: "confirming-send" };
    case "sendStarted":
      return { ...state, command: "sending", retryable: false };
    case "askCancel":
      if (commandBusy(state)) return state;
      return { ...state, command: "confirming-cancel" };
    case "cancelStarted":
      return { ...state, command: "cancelling", retryable: false };
    case "dismissConfirm":
      if (state.command !== "confirming-send" && state.command !== "confirming-cancel") return state;
      return { ...state, command: "idle" };
    case "conflict":
      return {
        ...state,
        save: "conflict",
        command: "idle",
        retryable: false,
        conflictVersion: typeof event.version === "number" ? event.version : state.conflictVersion,
      };
    case "conflictSettled":
      return {
        ...state,
        save: "saved",
        command: "idle",
        retryable: false,
        conflictVersion: null,
      };
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}
