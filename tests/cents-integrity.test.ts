import { setupCentsTestDatabase } from "./helpers/cents-database";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { POST } from "../app/api/cents/webhook/route";
import { dueLabel, isOverdue, sortEligible } from "../i18n/dates";
import fixture from "../fixtures/order-created.json";

const pool = setupCentsTestDatabase();
const secret = "fixture-only";
const nyDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

const request = (body: unknown) =>
  new Request("https://example.test/api/cents/webhook", {
    method: "POST",
    headers: { "X-Cents-Test": secret },
    body: JSON.stringify(body),
  });

async function deliver(order: Record<string, unknown>, event = "order_updated") {
  const response = await POST(request({ ...fixture, event, order: { ...fixture.order, ...order } }));
  expect(response.status).toBe(200);
}

const snapshots = async () => (await pool.query("select * from cents_orders order by store_id")).rows;
const receipts = async () => (await pool.query("select * from cents_raw_events order by id")).rows;

beforeAll(() => {
  vi.stubEnv("CENTS_WEBHOOK_HEADER_NAME", "X-Cents-Test");
  vi.stubEnv("CENTS_WEBHOOK_HEADER_SECRET", secret);
  vi.stubEnv("CENTS_STORE_ALLOWLIST", '{"soho":101,"east_village":102}');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

test.each([
  ["2026-12-25", "2026-12-25T20:00:00.000Z"],
  ["2026-07-04", "2026-07-04T16:00:00.000Z"],
] as const)("date-only due date %s stays on that America/New_York calendar day", async (dueDate, nowIso) => {
  await deliver({ dueDate, updatedAt: "2026-11-16T14:02:00.000Z" }, fixture.event);
  const [order] = await snapshots();
  const dueAt = order.due_at as Date;
  const now = new Date(nowIso);
  expect(nyDay.format(dueAt)).toBe(dueDate);
  expect(dueLabel("en", dueAt, now)).toBe("Due today");
  expect(isOverdue(dueAt.toISOString(), now)).toBe(false);
  const previousAfternoon = dueDate === "2026-12-25" ? "2026-12-24T20:00:00.000Z" : "2026-07-03T20:00:00.000Z";
  expect(sortEligible(
    [{ orderNumber: "dated", dueAt: dueAt.toISOString() }, { orderNumber: "yesterday", dueAt: previousAfternoon }],
    null,
    now,
  ).map(row => row.orderNumber)).toEqual(["yesterday", "dated"]);
});

test("a real timestamp due date keeps its instant", async () => {
  await deliver({ dueDate: "2026-11-18T00:00:00.000Z" }, fixture.event);
  expect((await snapshots())[0].due_at).toEqual(new Date("2026-11-18T00:00:00.000Z"));
});

test.each(["2026-02-30", "2025-02-29", "2026-04-31", "2/30/2026"])(
  "invalid due date %s is rejected instead of rolling over",
  async dueDate => {
    await deliver({ dueDate }, fixture.event);
    const [order] = await snapshots();
    expect(order.due_at).toBeNull();
    expect(order.due_at).not.toEqual(new Date("2026-03-02T00:00:00.000Z"));
  },
);

test("a leap day due date is accepted", async () => {
  await deliver({ dueDate: "2024-02-29" }, fixture.event);
  expect(nyDay.format((await snapshots())[0].due_at as Date)).toBe("2024-02-29");
});

test("a status-only webhook keeps the stored due date", async () => {
  await deliver({ dueDate: "2026-12-25" }, fixture.event);
  const stored = (await snapshots())[0].due_at as Date;
  expect(stored).toBeTruthy();
  const { dueDate: omittedDueDate, ...order } = fixture.order;
  expect(omittedDueDate).toBeTruthy();
  const response = await POST(request({
    event: "order_updated",
    order: { ...order, status: "IN_PROGRESS", updatedAt: "2026-11-17T00:00:00.000002Z" },
  }));
  expect(response.status).toBe(200);
  expect(await snapshots()).toMatchObject([{ status: "IN_PROGRESS", due_at: stored }]);
});

test("a later webhook still updates dueAt when a valid due date is provided", async () => {
  await deliver({ dueDate: "2026-12-25" }, fixture.event);
  await deliver({ dueDate: "2026-12-26", status: "IN_PROGRESS", updatedAt: "2026-11-17T00:00:00.000002Z" });
  expect(nyDay.format((await snapshots())[0].due_at as Date)).toBe("2026-12-26");
});

test("replaying an unknown_store receipt after the store is mapped ingests the order", async () => {
  vi.stubEnv("CENTS_STORE_ALLOWLIST", "{}");
  try {
    expect((await POST(request(fixture))).status).toBe(200);
    expect(await snapshots()).toEqual([]);
    expect(await receipts()).toMatchObject([{ needs_review: true, review_reason: "unknown_store" }]);
  } finally {
    vi.stubEnv("CENTS_STORE_ALLOWLIST", '{"soho":101,"east_village":102}');
  }

  expect((await POST(request(fixture))).status).toBe(200);
  const stored = await receipts();
  expect(stored).toHaveLength(2);
  expect(stored[1]).toMatchObject({ duplicate_of: null, needs_review: false, review_reason: null });
  expect(await snapshots()).toMatchObject([{ store_id: "soho", order_number: "00314", status: "SUBMITTED" }]);

  expect((await POST(request(fixture))).status).toBe(200);
  const replayed = await receipts();
  expect(replayed).toHaveLength(3);
  expect(replayed[2].duplicate_of).toBe(stored[1].id);
  expect(await snapshots()).toHaveLength(1);
});
