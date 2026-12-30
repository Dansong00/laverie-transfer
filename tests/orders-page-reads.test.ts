import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadOrdersView } from "../app/orders/load";
import * as eligibleOrders from "../db/eligible-orders";
import { sessionToken } from "../staff/session";
import * as board from "../transfer/board";
import { toBoardSnapshot } from "../transfer/board-snapshot";
import * as contents from "../transfer/contents";
import * as planned from "../transfer/planned";
import { truncateCentsFixtures } from "./helpers/disposable-database";
import { setupStaffTestDatabase } from "./helpers/staff-database";

const pool = setupStaffTestDatabase();
let token: string;
type ReadSpies = {
  eligible: { mockRestore: () => void; mock: { calls: unknown[] } };
  plans: { mockRestore: () => void; mock: { calls: unknown[] } };
  trips: { mockRestore: () => void; mock: { calls: unknown[] } };
  history: { mockRestore: () => void; mock: { calls: unknown[] } };
  members: { mockRestore: () => void; mock: { calls: unknown[] } };
};
let reads: ReadSpies | undefined;

async function account() {
  const id = randomUUID(),
    session = randomUUID();
  await pool.query("insert into staff(id,name,phone,role,created_at) values ($1,'Taylor',$2,'staff',now())", [
    id,
    "+12125550120",
  ]);
  await pool.query(
    "insert into sessions(id,staff_id,created_at,last_used_at,expires_at) values ($1,$2,now(),now(),now()+interval '1 day')",
    [session, id],
  );
  return sessionToken(session);
}

beforeEach(async () => {
  vi.stubEnv("SESSION_SECRET", "planned-batch-test-secret-of-at-least-32-bytes");
  token = await account();
  await truncateCentsFixtures(pool);
  await pool.query(`insert into cents_orders(store_id,order_number,status,source,created_at,updated_at)
    select 'soho', n::text,'SUBMITTED','webhook',now(),now() from generate_series(1,5) n`);
});

afterEach(() => {
  vi.unstubAllEnvs();
  if (!reads) return;
  for (const spy of Object.values(reads)) spy.mockRestore();

  reads = undefined;
});

function watchReads(): ReadSpies {
  reads = {
    eligible: vi.spyOn(eligibleOrders, "listEligibleOrders"),
    plans: vi.spyOn(planned, "plannedBatches"),
    trips: vi.spyOn(contents, "sentBatchesAt"),
    history: vi.spyOn(contents, "contentsHistory"),
    members: vi.spyOn(planned, "plannedMemberDetails"),
  };
  return reads;
}

function called(spy: { mock: { calls: unknown[] } }) {
  return spy.mock.calls.length > 0;
}

test("the eligible-orders view reads eligible orders, plans, and sent trips", async () => {
  const reads = watchReads();
  const loaded = await loadOrdersView("soho", {});
  expect(loaded.kind).toBe("list");
  if (loaded.kind !== "list") return;
  expect(loaded.orders.map((order) => order.orderNumber)).toEqual(["1", "2", "3", "4", "5"]);
  expect(called(reads.eligible)).toBe(true);
  expect(called(reads.plans)).toBe(true);
  expect(called(reads.trips)).toBe(true);
  expect(called(reads.history)).toBe(false);
  expect(called(reads.members)).toBe(false);
});

test("the plan editor reads eligible orders and plan members, and skips sent trips", async () => {
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "createBatch",
    origin: "soho",
    add: ["1", "2"],
  })).toMatchObject({ ok: true, result: { batchId: "SOHO-B001" } });
  const reads = watchReads();
  const loaded = await loadOrdersView("soho", { batch: "SOHO-B001" });
  expect(loaded.kind).toBe("plan");
  if (loaded.kind !== "plan") return;
  expect(loaded.plan).toMatchObject({ id: "SOHO-B001", version: 1 });
  expect(loaded.details.map((order) => order.orderNumber)).toEqual(["1", "2"]);
  expect(loaded.orders.map((order) => order.orderNumber)).toEqual(["3", "4", "5"]);
  expect(called(reads.eligible)).toBe(true);
  expect(called(reads.plans)).toBe(true);
  expect(called(reads.members)).toBe(true);
  expect(called(reads.trips)).toBe(false);
  expect(called(reads.history)).toBe(false);
});

test("the contents view reads sent trips, contents history, and plans, and skips eligible orders", async () => {
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "createBatch",
    origin: "soho",
    add: ["1", "2"],
  })).toMatchObject({ ok: true });
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "runAction",
    action: "send",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 1,
  })).toMatchObject({ ok: true });
  const reads = watchReads();
  const loaded = await loadOrdersView("east_village", { contents: "SOHO-B001" });
  expect(loaded.kind).toBe("contents");
  if (loaded.kind !== "contents") return;
  expect(loaded.trip.id).toBe("SOHO-B001");
  expect(loaded.history.members.map((member) => member.number)).toEqual(["1", "2"]);
  expect(called(reads.trips)).toBe(true);
  expect(called(reads.history)).toBe(true);
  expect(called(reads.plans)).toBe(true);
  expect(called(reads.eligible)).toBe(false);
  expect(called(reads.members)).toBe(false);
});

test("a missing contents id still skips eligible orders and returns not found", async () => {
  const reads = watchReads();
  expect(await loadOrdersView("east_village", { contents: "SOHO-B404" })).toEqual({ kind: "notFound" });
  expect(called(reads.trips)).toBe(true);
  expect(called(reads.eligible)).toBe(false);
  expect(called(reads.history)).toBe(false);
});

test("a missing plan id still skips sent trips and redirects to the eligible list", async () => {
  const reads = watchReads();
  expect(await loadOrdersView("soho", { batch: "SOHO-B404" })).toEqual({
    kind: "redirect",
    href: "/orders?store=soho",
  });
  expect(called(reads.plans)).toBe(true);
  expect(called(reads.trips)).toBe(false);
  expect(called(reads.members)).toBe(false);
});

test("a mixed contents and plan query still checks both lookups before opening the editor", async () => {
  await pool.query(`insert into cents_orders(store_id,order_number,status,source,created_at,updated_at)
    values ('east_village','EV-1','SUBMITTED','webhook',now(),now())`);
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "createBatch",
    origin: "east_village",
    add: ["EV-1"],
  })).toMatchObject({ ok: true, result: { batchId: "EV-B001" } });
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "runAction",
    action: "send",
    origin: "east_village",
    batchId: "EV-B001",
    expectedVersion: 1,
  })).toMatchObject({ ok: true });
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "createBatch",
    origin: "soho",
    add: ["1"],
  })).toMatchObject({ ok: true, result: { batchId: "SOHO-B001" } });
  const reads = watchReads();
  const loaded = await loadOrdersView("soho", { batch: "SOHO-B001", contents: "EV-B001" });
  expect(loaded.kind).toBe("plan");
  expect(called(reads.trips)).toBe(true);
  expect(called(reads.plans)).toBe(true);
  expect(called(reads.eligible)).toBe(true);
  expect(called(reads.members)).toBe(true);
  expect(called(reads.history)).toBe(false);
});

test("an in-place board snapshot keeps the same history order as a fresh batch read", async () => {
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "createBatch",
    origin: "soho",
    add: ["1", "2"],
  })).toMatchObject({ ok: true });
  expect(await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "runAction",
    action: "send",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 1,
  })).toMatchObject({ ok: true });
  const saved = await planned.saveBatch(token, {
    operationId: randomUUID(),
    kind: "runAction",
    action: "receive",
    origin: "soho",
    store: "east_village",
    batchId: "SOHO-B001",
    expectedVersion: 2,
  });
  expect(saved).toMatchObject({ ok: true, result: { board: true } });
  if (!saved.ok) return;
  const fresh = await board.getBatch("SOHO-B001");
  expect(fresh).not.toBeNull();
  if (!fresh || !saved.result.snapshot) throw new Error("Expected a board snapshot after receive");
  expect(saved.result.snapshot).toEqual(toBoardSnapshot(fresh));
  expect(saved.result.snapshot.history.map((entry) => entry.handoff.orderNumber + ":" + entry.handoff.action)).toEqual(
    fresh.history.map((entry) => entry.handoff.orderNumber + ":" + entry.handoff.action),
  );
});
