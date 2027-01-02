import { NextRequest } from "next/server";
import { afterEach, expect, test, vi } from "vitest";
import {
  authenticatedJsonByteLimit,
  readAuthenticatedJson,
} from "../app/api/authenticated-json";
import * as session from "../staff/session";
import { correctionReasonLimit, parseBatchCommand } from "../transfer/commands";

const proofOrderCount = 1000;
const proofTicketWidth = 36;
const operationId = "11111111-1111-4111-8111-111111111111";

afterEach(() => {
  vi.restoreAllMocks();
});

function jsonRequest(body: BodyInit, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/batches", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      ...headers,
    },
    body,
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

function signIn() {
  vi.spyOn(session, "readSession").mockResolvedValue({
    staffId: "11111111-1111-4111-8111-111111111111",
    name: "Test",
    role: "staff",
  });
}

test("an invalid session is rejected before the body is read", async () => {
  vi.spyOn(session, "readSession").mockResolvedValue(null);
  const request = jsonRequest("{}");
  const reader = vi.spyOn(request.body!, "getReader");
  expect(await readAuthenticatedJson(request)).toEqual({ ok: false, reason: "sign-in" });
  expect(request.bodyUsed).toBe(false);
  expect(reader).not.toHaveBeenCalled();
});

test("a declared body above the byte limit is rejected without reading the stream", async () => {
  signIn();
  const request = jsonRequest("{}", {
    "content-length": String(authenticatedJsonByteLimit + 1),
  });
  const reader = vi.spyOn(request.body!, "getReader");
  expect(await readAuthenticatedJson(request)).toEqual({ ok: false, reason: "too-large" });
  expect(request.bodyUsed).toBe(false);
  expect(reader).not.toHaveBeenCalled();
});

test("a streamed body above the byte limit is rejected before it is fully buffered", async () => {
  signIn();
  const chunk = new Uint8Array(64 * 1024);
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      pulls += 1;
      controller.enqueue(chunk);
      if (pulls > 64) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  expect(await readAuthenticatedJson(jsonRequest(body))).toEqual({ ok: false, reason: "too-large" });
  expect(pulls).toBeLessThan(64);
  expect(pulls * chunk.byteLength).toBeGreaterThan(authenticatedJsonByteLimit);
  expect(cancelled).toBe(true);
});

function tickets(count: number) {
  return Array.from({ length: count }, (_, index) => String(index + 1).padStart(proofTicketWidth, "0"));
}

test("the largest realistic batch payloads fit under the authenticated JSON cap", async () => {
  signIn();
  const orders = tickets(proofOrderCount);
  const reason = "r".repeat(correctionReasonLimit);
  const payloads = [
    { operationId, kind: "createBatch", origin: "east_village", add: orders },
    {
      operationId,
      kind: "updateBatch",
      origin: "east_village",
      batchId: "EV-B999",
      expectedVersion: 12,
      add: orders.slice(0, 500),
      remove: orders.slice(500).map((orderNumber) => ({ orderNumber, note: reason })),
    },
    {
      operationId,
      kind: "runAction",
      action: "startProcessing",
      origin: "east_village",
      store: "east_village",
      batchId: "EV-B999",
      expectedVersion: 12,
      orderKeys: orders.map((orderNumber) => ({ storeId: "east_village", orderNumber })),
    },
    {
      operationId,
      kind: "correctSentMembership",
      origin: "east_village",
      batchId: "EV-B999",
      expectedVersion: 12,
      remove: orders.map((orderNumber) => ({
        orderKey: { storeId: "east_village", orderNumber },
        reason,
      })),
    },
  ];
  for (const payload of payloads) {
    expect(() => parseBatchCommand(payload)).not.toThrow();
    const body = JSON.stringify(payload);
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(authenticatedJsonByteLimit);
    expect(await readAuthenticatedJson(jsonRequest(body))).toEqual({ ok: true, input: payload });
  }
});

test("a signed-in request within the limit returns the parsed JSON", async () => {
  signIn();
  expect(await readAuthenticatedJson(jsonRequest('{"kind":"createBatch"}'))).toEqual({
    ok: true,
    input: { kind: "createBatch" },
  });
});
