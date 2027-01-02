import { NextRequest } from "next/server";
import { afterEach, expect, test, vi } from "vitest";
import { authenticatedJsonByteLimit } from "../app/api/authenticated-json";
import { GET, POST } from "../app/api/staff/route";
import * as directory from "../staff/directory";
import * as session from "../staff/session";

const url = "http://localhost/api/staff";

afterEach(() => {
  vi.restoreAllMocks();
});

function signIn() {
  vi.spyOn(session, "readSession").mockResolvedValue({
    staffId: "11111111-1111-4111-8111-111111111111",
    name: "Casey",
    role: "admin",
  });
}

test.each([
  ["cross-site", "application/json", "{}", 403, "DIRECTORY_SAME_ORIGIN_REQUIRED", "Same-origin request required."],
  ["same-origin", "text/plain", "{}", 415, "DIRECTORY_JSON_REQUIRED", "Send a JSON staff change."],
  ["same-origin", "application/json", "{", 401, "DIRECTORY_SIGN_IN_REQUIRED", "Sign in required."],
  ["same-origin", "application/json", "{}", 401, "DIRECTORY_SIGN_IN_REQUIRED", "Sign in required."],
] as const)("POST returns %s %s %s as %i %s", async (site, contentType, body, status, error, message) => {
  const response = await POST(new NextRequest(url, {
    method: "POST",
    headers: { "sec-fetch-site": site, "content-type": contentType },
    body,
  }));
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ error, message });
});

test("invalid JSON from a signed-in admin returns 400", async () => {
  signIn();
  const response = await POST(new NextRequest(url, {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: "{",
  }));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "DIRECTORY_INVALID_JSON", message: "Invalid JSON." });
});

test("an oversized signed-in staff body returns 413", async () => {
  signIn();
  const response = await POST(new NextRequest(url, {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: "x".repeat(authenticatedJsonByteLimit + 1),
  }));
  expect(response.status).toBe(413);
  expect(await response.json()).toEqual({
    error: "DIRECTORY_BODY_TOO_LARGE",
    message: "This staff change is too large. Shorten the change and try again.",
  });
});

test("unexpected directory errors return a generic code and English fallback", async () => {
  const list = vi.spyOn(directory, "listStaff").mockRejectedValueOnce(new Error("internal detail"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "DIRECTORY_UNAVAILABLE", message: "The directory is unavailable." });
  } finally {
    list.mockRestore();
    log.mockRestore();
  }
});
