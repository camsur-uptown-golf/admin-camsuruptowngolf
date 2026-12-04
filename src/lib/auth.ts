import type { DocumentData } from "firebase-admin/firestore";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { db } from "./db.ts";
import type { Admin } from "./types.ts";

/**
 * Mga admin account at session ng admin dashboard.
 *
 * Hiwalay sa mga miyembro (sariling `admins` collection sa Firestore), kaya
 * hindi kailanman makakapag-login sa admin ang isang miyembro.
 *
 * Kapareho ng members-db ang paraan: scrypt na may sariling salt ang bawat
 * password, at SHA-256 lang ng session token ang nasa database.
 *
 *   admins/{id}                 id, username, username_lower, name,
 *                               password_hash, created_at, last_login_at
 *   admin_sessions/{token_hash} admin_id, created_at, expires_at
 *
 * Walang UNIQUE sa Firestore: sa loob ng transaction sinusuri ang
 * `username_lower` bago gumawa, kaya hindi makakalusot ang dalawang sabay.
 *
 * NAKALIMUTAN ANG PASSWORD:  npm run reset-password
 */

export { SESSION_COOKIE } from "./session-cookie.ts";
/* Isang araw ng trabaho — mas maikli kaysa sa miyembro dahil mas sensitibo
   ang nakikita rito (pangalan, email at numero ng lahat ng bisita). */
export const SESSION_HOURS = 12;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

type AdminRow = {
  id: number;
  username: string;
  name: string;
  password_hash: string;
  created_at: string;
  last_login_at: string | null;
};

const admins = () => db().collection("admins");
const sessions = () => db().collection("admin_sessions");

const toRow = (data: DocumentData): AdminRow => ({
  id: Number(data.id),
  username: String(data.username),
  name: String(data.name),
  password_hash: String(data.password_hash),
  created_at: String(data.created_at),
  last_login_at: data.last_login_at === null || data.last_login_at === undefined ? null : String(data.last_login_at),
});

async function findByUsername(username: string): Promise<AdminRow | undefined> {
  const snap = await admins().where("username_lower", "==", username.toLowerCase()).limit(1).get();
  return snap.empty ? undefined : toRow(snap.docs[0].data());
}

/* ---------- Password ---------- */

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), hash.toString("base64")].join("$");
}

function verifyPassword(password: string, stored: string): boolean {
  const [scheme, n, r, p, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = scryptSync(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/* Kinukumpara kapag walang ganoong username, para pareho ang tagal ng sagot. */
let dummyHash: string | undefined;

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < 10 || password.length > 200) {
    return "Use at least 10 characters.";
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use both letters and numbers.";
  return null;
}

/* ---------- Admins ---------- */

const toAdmin = (row: AdminRow): Admin => ({ id: row.id, username: row.username, name: row.name, lastLoginAt: row.last_login_at });

export async function adminCount(): Promise<number> {
  return (await admins().count().get()).data().count;
}

/**
 * `null` kapag may account na ang username. Sa `firstOnly`, `null` din kapag
 * may admin na — iisang transaction, kaya hindi makakalusot ang dalawang sabay
 * na setup.
 */
export async function createAdmin(
  { username, name, password }: { username: string; name: string; password: string },
  { firstOnly = false } = {},
): Promise<Admin | null> {
  const passwordHash = hashPassword(password);
  const counter = db().collection("_counters").doc("admins");
  return db().runTransaction(async (tx) => {
    /* Lahat ng pagbasa muna, bago ang anumang pagsulat (patakaran ng Firestore). */
    const [taken, any, count] = await Promise.all([
      tx.get(admins().where("username_lower", "==", username.toLowerCase()).limit(1)),
      firstOnly ? tx.get(admins().limit(1)) : Promise.resolve(null),
      tx.get(counter),
    ]);
    if (!taken.empty || (any && !any.empty)) return null;
    const id = Number(count.get("value") ?? 0) + 1;
    tx.set(counter, { value: id });
    tx.create(admins().doc(String(id)), {
      id,
      username,
      username_lower: username.toLowerCase(),
      name,
      password_hash: passwordHash,
      created_at: new Date().toISOString(),
      last_login_at: null,
    });
    return { id, username, name, lastLoginAt: null };
  });
}

/** Bagong password at tanggal lahat ng session. `false` kapag walang ganoong username. */
export async function setAdminPassword(username: string, password: string): Promise<boolean> {
  const row = await findByUsername(username);
  if (!row) return false;
  const batch = db().batch();
  batch.update(admins().doc(String(row.id)), { password_hash: hashPassword(password) });
  const own = await sessions().where("admin_id", "==", row.id).get();
  for (const doc of own.docs) batch.delete(doc.ref);
  await batch.commit();
  return true;
}

export async function listAdmins(): Promise<Admin[]> {
  const snap = await admins().orderBy("id").get();
  return snap.docs.map((doc) => toAdmin(toRow(doc.data())));
}

export async function authenticate(username: string, password: string): Promise<Admin | null> {
  const row = await findByUsername(username);
  if (!row) {
    verifyPassword(password, (dummyHash ??= hashPassword(randomBytes(16).toString("hex"))));
    return null;
  }
  if (!verifyPassword(password, row.password_hash)) return null;
  await admins().doc(String(row.id)).update({ last_login_at: new Date().toISOString() });
  /* Ang naunang pag-login ang ipinapakita ("Last sign-in"), hindi ang ngayon. */
  return toAdmin(row);
}

/* ---------- Sessions ---------- */

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export async function createSession(adminId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_HOURS * 3_600_000);
  const batch = db().batch();
  /* Linis ng mga lumang session (hanggang 100 bawat pag-login). */
  const expired = await sessions().where("expires_at", "<", now.toISOString()).limit(100).get();
  for (const doc of expired.docs) batch.delete(doc.ref);
  batch.set(sessions().doc(sha256(token)), {
    admin_id: adminId,
    created_at: now.toISOString(),
    expires_at: expiresAt.toISOString(),
  });
  await batch.commit();
  return token;
}

export async function adminFromSession(token: string | undefined): Promise<Admin | null> {
  if (!token) return null;
  const session = await sessions().doc(sha256(token)).get();
  if (!session.exists || String(session.get("expires_at")) <= new Date().toISOString()) return null;
  const admin = await admins().doc(String(session.get("admin_id"))).get();
  return admin.exists ? toAdmin(toRow(admin.data()!)) : null;
}

export async function deleteSession(token: string | undefined): Promise<void> {
  if (token) await sessions().doc(sha256(token)).delete();
}

/* ---------- Limit sa maling pag-login ---------- */

/* Sa memorya lang. Sa Vercel, bawat instance ay may sariling bilang — mas
   maluwag nang kaunti, pero mahaba (10+) at scrypt ang password. */
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;
const failureCache = globalThis as unknown as { __adminFailures?: Map<string, { count: number; first: number }> };
const failures = (failureCache.__adminFailures ??= new Map());

export function isLockedOut(key: string): boolean {
  const entry = failures.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

export function recordFailure(key: string): void {
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) failures.set(key, { count: 1, first: Date.now() });
  else entry.count += 1;
}

export function clearFailures(key: string): void {
  failures.delete(key);
}
