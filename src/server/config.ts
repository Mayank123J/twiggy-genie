import dotenv from "dotenv";
import fs from "fs";
import path from "path";

dotenv.config();

const projectRoot = path.resolve(__dirname, "..", "..", "..");
// Support tsx (src/server), esbuild bundle (dist/server/index.js), tsc (dist/server/server), and Vercel (api/index.ts)
const resolvedRoot =
  path.basename(path.resolve(__dirname, "..")) === "src" ||
  path.basename(path.resolve(__dirname, "..")) === "dist"
    ? path.resolve(__dirname, "..", "..")
    : projectRoot;

const resolvedDataDir = fs.existsSync(path.join(resolvedRoot, "data", "restaurants.json"))
  ? path.join(resolvedRoot, "data")
  : path.join(process.cwd(), "data");

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

export const config = {
  port: Number(process.env.PORT ?? 3000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  jwtSecret:
    process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16
      ? process.env.JWT_SECRET
      : "twiggy-genie-dev-secret-change-in-production-2026",
  dbPath: process.env.DB_PATH
    ? path.resolve(process.cwd(), process.env.DB_PATH)
    : isServerless
    ? "/tmp/twiggy.db"
    : path.resolve(resolvedDataDir, "twiggy.db"),
  dataDir: resolvedDataDir,
  clientDistDir: path.resolve(resolvedRoot, "dist", "client"),
  llmProvider: (process.env.LLM_PROVIDER ?? "auto").toLowerCase(),
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-2.0-flash",
  groqApiKey: process.env.GROQ_API_KEY ?? "",
  groqModel: process.env.GROQ_MODEL ?? "llama-3.3-70b-versatile",
  openrouterApiKey: process.env.OPENROUTER_API_KEY ?? "",
  openrouterModel: process.env.OPENROUTER_MODEL ?? "meta-llama/llama-3.3-70b-instruct:free",
  orderSimIntervalMs: Number(process.env.ORDER_SIM_INTERVAL_MS ?? 15000),
  confirmationTtlMs: Number(process.env.CONFIRMATION_TTL_MS ?? 10 * 60 * 1000),
};

export function getActiveLlmProvider(): "gemini" | "groq" | "openrouter" | "mock" {
  const pref = config.llmProvider;
  if (pref === "mock") return "mock";
  if (pref === "gemini" && config.geminiApiKey) return "gemini";
  if (pref === "groq" && config.groqApiKey) return "groq";
  if (pref === "openrouter" && config.openrouterApiKey) return "openrouter";
  // Auto-detect based on whichever free key is present
  if (config.geminiApiKey) return "gemini";
  if (config.groqApiKey) return "groq";
  if (config.openrouterApiKey) return "openrouter";
  return "mock";
}
