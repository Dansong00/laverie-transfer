import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { sessionToken } from "../staff/session";
import { deriveBatchState } from "../transfer/batch-state";
import { getBatch, listBatchesForStore } from "../transfer/board";
import { saveBatch } from "../transfer/planned";
import { setupDisposableTestDatabase } from "./helpers/disposable-database";

const pool = setupDisposableTestDatabase("batch_state_test");
let token: string;
let staffId: string;

async function account(phone: string) {
  const id = randomUUID();
  const session = randomUUID();
  await pool.query("insert into staff(id,name,phone,role,created_at) values ($1,'Taylor',$2,'staff',now())", [
    id,
    phone,
  ]);
  await pool.query(
    "insert into sessions(id,staff_id,created_at,last_used_at,expires_at) values ($1,$2,now(),now(),now()+interval '1 day')",
    [session, id],
  );
  return { id, token: sessionToken(session) };
}

beforeEach(async () => {
  vi.stubEnv("SESSION_SECRET", "batch-state-test-secret-of-at-least-32-bytes");
  const staff = await account("+12125550140");
  token = staff.token;
  staffId = staff.id;
  await pool.query(`insert into cents_orders(store_id,order_number,status,source,created_at,updated_at)
    select 'soho', n::text,'SUBMITTED','webhook',now(),now() from generate_series(1,4) n`);
});
afterAll(() => vi.unstubAllEnvs());

const create = (add: string[]) => ({ operationId: randomUUID(), kind: "createBatch" as const, origin: "soho" as const, add });
const send = (expectedVersion = 1) => ({
  operationId: randomUUID(),
  kind: "runAction" as const,
  action: "send" as const,
  origin: "soho" as const,
  batchId: "SOHO-B001",
  expectedVersion,
});
const trip = (version: number) => ({
  operationId: randomUUID(),
  origin: "soho" as const,
  store: "east_village" as const,
  batchId: "SOHO-B001",
  expectedVersion: version,
});

function emptyBatch(overrides: {
  contentsChanged: boolean;
  contentsConfirmedAt: Date | null;
  received: boolean;
}) {
  return deriveBatchState({
    cancelledAt: null,
    contentsChanged: overrides.contentsChanged,
    contentsConfirmedAt: overrides.contentsConfirmedAt,
    origin: "soho",
    destination: "east_village",
    phaseCounts: {},
    received: overrides.received,
    store: "east_village",
  });
}

test("fully corrected empty batches keep Arriving or Received labels instead of Planned", () => {
  const arriving = emptyBatch({ contentsChanged: true, contentsConfirmedAt: null, received: false });
  expect(arriving.section).toBe("arriving");
  expect(arriving.displayPhase).toBe("sent");
  expect(arriving.displayPhase).not.toBe("planned");
  expect(arriving.cardAction).toBe("receive");

  const received = emptyBatch({ contentsChanged: true, contentsConfirmedAt: null, received: true });
  expect(received.section).toBe("received");
  expect(received.displayPhase).toBe("received");
  expect(received.displayPhase).not.toBe("planned");
});

test("mixed received and processing batches stay Processing in section and label", () => {
  const mixed = deriveBatchState({
    cancelledAt: null,
    contentsChanged: false,
    contentsConfirmedAt: null,
    origin: "soho",
    destination: "east_village",
    phaseCounts: { received: 1, processing: 1 },
    received: true,
    store: "east_village",
  });
  expect(mixed.section).toBe("processing");
  expect(mixed.displayPhase).toBe("processing");
  expect(mixed.displayPhase).not.toBe("received");
});

test("board cards and detail use the same derived phase as their section", async () => {
  await saveBatch(token, create(["1"]));
  await saveBatch(token, send());
  await pool.query("update staff set role='admin' where id=$1", [staffId]);
  await saveBatch(token, {
    ...trip(2),
    kind: "correctSentMembership",
    remove: [{ orderKey: { storeId: "soho", orderNumber: "1" }, reason: "Stayed at SoHo" }],
  });

  const arrivingCards = await listBatchesForStore("east_village");
  expect(arrivingCards).toMatchObject([{ id: "SOHO-B001", section: "arriving", total: 0, contentsChanged: true }]);
  expect(arrivingCards[0]?.derivedPhase).toBe("sent");
  expect(arrivingCards[0]?.derivedPhase).not.toBe("planned");
  expect(await getBatch("SOHO-B001")).toMatchObject({
    section: "arriving",
    derivedPhase: "sent",
    total: 0,
  });

  await saveBatch(token, { ...trip(3), kind: "runAction", action: "receive" });
  const receivedCards = await listBatchesForStore("east_village");
  expect(receivedCards).toMatchObject([{ id: "SOHO-B001", section: "received", total: 0 }]);
  expect(receivedCards[0]?.derivedPhase).toBe("received");
  expect(receivedCards[0]?.derivedPhase).not.toBe("planned");
  expect(await getBatch("SOHO-B001")).toMatchObject({
    section: "received",
    derivedPhase: "received",
    total: 0,
  });
});

test("a mixed-phase board card is labeled Processing while grouped under Processing", async () => {
  await saveBatch(token, create(["1", "2"]));
  await saveBatch(token, send());
  await saveBatch(token, { ...trip(2), kind: "runAction", action: "receive" });
  await saveBatch(token, {
    ...trip(3),
    kind: "runAction",
    action: "startProcessing",
    orderKeys: [{ storeId: "soho", orderNumber: "1" }],
  });

  const cards = await listBatchesForStore("east_village");
  expect(cards).toMatchObject([{ section: "processing", phaseCounts: { processing: 1, received: 1 } }]);
  expect(cards[0]?.derivedPhase).toBe("processing");
  expect(cards[0]?.derivedPhase).not.toBe("received");
  expect(await getBatch("SOHO-B001")).toMatchObject({
    section: "processing",
    derivedPhase: "processing",
  });
});
