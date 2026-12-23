import crypto from "crypto";
import { Router } from "express";
import { z } from "zod";
import {
  AuthenticatedRequest,
  createUser,
  getUserById,
  requireAuth,
  verifyPassword,
} from "../auth";
import { getDb } from "../db/database";
import { CITY_COORDS, SUPPORTED_DIETS } from "../../shared/constants";
import { normalizeAllergens } from "../../shared/guardrails";

export const authRouter = Router();

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  city: z.string().min(2).default("Bengaluru"),
  address: z.string().min(3).max(200).optional(),
  diet: z.enum(SUPPORTED_DIETS).default("veg"),
  allergens: z.array(z.string()).default([]),
  budget: z.number().int().positive().max(100000).default(500),
});

authRouter.post("/api/auth/signup", (req, res) => {
  const parsed = SignupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid signup payload.", details: parsed.error.flatten() });
    return;
  }
  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM users WHERE LOWER(email) = LOWER(?)")
    .get(parsed.data.email);
  if (existing) {
    res.status(409).json({ error: "An account with this email already exists." });
    return;
  }
  const { user, token } = createUser(parsed.data);
  res.status(201).json({ token, user });
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post("/api/auth/login", (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid login payload." });
    return;
  }
  const db = getDb();
  const row = db
    .prepare("SELECT id, password_hash FROM users WHERE LOWER(email) = LOWER(?)")
    .get(parsed.data.email.trim()) as { id: string; password_hash: string } | undefined;

  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }
  const { signToken } = require("../auth") as typeof import("../auth");
  const token = signToken(row.id);
  const user = getUserById(row.id)!;
  res.json({ token, user });
});

authRouter.get("/api/auth/me", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

const ProfileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().min(2).optional(),
  address: z.string().min(3).max(200).optional(),
  diet: z.enum(SUPPORTED_DIETS).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().positive().max(100000).optional(),
});

authRouter.put("/api/profile", requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = ProfileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid profile update.", details: parsed.error.flatten() });
    return;
  }
  const current = req.user!;
  const city = parsed.data.city ?? current.city;
  const canonicalCity =
    Object.keys(CITY_COORDS).find((c) => c.toLowerCase() === city.toLowerCase()) ?? current.city;
  const cityCoords = CITY_COORDS[canonicalCity] ?? CITY_COORDS.Bengaluru;
  const address =
    parsed.data.address?.trim() ??
    (parsed.data.city && canonicalCity !== current.city
      ? cityCoords.defaultAddress
      : current.address);
  const allergens =
    parsed.data.allergens !== undefined
      ? normalizeAllergens(parsed.data.allergens)
      : current.allergens;

  const db = getDb();
  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens = ?, budget = ?
    WHERE id = ?
  `).run(
    parsed.data.name?.trim() ?? current.name,
    canonicalCity,
    address,
    cityCoords.lat,
    cityCoords.lng,
    parsed.data.diet ?? current.diet,
    JSON.stringify(allergens),
    parsed.data.budget ?? current.budget,
    current.id
  );

  res.json({ user: getUserById(current.id) });
});

/**
 * REQUIRED EVAL CONTRACT:
 * POST /api/eval/token
 * Body: {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh isolated user with that profile and returns {"token": "..."} usable as MCP bearer token.
 */
const EvalTokenSchema = z.object({
  diet: z.enum(SUPPORTED_DIETS).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(2).default("Bengaluru"),
  budget: z.number().int().positive().max(100000).default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

authRouter.post("/api/eval/token", (req, res) => {
  const parsed = EvalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid eval profile.", details: parsed.error.flatten() });
    return;
  }
  const nonce = crypto.randomBytes(6).toString("hex");
  const { user, token } = createUser({
    email: `eval-${nonce}@twiggy.local`,
    password: crypto.randomBytes(16).toString("hex"),
    name: parsed.data.name ?? `Eval User (${parsed.data.diet})`,
    city: parsed.data.city,
    address: parsed.data.address,
    diet: parsed.data.diet,
    allergens: parsed.data.allergens,
    budget: parsed.data.budget,
    isEvalUser: true,
  });
  res.status(201).json({ token, user });
});
