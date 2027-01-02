import { t, type Locale } from "../../i18n";
import { batchErrors, type BatchErrorCode } from "../../i18n/batch-errors";
import { formatMessage } from "../../i18n/format-message";
import { phaseLabel } from "../../i18n/transfer";
import type { BoardSnapshot } from "../../transfer/board-snapshot";
import type { BatchSubmitResult } from "../use-batch-change";

export type SaveFailureKind = "unknown" | "conflict" | "cancelled" | "auth" | "rejected";

const rowRejectionCopy = {
  BATCH_ORDERS_CANNOT_START_PROCESSING: {
    en: "Can't start processing: this order is now {status}.",
    es: "No se puede iniciar: este pedido ahora está {status}.",
  },
  BATCH_ORDERS_CANNOT_MARK_READY: {
    en: "Can't mark ready: this order is now {status}.",
    es: "No se puede marcar como listo: este pedido ahora está {status}.",
  },
  BATCH_ORDER_STEP_BACK_UNAVAILABLE: {
    en: "Can't move back: this order is now {status}.",
    es: "No se puede retroceder: este pedido ahora está {status}.",
  },
  BATCH_SELECTED_ORDER_REMOVED: {
    en: "This order isn't in this batch anymore.",
    es: "Este pedido ya no está en este lote.",
  },
  BATCH_ORDER_NOT_IN_BATCH: {
    en: "This order isn't in this batch anymore.",
    es: "Este pedido ya no está en este lote.",
  },
  BATCH_RECEIVING_STORE_REQUIRED: {
    en: "Only {store} can update these orders.",
    es: "Solo {store} puede actualizar estos pedidos.",
  },
  BATCH_STAFF_REQUIRED: {
    en: "You don't have access to this anymore.",
    es: "Ya no tienes acceso a esto.",
  },
} as const;

export function classifySaveFailure(outcome: BatchSubmitResult): SaveFailureKind {
  if (outcome.ok) return "unknown";
  if (outcome.pending || !outcome.code) return "unknown";
  if (outcome.code === "BATCH_VERSION_CONFLICT") return "conflict";
  if (outcome.code === "BATCH_CANCELLED") return "cancelled";
  if (outcome.code === "BATCH_SIGN_IN_REQUIRED") return "auth";
  return "rejected";
}

export function rowRejectionReason(
  locale: Locale,
  code: string | undefined,
  snapshot: BoardSnapshot,
  orderNumber: string,
  receivingStore: string,
) {
  if (code && Object.hasOwn(rowRejectionCopy, code)) {
    const template = rowRejectionCopy[code as keyof typeof rowRejectionCopy][locale];
    const status = phaseLabel(
      locale,
      snapshot.orders.find((order) => order.orderNumber === orderNumber)?.phase ?? "",
    );
    return formatMessage(template, { status, store: receivingStore });
  }
  if (code && Object.hasOwn(batchErrors, code)) {
    return batchErrors[code as BatchErrorCode][locale];
  }
  return t(locale, "notSaved");
}
