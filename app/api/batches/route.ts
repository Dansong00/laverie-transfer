import type { NextRequest } from "next/server";
import { sessionCookie } from "../../../staff/session";
import { BatchError } from "../../../transfer/commands";
import { saveBatch } from "../../../transfer/planned";
import { readAuthenticatedJson } from "../authenticated-json";

export async function POST(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const body = await readAuthenticatedJson(request);
    if (!body.ok) {
      if (body.reason === "cross-site") throw new BatchError(403, "BATCH_SAME_ORIGIN_REQUIRED");
      if (body.reason === "not-json") throw new BatchError(415, "BATCH_JSON_REQUIRED");
      if (body.reason === "sign-in") throw new BatchError(401, "BATCH_SIGN_IN_REQUIRED");
      if (body.reason === "too-large") throw new BatchError(413, "BATCH_BODY_TOO_LARGE");
      throw new BatchError(400, "BATCH_INVALID_JSON");
    }
    const outcome = await saveBatch(
      request.cookies.get(sessionCookie)?.value,
      body.input,
      request.nextUrl.searchParams.get("check") === "1",
    );
    if (!outcome) return Response.json({ pending: true }, { status: 202, headers });
    return Response.json(outcome, { status: outcome.ok ? 200 : outcome.status, headers });
  } catch (error) {
    const failure = error instanceof BatchError ? error : new BatchError(503, "BATCH_UNAVAILABLE");
    if (failure !== error) console.error("Batch planning transaction failed");
    return Response.json(failure.payload(), { status: failure.status, headers });
  }
}
