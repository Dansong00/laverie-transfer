type IdentifiedCommand = {
  batchId: string;
  expectedVersion: number;
  kind: string;
  action?: string;
  orderKeys?: { orderNumber: string }[];
  orderKey?: { orderNumber: string };
};

export function commandIdentity(command: IdentifiedCommand) {
  const orders = command.orderKeys?.map((order) => order.orderNumber).join(",")
    ?? command.orderKey?.orderNumber
    ?? "";
  return `${command.kind}:${command.action ?? ""}:${command.batchId}:${command.expectedVersion}:${orders}`;
}

export function confirmationStillCurrent<T extends IdentifiedCommand>(
  captured: T | null | undefined,
  live: T | null | undefined,
) {
  return Boolean(captured && live && commandIdentity(captured) === commandIdentity(live));
}
