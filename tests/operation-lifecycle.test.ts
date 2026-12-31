import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { sessionToken } from "../staff/session";
import { getBatch, listBatchesForStore } from "../transfer/board";
import { contentsHistory, sentBatchesAt } from "../transfer/contents";
import { saveBatch } from "../transfer/planned";
import { truncateCentsFixtures } from "./helpers/disposable-database";
import { setupStaffTestDatabase } from "./helpers/staff-database";

const pool = setupStaffTestDatabase();
let token: string;
let staffId: string;

async function account(phone: string) {
  const id = randomUUID(),
    session = randomUUID();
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
  vi.stubEnv("SESSION_SECRET", "operation-lifecycle-test-secret-32b");
  const staff = await account("+12125550130");
  token = staff.token;
  staffId = staff.id;
  await truncateCentsFixtures(pool);
  await pool.query(`insert into cents_orders(store_id,order_number,status,source,created_at,updated_at)
    select 'soho', n::text,'SUBMITTED','webhook',now(),now() from generate_series(1,3) n`);
});
afterAll(() => vi.unstubAllEnvs());

const create = (add: string[]) => ({ operationId: randomUUID(), kind: "createBatch", origin: "soho", add });
const edit = (expectedVersion: number) => ({
  operationId: randomUUID(),
  kind: "updateBatch",
  origin: "soho",
  batchId: "SOHO-B001",
  expectedVersion,
});
const send = (expectedVersion = 1) => ({ ...edit(expectedVersion), kind: "runAction", action: "send" });
const trip = (version: number) => ({ ...edit(version), store: "east_village" });
const receive = (version: number) => ({ ...trip(version), kind: "runAction", action: "receive" });
const correction = (version: number, orderNumber: string) => ({
  ...trip(version),
  kind: "correctSentMembership",
  remove: [{ orderKey: { storeId: "soho", orderNumber }, reason: "Stayed at SoHo" }],
});
const travelBack = (version: number) => ({
  ...trip(version),
  kind: "correctTravelPhase",
  reason: "Departure recorded early",
});
const confirm = (version: number) => ({ ...trip(version), kind: "confirmContents" });

async function lifecycleView() {
  const [detail, destination, origin, sent, contents] = await Promise.all([
    getBatch("SOHO-B001"),
    listBatchesForStore("east_village"),
    listBatchesForStore("soho"),
    sentBatchesAt("east_village"),
    contentsHistory("SOHO-B001"),
  ]);
  return {
    travel: detail?.travel,
    section: detail?.section,
    displayPhase: detail?.displayPhase,
    phaseCounts: detail?.phaseCounts,
    version: detail?.version,
    history: detail?.history.map(({ handoff, reason }) => ({
      action: handoff.action,
      fromPhase: handoff.fromPhase,
      toPhase: handoff.toPhase,
      reason,
    })),
    emptyCorrections: detail?.emptyCorrections,
    destination: destination.map(({ id, section, displayPhase, phaseCounts, contentsChanged }) => ({
      id,
      section,
      displayPhase,
      phaseCounts,
      contentsChanged,
    })),
    origin: origin.map(({ id, section, displayPhase }) => ({ id, section, displayPhase })),
    sent: sent.map(({ id, received, changed }) => ({ id, received, changed })),
    contentsEmpty: contents.emptyCorrections.map(({ fromPhase, toPhase, reason }) => ({
      fromPhase,
      toPhase,
      reason,
    })),
  };
}

async function typedColumns() {
  const { rows } = await pool.query<{
    kind: string;
    succeeded: boolean | null;
    batch_version: number | null;
    travel_to_phase: string | null;
    correction_order_count: number | null;
  }>(
    `select kind, succeeded, batch_version, travel_to_phase, correction_order_count
     from operations
     where batch_id = 'SOHO-B001'
     order by created_at, operation_id`,
  );
  return rows;
}

async function clearTypedColumns() {
  await pool.query(`
    update operations
    set succeeded = null,
        batch_version = null,
        travel_to_phase = null,
        correction_from_phase = null,
        correction_order_count = null,
        correction_reason = null
  `);
}

async function scrambleResultJson() {
  await pool.query(`
    update operations
    set result = jsonb_build_object('legacy', result, 'ok', 'rewritten')
    where result ? 'ok'
  `);
}

test("new writes store typed lifecycle columns instead of leaving business rules on result JSON", async () => {
  await saveBatch(token, create(["1", "2"]));
  await saveBatch(token, send());
  await saveBatch(token, receive(2));
  expect(await typedColumns()).toEqual([
    { kind: "createBatch", succeeded: true, batch_version: 1, travel_to_phase: null, correction_order_count: null },
    { kind: "send", succeeded: true, batch_version: 2, travel_to_phase: "sent", correction_order_count: null },
    { kind: "receive", succeeded: true, batch_version: 3, travel_to_phase: "received", correction_order_count: null },
  ]);
  const failed = receive(3);
  expect(await saveBatch(token, failed)).toMatchObject({ ok: false });
  expect(
    (await pool.query("select succeeded, travel_to_phase from operations where operation_id=$1", [failed.operationId]))
      .rows,
  ).toEqual([{ succeeded: false, travel_to_phase: null }]);
});

test("historical-format rows and new rows produce the same empty-batch lifecycle", async () => {
  await pool.query("update staff set role='admin' where id=$1", [staffId]);
  await saveBatch(token, create(["1"]));
  await saveBatch(token, send());
  await saveBatch(token, correction(2, "1"));
  await saveBatch(token, receive(3));
  expect(await saveBatch(token, travelBack(4))).toMatchObject({ ok: true });
  const current = await lifecycleView();
  expect(current).toMatchObject({
    travel: "sent",
    section: "arriving",
    displayPhase: "sent",
    emptyCorrections: [{ fromPhase: "received", toPhase: "sent", reason: "Departure recorded early" }],
    sent: [{ id: "SOHO-B001", received: false, changed: true }],
  });

  await scrambleResultJson();
  expect(await lifecycleView()).toEqual(current);

  await clearTypedColumns();
  await pool.query(`
    update operations
    set result = result->'legacy'
    where result ? 'legacy'
  `);
  expect(await lifecycleView()).toEqual(current);

  expect(await saveBatch(token, receive(5))).toMatchObject({ ok: true });
  expect(await saveBatch(token, confirm(6))).toMatchObject({ ok: true });
  expect(await getBatch("SOHO-B001")).toMatchObject({ travel: "received", section: null });
});

test("historical-format rows keep processing phases, counts, and correction history", async () => {
  await pool.query("update staff set role='admin' where id=$1", [staffId]);
  await saveBatch(token, create(["1", "2"]));
  await saveBatch(token, send());
  await saveBatch(token, receive(2));
  await saveBatch(token, {
    ...trip(3),
    kind: "runAction",
    action: "startProcessing",
    orderKeys: [
      { storeId: "soho", orderNumber: "1" },
      { storeId: "soho", orderNumber: "2" },
    ],
  });
  await saveBatch(token, {
    ...trip(4),
    kind: "runAction",
    action: "markReady",
    orderKeys: [{ storeId: "soho", orderNumber: "1" }],
  });
  const current = await lifecycleView();
  expect(current).toMatchObject({
    travel: "received",
    section: "processing",
    displayPhase: "processing",
    phaseCounts: { processing: 1, ready_for_return: 1 },
    destination: [{ section: "processing", displayPhase: "processing" }],
  });

  await scrambleResultJson();
  expect(await lifecycleView()).toEqual(current);

  await clearTypedColumns();
  await pool.query(`
    update operations
    set result = result->'legacy'
    where result ? 'legacy'
  `);
  expect(await lifecycleView()).toEqual(current);
});
