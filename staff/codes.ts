import { randomUUID } from "node:crypto";
import { and, count, desc, eq, gt, gte, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { otpCodes, otpFailures, otpRequests, otpTraffic, sessions, staff } from "../db/schema";
import { getStaffLocale } from "./preferences";
import { sessionToken } from "./session";
import { normalizePhone, setting } from "./settings";
import { sign } from "./signature";
import { cancelVerification, checkVerification, startVerification } from "./verify";

type CodeRequest =
  | { kind: "invalid" }
  | { kind: "limited"; retrySeconds: number }
  | { kind: "accepted"; deliver?: () => Promise<void> };

const lockPhone = (phone: string) => sql`select pg_advisory_xact_lock(hashtextextended(${"otp:" + phone}, 0))`;
const activePhone = (phone: string) => and(eq(staff.phone, phone), eq(staff.active, true), isNull(staff.disabledAt));

const phoneFailureLimit = 10;
const failureCutoff = sql`statement_timestamp() - interval '24 hours'`;
const trafficLimits = { request: 20, verify: 60 } as const;
type AuthTransaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

// One row per client and action across all app instances. Reserve it before
// taking a phone lock so unrelated phones can finish their work concurrently.
async function reserveTraffic(action: keyof typeof trafficLimits, clientIp: string) {
  const now = sql`statement_timestamp()`;
  const expired = sql`${otpTraffic.windowStart} <= ${now} - interval '1 minute'`;
  const key = action + ":" + sign("otp-client:" + clientIp);
  const db = getDb();
  const rows = await db.insert(otpTraffic).values({ action: key, windowStart: now, attempts: 1 })
    .onConflictDoUpdate({
      target: otpTraffic.action,
      set: {
        windowStart: sql`case when ${expired} then ${now} else ${otpTraffic.windowStart} end`,
        attempts: sql`case when ${expired} then 1 else ${otpTraffic.attempts} + 1 end`,
      },
      setWhere: sql`${expired} or ${otpTraffic.attempts} < ${trafficLimits[action]}`,
    }).returning({ attempts: otpTraffic.attempts });
  if (rows[0]?.attempts === 1) {
    await db.delete(otpTraffic).where(lte(otpTraffic.windowStart, sql`${now} - interval '1 hour'`));
  }
  return rows.length > 0;
}

async function recentFailures(tx: AuthTransaction, phone: string) {
  const [row] = await tx.select({ total: count() }).from(otpFailures)
    .where(and(eq(otpFailures.phone, phone), gt(otpFailures.failedAt, failureCutoff)));
  return row.total;
}

async function pendingChallenge(tx: AuthTransaction, phone: string, staffId: string, id: string) {
  const [person] = await tx.select({ id: staff.id }).from(staff).where(activePhone(phone)).for("share");
  if (person?.id !== staffId || await recentFailures(tx, phone) >= phoneFailureLimit) return null;
  const [pending] = await tx.select({ id: otpCodes.id }).from(otpCodes).where(and(
    eq(otpCodes.id, id), isNull(otpCodes.consumedAt), isNull(otpCodes.verificationSid),
    gt(otpCodes.expiresAt, sql`clock_timestamp()`),
  ));
  return pending ?? null;
}

async function deliverVerification(phone: string, staffId: string, id: string, replacedSid?: string | null) {
  let sid: string | undefined;
  try {
    const pending = await getDb().transaction(async tx => {
      await tx.execute(lockPhone(phone));
      return pendingChallenge(tx, phone, staffId, id);
    });
    if (!pending) return;
    sid = await startVerification(phone, replacedSid);
    const attached = await getDb().transaction(async tx => {
      await tx.execute(lockPhone(phone));
      if (!await pendingChallenge(tx, phone, staffId, id)) return false;
      const updated = await tx.update(otpCodes).set({ verificationSid: sid }).where(and(
        eq(otpCodes.id, id), isNull(otpCodes.consumedAt), isNull(otpCodes.verificationSid),
      )).returning({ id: otpCodes.id });
      return updated.length > 0;
    });
    if (!attached) await cancelVerification(sid);
  } catch {
    if (sid) await cancelVerification(sid);
    // Leave the challenge without a provider reference so it cannot be redeemed.
    console.error("Staff verification delivery failed");
  }
}

export async function requestSignInCode(input: unknown, clientIp = "127.0.0.1"): Promise<CodeRequest> {
  const phone = normalizePhone(input);
  if (!phone) return { kind: "invalid" };
  if (!await reserveTraffic("request", clientIp)) return { kind: "limited", retrySeconds: 60 };
  return getDb().transaction(async tx => {
    await tx.execute(lockPhone(phone));
    const now = new Date();
    const hour = 3600000;
    const requests = await tx.select({ at: otpRequests.requestedAt }).from(otpRequests)
      .where(and(eq(otpRequests.phone, phone), gte(otpRequests.requestedAt, new Date(+now - hour))))
      .orderBy(desc(otpRequests.requestedAt));
    const limit = Math.min(5, setting("OTP_MAX_REQUESTS_PER_HOUR", 5));
    const cooldown = Math.max(30, setting("OTP_RESEND_SECONDS", 30)) * 1000;
    const nextSend = Math.max(
      requests.length ? +requests[0].at + cooldown : 0,
      requests.length >= limit ? +requests[limit - 1].at + hour : 0,
    );
    if (nextSend > +now) return { kind: "limited", retrySeconds: Math.ceil((nextSend - +now) / 1000) };
    await tx.insert(otpRequests).values({ phone, requestedAt: now });
    const [person] = await tx.select({ id: staff.id }).from(staff).where(activePhone(phone)).for("share");
    if (!person || await recentFailures(tx, phone) >= phoneFailureLimit) return { kind: "accepted" };

    const id = randomUUID();
    const ttl = Math.min(10, setting("OTP_TTL_MINUTES", 10)) * 60000;
    const [replaced] = await tx.update(otpCodes).set({ consumedAt: now })
      .where(and(eq(otpCodes.phone, phone), isNull(otpCodes.consumedAt)))
      .returning({ sid: otpCodes.verificationSid });
    await tx.insert(otpCodes).values({
      id, phone, createdAt: now, expiresAt: new Date(+now + ttl),
    });
    return { kind: "accepted", deliver: () => deliverVerification(phone, person.id, id, replaced?.sid) };
  });
}

async function refundVerificationAttempt(
  tx: AuthTransaction,
  otpId: string,
  failureId: number,
) {
  await tx.delete(otpFailures).where(eq(otpFailures.id, failureId));
  await tx.update(otpCodes).set({
    failedAttempts: sql`greatest(${otpCodes.failedAttempts} - 1, 0)`,
  }).where(eq(otpCodes.id, otpId));
}

export async function verifySignInCode(input: unknown, code: unknown, clientIp = "127.0.0.1") {
  const phone = normalizePhone(input);
  if (!phone || typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  if (!await reserveTraffic("verify", clientIp)) return null;
  const pending = await getDb().transaction(async tx => {
    await tx.execute(lockPhone(phone));
    const now = new Date();
    const [person] = await tx.select({ id: staff.id }).from(staff).where(activePhone(phone)).for("share");
    if (!person) return null;
    const failures = await recentFailures(tx, phone);
    if (failures >= phoneFailureLimit) return null;
    const [otp] = await tx.select().from(otpCodes)
      .where(and(eq(otpCodes.phone, phone), isNull(otpCodes.consumedAt)))
      .orderBy(desc(otpCodes.createdAt)).limit(1);
    if (!otp?.verificationSid || otp.expiresAt <= now || otp.failedAttempts >= Math.min(5, setting("OTP_MAX_ATTEMPTS", 5))) return null;
    await tx.update(otpCodes).set({ failedAttempts: otp.failedAttempts + 1 }).where(eq(otpCodes.id, otp.id));
    await tx.delete(otpFailures).where(and(
      eq(otpFailures.phone, phone), lte(otpFailures.failedAt, failureCutoff),
    ));
    const [failure] = await tx.insert(otpFailures).values({ phone, failedAt: sql`statement_timestamp()` })
      .returning({ id: otpFailures.id });
    return {
      staffId: person.id,
      otpId: otp.id,
      verificationSid: otp.verificationSid,
      failureId: failure.id,
    };
  });
  if (!pending) return null;
  let approved: boolean;
  try {
    approved = await checkVerification(phone, code, pending.verificationSid);
  } catch (error) {
    await getDb().transaction(async tx => {
      await tx.execute(lockPhone(phone));
      await refundVerificationAttempt(tx, pending.otpId, pending.failureId);
    });
    throw error;
  }
  const result = await getDb().transaction(async tx => {
    await tx.execute(lockPhone(phone));
    const now = new Date();
    const [person] = await tx.select({ id: staff.id }).from(staff).where(activePhone(phone)).for("share");
    const [otp] = await tx.select().from(otpCodes)
      .where(and(eq(otpCodes.phone, phone), isNull(otpCodes.consumedAt)))
      .orderBy(desc(otpCodes.createdAt)).limit(1);
    const current = Boolean(
      person && person.id === pending.staffId && otp && otp.id === pending.otpId
        && otp.verificationSid === pending.verificationSid,
    );
    if (!approved) {
      if (!current) {
        await refundVerificationAttempt(tx, pending.otpId, pending.failureId);
        return null;
      }
      return await recentFailures(tx, phone) >= phoneFailureLimit ? "locked" as const : null;
    }
    if (!current || !otp || otp.expiresAt <= now || otp.expiresAt.getTime() <= Date.now()) {
      await refundVerificationAttempt(tx, pending.otpId, pending.failureId);
      return null;
    }
    await refundVerificationAttempt(tx, pending.otpId, pending.failureId);
    const expiresAt = new Date(+now + Math.min(30, setting("SESSION_MAX_DAYS", 30)) * 86400000);
    await tx.update(otpCodes).set({ consumedAt: now }).where(eq(otpCodes.id, otp.id));
    const [session] = await tx.insert(sessions)
      .values({ staffId: person.id, createdAt: now, lastUsedAt: now, expiresAt }).returning({ id: sessions.id });
    return { token: sessionToken(session.id), expiresAt, locale: await getStaffLocale(person.id, tx) };
  });
  if (result === "locked") {
    console.warn("staff_otp_phone_locked");
    return null;
  }
  return result;
}
