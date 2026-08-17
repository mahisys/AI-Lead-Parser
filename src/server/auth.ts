import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { promisify } from "node:util";

import type { NextFunction, Request, Response } from "express";

import { config } from "./config.js";

// promisify resolves to the 3-argument overload, which drops the tuning options.
const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

/**
 * scrypt is deliberately slow and memory-hard, so a leaked hash list is
 * expensive to attack offline. N=32768 costs roughly 100ms per verify here —
 * unnoticeable on a login, punishing at scale.
 */
// N=32768, r=8 needs 128*N*r = 32 MiB, which is exactly Node's default maxmem
// ceiling — leaving maxmem unset makes every hash throw
// ERR_CRYPTO_INVALID_SCRYPT_PARAMS, so raise it explicitly.
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 } as const;
const COOKIE_NAME = "lp_session";

export interface User {
  username: string;
  salt: Buffer;
  hash: Buffer;
}

/* -------------------------------------------------------------------------- */
/* User registry                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Accounts come from AUTH_USERS as `username:saltHex:hashHex` entries separated
 * by commas or newlines. Fixed set, defined server-side, no signup and no
 * database — but hashes rather than passwords, so the config can leak without
 * handing over an account. Generate entries with `npm run add-user`.
 */
export function parseUsers(raw: string): User[] {
  const users: User[] = [];

  for (const entry of raw.split(/[,\n]/)) {
    const trimmed = entry.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const parts = trimmed.split(":");
    if (parts.length !== 3) {
      throw new Error(`Malformed AUTH_USERS entry (expected user:salt:hash): ${redact(trimmed)}`);
    }

    const [username, saltHex, hashHex] = parts;
    if (!username || !/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) {
      throw new Error(`Malformed AUTH_USERS entry for "${username}" — salt and hash must be hex.`);
    }

    if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error(`Duplicate user in AUTH_USERS: ${username}`);
    }

    users.push({
      username,
      salt: Buffer.from(saltHex, "hex"),
      hash: Buffer.from(hashHex, "hex"),
    });
  }

  return users;
}

function redact(entry: string): string {
  return entry.split(":")[0] + ":…";
}

export async function hashPassword(
  password: string,
  salt: Buffer = randomBytes(32),
): Promise<{ salt: Buffer; hash: Buffer }> {
  const hash = await scrypt(password.normalize("NFKC"), salt, SCRYPT.keylen, SCRYPT);
  return { salt, hash };
}

const users = parseUsers(config.authUsers);

/** A throwaway salt used to spend the same time on unknown usernames as on real ones. */
const DECOY_SALT = randomBytes(32);

/**
 * Verifies a credential pair. Unknown usernames still run a full scrypt against
 * a decoy salt, so response time cannot be used to enumerate valid accounts,
 * and the comparison is constant-time.
 */
export async function verifyCredentials(username: string, password: string): Promise<User | null> {
  const user = users.find((u) => u.username.toLowerCase() === username.trim().toLowerCase());
  const salt = user ? user.salt : DECOY_SALT;

  const { hash } = await hashPassword(password, salt);

  if (!user) return null;
  if (hash.length !== user.hash.length) return null;
  return timingSafeEqual(hash, user.hash) ? user : null;
}

export function userCount(): number {
  return users.length;
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                   */
/* -------------------------------------------------------------------------- */

interface Session {
  username: string;
  createdAt: number;
  lastSeenAt: number;
}

const sessions = new Map<string, Session>();

function createSession(username: string): string {
  // 32 bytes from the CSPRNG — not guessable, and not derived from anything.
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  sessions.set(token, { username, createdAt: now, lastSeenAt: now });
  return token;
}

function readSession(token: string): Session | null {
  const session = sessions.get(token);
  if (!session) return null;

  const now = Date.now();
  const expired =
    now - session.createdAt > config.sessionTtlHours * 3_600_000 ||
    now - session.lastSeenAt > config.sessionIdleHours * 3_600_000;

  if (expired) {
    sessions.delete(token);
    return null;
  }

  session.lastSeenAt = now;
  return session;
}

function destroySession(token: string): void {
  sessions.delete(token);
}

/** Drops every session for a user — used when the same account logs in elsewhere is not wanted. */
export function destroySessionsFor(username: string): void {
  for (const [token, session] of sessions) {
    if (session.username === username) sessions.delete(token);
  }
}

setInterval(() => {
  for (const token of sessions.keys()) readSession(token);
}, 600_000).unref();

/* -------------------------------------------------------------------------- */
/* Brute-force throttling                                                     */
/* -------------------------------------------------------------------------- */

interface Attempts {
  failures: number;
  lockedUntil: number;
  updatedAt: number;
}

const attempts = new Map<string, Attempts>();
const MAX_ATTEMPT_KEYS = 10_000;

/**
 * Failures are counted per IP *and* per username, so one attacker cannot burn
 * through accounts from a single address, and a distributed attack still cannot
 * grind one account. Lockout grows exponentially past the threshold.
 */
function lockoutMs(failures: number): number {
  if (failures < config.maxLoginFailures) return 0;
  const over = failures - config.maxLoginFailures;
  return Math.min(2 ** over * 1000, 15 * 60_000);
}

export function attemptLockRemaining(keys: string[]): number {
  const now = Date.now();
  let longest = 0;
  for (const key of keys) {
    const entry = attempts.get(key);
    if (entry && entry.lockedUntil > now) {
      longest = Math.max(longest, entry.lockedUntil - now);
    }
  }
  return longest;
}

export function recordFailure(keys: string[]): void {
  const now = Date.now();
  evictStaleAttempts(now);

  for (const key of keys) {
    const entry = attempts.get(key) ?? { failures: 0, lockedUntil: 0, updatedAt: now };
    entry.failures += 1;
    entry.updatedAt = now;
    entry.lockedUntil = now + lockoutMs(entry.failures);
    attempts.set(key, entry);
  }
}

export function clearFailures(keys: string[]): void {
  for (const key of keys) attempts.delete(key);
}

/** Keeps the map bounded so a flood of unique usernames cannot exhaust memory. */
function evictStaleAttempts(now: number): void {
  if (attempts.size < MAX_ATTEMPT_KEYS) return;
  for (const [key, entry] of attempts) {
    if (entry.lockedUntil < now && now - entry.updatedAt > 3_600_000) attempts.delete(key);
  }
  if (attempts.size >= MAX_ATTEMPT_KEYS) {
    // Still full: drop the oldest half rather than refuse to track new attempts.
    const sorted = [...attempts.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    for (const [key] of sorted.slice(0, Math.floor(sorted.length / 2))) attempts.delete(key);
  }
}

export function clientKey(req: Request): string {
  return `ip:${req.ip ?? "unknown"}`;
}

export function userKey(username: string): string {
  return `user:${username.trim().toLowerCase()}`;
}

/* -------------------------------------------------------------------------- */
/* Cookies                                                                    */
/* -------------------------------------------------------------------------- */

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;

  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true, // unreadable from JavaScript, so XSS cannot lift the session
    sameSite: "strict", // the browser never sends it on a cross-site request
    secure: config.isProduction, // HTTPS only once deployed
    path: "/",
    maxAge: config.sessionTtlHours * 3_600_000,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: "strict",
    secure: config.isProduction,
    path: "/",
  });
}

/* -------------------------------------------------------------------------- */
/* Middleware and handlers                                                    */
/* -------------------------------------------------------------------------- */

declare module "express-serve-static-core" {
  interface Request {
    username?: string;
  }
}

/** Rejects anything without a live session. Applied to every API route but login. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = readCookie(req, COOKIE_NAME);
  const session = token ? readSession(token) : null;

  if (!session) {
    if (token) clearSessionCookie(res);
    res.status(401).json({ error: "Not signed in." });
    return;
  }

  req.username = session.username;
  next();
}

/**
 * Defence in depth behind SameSite=Strict: a state-changing request whose
 * Origin does not match this host is refused outright.
 */
export function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (!origin) {
    next(); // same-origin fetches and curl omit it; SameSite still guards the cookie
    return;
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    res.status(403).json({ error: "Bad origin." });
    return;
  }

  if (originHost !== req.headers.host) {
    res.status(403).json({ error: "Cross-origin requests are not allowed." });
    return;
  }
  next();
}

export async function handleLogin(req: Request, res: Response): Promise<void> {
  const body = req.body as { username?: unknown; password?: unknown };
  const username = typeof body.username === "string" ? body.username : "";
  const password = typeof body.password === "string" ? body.password : "";

  const keys = [clientKey(req), userKey(username)];

  const locked = attemptLockRemaining(keys);
  if (locked > 0) {
    // Count the blocked probe as a failure too. Without this the counter
    // freezes at the threshold, the lockout never grows past its first step,
    // and an attacker can simply retry once per second forever. No password
    // check runs here, so this costs an attacker time without costing us any.
    recordFailure(keys);
    const remaining = attemptLockRemaining(keys);
    res.status(429).json({
      error: `Too many failed attempts. Try again in ${Math.ceil(remaining / 1000)}s.`,
    });
    return;
  }

  if (!username || !password) {
    recordFailure(keys);
    res.status(401).json({ error: "Incorrect username or password." });
    return;
  }

  const user = await verifyCredentials(username, password);

  if (!user) {
    recordFailure(keys);
    console.warn(`[auth] failed login for "${username}" from ${req.ip}`);
    // Deliberately identical whether the user exists or the password is wrong.
    res.status(401).json({ error: "Incorrect username or password." });
    return;
  }

  clearFailures(keys);
  setSessionCookie(res, createSession(user.username));
  console.log(`[auth] ${user.username} signed in from ${req.ip}`);
  res.json({ username: user.username });
}

export function handleLogout(req: Request, res: Response): void {
  const token = readCookie(req, COOKIE_NAME);
  if (token) destroySession(token);
  clearSessionCookie(res);
  res.json({ ok: true });
}

export function handleMe(req: Request, res: Response): void {
  const token = readCookie(req, COOKIE_NAME);
  const session = token ? readSession(token) : null;

  if (!session) {
    res.status(401).json({ error: "Not signed in." });
    return;
  }
  res.json({ username: session.username });
}
