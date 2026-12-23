import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config";
import { CITY_COORDS, DietType } from "../shared/constants";
import { normalizeAllergens } from "../shared/guardrails";
import type { UserProfile } from "../shared/types";
import { getDb } from "./db/database";

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

export interface EvalProfileClaim {
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
}

export function signToken(
  userId: string,
  expiresInSeconds = 60 * 60 * 24 * 7,
  evalProfile?: EvalProfileClaim
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: userId,
      iat: now,
      exp: now + expiresInSeconds,
      ...(evalProfile ? { evalProfile } : {}),
    })
  );
  const signature = crypto
    .createHmac("sha256", config.jwtSecret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

export function verifyToken(token: string): { sub: string; evalProfile?: EvalProfileClaim } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const expected = crypto
      .createHmac("sha256", config.jwtSecret)
      .update(`${header}.${payload}`)
      .digest("base64url");
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload)) as {
      sub?: string;
      exp?: number;
      evalProfile?: EvalProfileClaim;
    };
    if (!decoded.sub) return null;
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return { sub: decoded.sub, evalProfile: decoded.evalProfile };
  } catch {
    return null;
  }
}

export function ensureEvalUserFromClaim(userId: string, claim: EvalProfileClaim): UserProfile {
  const existing = getUserById(userId);
  if (existing) return existing;
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT OR IGNORE INTO users
      (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval_user, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    userId,
    claim.email,
    hashPassword(crypto.randomBytes(16).toString("hex")),
    claim.name,
    claim.city,
    claim.address,
    claim.lat,
    claim.lng,
    claim.diet,
    JSON.stringify(normalizeAllergens(claim.allergens)),
    claim.budget,
    now
  );
  return getUserById(userId)!;
}

export function rowToUserProfile(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    city: String(row.city),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: String(row.diet) as DietType,
    allergens: normalizeAllergens(JSON.parse(String(row.allergens ?? "[]")) as string[]),
    budget: Number(row.budget),
    is_eval_user: Boolean(row.is_eval_user),
    created_at: String(row.created_at),
  };
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, email, name, city, address, lat, lng, diet, allergens, budget, is_eval_user, created_at FROM users WHERE id = ?"
    )
    .get(userId) as Record<string, unknown> | undefined;
  return row ? rowToUserProfile(row) : null;
}

export function createUser(input: {
  email: string;
  password: string;
  name: string;
  city: string;
  address?: string;
  diet: DietType;
  allergens?: string[];
  budget?: number;
  isEvalUser?: boolean;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const cityEntry =
    CITY_COORDS[
      Object.keys(CITY_COORDS).find((c) => c.toLowerCase() === input.city.toLowerCase()) ??
        "Bengaluru"
    ];
  const canonicalCity =
    Object.keys(CITY_COORDS).find((c) => c.toLowerCase() === input.city.toLowerCase()) ??
    input.city;
  const id = `${input.isEvalUser ? "eval" : "usr"}_${crypto.randomBytes(8).toString("hex")}`;
  const now = new Date().toISOString();
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.round(input.budget ?? 500));
  const address = input.address?.trim() || cityEntry.defaultAddress;

  db.prepare(`
    INSERT INTO users
      (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval_user, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.email.trim().toLowerCase(),
    hashPassword(input.password),
    input.name.trim(),
    canonicalCity,
    address,
    cityEntry.lat,
    cityEntry.lng,
    input.diet,
    JSON.stringify(allergens),
    budget,
    input.isEvalUser ? 1 : 0,
    now
  );

  const user = getUserById(id)!;
  const token = signToken(
    id,
    60 * 60 * 24 * 7,
    input.isEvalUser
      ? {
          email: user.email,
          name: user.name,
          city: user.city,
          address: user.address,
          lat: user.lat,
          lng: user.lng,
          diet: user.diet,
          allergens: user.allergens,
          budget: user.budget,
        }
      : undefined
  );
  return { user, token };
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim();
  }
  const queryToken = req.query.token;
  if (typeof queryToken === "string" && queryToken.trim()) {
    return queryToken.trim();
  }
  return null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: "Missing Bearer token in Authorization header." });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: "Invalid or expired Bearer token." });
    return;
  }
  const user =
    getUserById(payload.sub) ??
    (payload.evalProfile ? ensureEvalUserFromClaim(payload.sub, payload.evalProfile) : null);
  if (!user) {
    res.status(401).json({ error: "User not found for token." });
    return;
  }
  req.user = user;
  next();
}
