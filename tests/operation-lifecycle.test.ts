import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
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

test("a replay or Check pending leaves typed lifecycle columns unchanged", async () => {
  await saveBatch(token, create(["1"]));
  const departure = send();
  expect(await saveBatch(token, departure)).toMatchObject({ ok: true, result: { version: 2 } });
  const receipt = receive(2);
  expect(await saveBatch(token, receipt)).toMatchObject({ ok: true, result: { version: 3 } });
  const before = await pool.query(
    `select operation_id, succeeded, batch_version, travel_to_phase, correction_from_phase,
            correction_order_count, correction_reason, result
     from operations
     where operation_id = any($1::uuid[])
     order by operation_id`,
    [[departure.operationId, receipt.operationId]],
  );

  expect(await saveBatch(token, receipt)).toMatchObject({ ok: true, replayed: true });
  expect(await saveBatch(token, receipt, true)).toMatchObject({ ok: true, replayed: true });
  expect(await saveBatch(token, { ...receive(3), operationId: randomUUID() }, true)).toBeNull();

  const after = await pool.query(
    `select operation_id, succeeded, batch_version, travel_to_phase, correction_from_phase,
            correction_order_count, correction_reason, result
     from operations
     where operation_id = any($1::uuid[])
     order by operation_id`,
    [[departure.operationId, receipt.operationId]],
  );
  expect(after.rows).toEqual(before.rows);
});

test("rollout rows written with only historical result JSON keep the same lifecycle", async () => {
  await pool.query("update staff set role='admin' where id=$1", [staffId]);
  await saveBatch(token, create(["1"]));
  await saveBatch(token, send());
  await saveBatch(token, correction(2, "1"));
  await saveBatch(token, receive(3));
  expect(await saveBatch(token, travelBack(4))).toMatchObject({ ok: true });
  const current = await lifecycleView();

  await clearTypedColumns();
  expect(await typedColumns()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "receive", succeeded: null, travel_to_phase: null }),
      expect.objectContaining({ kind: "correctTravelPhase", succeeded: null, correction_order_count: null }),
    ]),
  );
  expect(await lifecycleView()).toEqual(current);
});

test("malformed historical version and orderCount values do not break lifecycle reads", async () => {
  await pool.query("update staff set role='admin' where id=$1", [staffId]);
  await saveBatch(token, create(["1"]));
  await saveBatch(token, send());
  await saveBatch(token, correction(2, "1"));
  await saveBatch(token, receive(3));
  expect(await saveBatch(token, travelBack(4))).toMatchObject({ ok: true });
  await clearTypedColumns();
  const malformed = await pool.query<{ operation_id: string; kind: string; result: { result?: { version?: unknown; correction?: { orderCount?: unknown } } } }>(
    "select operation_id, kind, result from operations where kind in ('receive', 'correctTravelPhase')",
  );
  for (const row of malformed.rows) {
    const payload = row.result.result ?? {};
    if (row.kind === "receive") payload.version = "abc";
    if (row.kind === "correctTravelPhase" && payload.correction) payload.correction.orderCount = "none";
    await pool.query("update operations set result=$1 where operation_id=$2", [
      { ...row.result, result: payload },
      row.operation_id,
    ]);
  }

  await expect(lifecycleView()).resolves.toEqual(
    expect.objectContaining({
      emptyCorrections: [],
    }),
  );
});

test("migration 0013 backfill stores NULL for non-numeric version and orderCount", async () => {
  await saveBatch(token, create(["1"]));
  await saveBatch(token, send());
  const { rows: staffRows } = await pool.query<{ staff_id: string }>(
    "select staff_id from operations where kind='send'",
  );
  const staff = staffRows[0]?.staff_id;
  await pool.query(
    `insert into operations(operation_id, staff_id, kind, batch_id, request_hash, result, created_at)
     values
       ($1, $3, 'receive', 'SOHO-B001', 'malformed-version',
        '{"ok":true,"result":{"batchId":"SOHO-B001","version":"abc","cancelled":false}}', now()),
       ($2, $3, 'correctTravelPhase', 'SOHO-B001', 'malformed-count',
        '{"ok":true,"result":{"batchId":"SOHO-B001","version":4,"cancelled":false,"correction":{"fromPhase":"received","toPhase":"sent","reason":"x","orderCount":"none"}}}', now())`,
    [randomUUID(), randomUUID(), staff],
  );

  const backfill = readFileSync("drizzle/0013_operation_lifecycle.sql", "utf8")
    .split("--> statement-breakpoint")
    .at(-1);
  expect(backfill).toContain("batch_version");
  await pool.query(backfill!);

  expect(
    (
      await pool.query(
        `select kind, succeeded, batch_version, correction_order_count
         from operations
         where request_hash in ('malformed-version', 'malformed-count')
         order by kind`,
      )
    ).rows,
  ).toEqual([
    { kind: "correctTravelPhase", succeeded: true, batch_version: 4, correction_order_count: null },
    { kind: "receive", succeeded: true, batch_version: null, correction_order_count: null },
  ]);
});
