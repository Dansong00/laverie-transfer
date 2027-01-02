import type { NextRequest } from "next/server";
import { readSession, sessionCookie } from "../../staff/session";
import { sameOriginJsonRejection } from "./same-origin-json";

// The app does not cap order count. Contents-correction reasons and planned
// removal notes are also uncapped in the parser; step-back reasons stop at
// 1000 characters. 2 MiB covers a 1,000-order create, edit, processing
// selection, or contents correction whose reasons are 1,000 characters, and
// stays below the platform request cap so an oversized body can be refused.
export const authenticatedJsonByteLimit = 2 * 1024 * 1024;

export type AuthenticatedJson =
  | { ok: true; input: unknown }
  | { ok: false; reason: "cross-site" | "not-json" | "sign-in" | "too-large" | "invalid-json" };

async function readBodyWithinLimit(request: Request, limit: number) {
  const declared = request.headers.get("content-length");
  if (declared !== null && declared !== "") {
    const length = Number(declared);
    if (Number.isInteger(length) && length > limit) return null;
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function readAuthenticatedJson(request: NextRequest): Promise<AuthenticatedJson> {
  const rejection = sameOriginJsonRejection(request);
  if (rejection) return { ok: false, reason: rejection };
  if (!await readSession(request.cookies.get(sessionCookie)?.value)) {
    return { ok: false, reason: "sign-in" };
  }
  const text = await readBodyWithinLimit(request, authenticatedJsonByteLimit);
  if (text === null) return { ok: false, reason: "too-large" };
  try {
    return { ok: true, input: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
}
