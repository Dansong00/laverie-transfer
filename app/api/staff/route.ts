import type { NextRequest } from "next/server";
import { DirectoryError, listStaff, saveStaffChange } from "../../../staff/directory";
import { sessionCookie } from "../../../staff/session";
import { readAuthenticatedJson } from "../authenticated-json";

async function respond(run: () => Promise<unknown>) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    return Response.json(await run(), { headers });
  } catch (error) {
    const failure = error instanceof DirectoryError ? error : new DirectoryError(503, "DIRECTORY_UNAVAILABLE");
    if (failure !== error) console.error("Staff directory request failed");
    return Response.json({ error: failure.code, message: failure.message }, { status: failure.status, headers });
  }
}

export function GET(request: NextRequest) {
  return respond(() => listStaff(request.cookies.get(sessionCookie)?.value));
}

export async function POST(request: NextRequest) {
  return respond(async () => {
    const body = await readAuthenticatedJson(request);
    if (!body.ok) {
      if (body.reason === "cross-site") throw new DirectoryError(403, "DIRECTORY_SAME_ORIGIN_REQUIRED");
      if (body.reason === "not-json") throw new DirectoryError(415, "DIRECTORY_JSON_REQUIRED");
      if (body.reason === "sign-in") throw new DirectoryError(401, "DIRECTORY_SIGN_IN_REQUIRED");
      if (body.reason === "too-large") throw new DirectoryError(413, "DIRECTORY_BODY_TOO_LARGE");
      throw new DirectoryError(400, "DIRECTORY_INVALID_JSON");
    }
    return saveStaffChange(request.cookies.get(sessionCookie)?.value, body.input);
  });
}
