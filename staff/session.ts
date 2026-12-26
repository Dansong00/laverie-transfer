import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { sessions, staff } from "../db/schema";
import { setting } from "./settings";
import { matches, sign } from "./signature";

export const sessionCookie = "laverie_session";
const sessionTouchInterval = sql`interval '10 minutes'`;

export function sessionToken(id: string) {
  return id + "." + sign("session:" + id);
}

function sessionId(token: string | undefined) {
  const parts = token?.match(/^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.([0-9a-f]{64})$/);
  if (!parts || !matches(parts[2], sign("session:" + parts[1]))) return null;
  return parts[1];
}

export function hasValidSessionToken(token: string | undefined) {
  return sessionId(token) !== null;
}

type SessionDb = Pick<ReturnType<typeof getDb>, "select" | "update">;

export async function getProfile(token: string | undefined, db?: SessionDb) {
  const id = sessionId(token);
  if (!id) return null;
  const idleDays = Math.min(7, setting("SESSION_IDLE_DAYS", 7));
  const conn = db ?? getDb();
  const valid = and(
    eq(sessions.id, id), eq(sessions.staffId, staff.id), eq(staff.active, true),
    isNull(staff.disabledAt), isNull(sessions.revokedAt), gt(sessions.expiresAt, sql`now()`),
    gt(sessions.lastUsedAt, sql`now() - ${idleDays} * interval '1 day'`),
  );
  const [actor] = await conn.select({
    staffId: staff.id, name: staff.name, role: staff.role,
    phone: sql<string | null>`case when ${staff.role} = 'admin' then ${staff.phone} end`,
    stale: sql<boolean>`${sessions.lastUsedAt} <= now() - ${sessionTouchInterval}`,
  }).from(sessions).innerJoin(staff, eq(sessions.staffId, staff.id)).where(valid);
  if (!actor) return null;
  if (actor.stale) {
    await conn.update(sessions).set({ lastUsedAt: sql`now()` }).where(and(
      eq(sessions.id, id),
      sql`${sessions.lastUsedAt} <= now() - ${sessionTouchInterval}`,
    ));
  }
  return { staffId: actor.staffId, name: actor.name, role: actor.role, phone: actor.phone };
}

export async function readSession(token: string | undefined) {
  const profile = await getProfile(token);
  if (!profile) return null;
  return { staffId: profile.staffId, name: profile.name, role: profile.role };
}

export async function revokeSession(token: string | undefined) {
  const id = sessionId(token);
  if (id) await getDb().update(sessions).set({ revokedAt: sql`now()` }).where(eq(sessions.id, id));
}
