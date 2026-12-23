import cors from "cors";
import express from "express";
import fs from "fs";
import path from "path";
import { config, getActiveLlmProvider } from "./config";
import { seedDatabase } from "./db/seed";
import { handleMcpHttpRequest, MCP_TOOL_NAMES } from "./mcp/server";
import { authRouter } from "./routes/auth";
import { chatRouter } from "./routes/chat";
import { commerceRouter } from "./routes/commerce";
import { startOrderSimulator } from "./services/commerce";

export function createApp() {
  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: "2mb" }));

  // Health & discovery metadata
  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "twiggy-genie",
      llm_provider: getActiveLlmProvider(),
      mcp_endpoint: "/mcp",
      eval_token_endpoint: "/api/eval/token",
      mcp_tools: MCP_TOOL_NAMES,
      timestamp: new Date().toISOString(),
    });
  });

  // REST APIs
  app.use(authRouter);
  app.use(commerceRouter);
  app.use(chatRouter);

  // Remote Streamable HTTP MCP Server endpoint
  app.all("/mcp", (req, res) => {
    void handleMcpHttpRequest(req, res);
  });

  // Serve built React frontend in production (single-origin deploy!)
  if (fs.existsSync(config.clientDistDir)) {
    app.use(express.static(config.clientDistDir));
    app.get(/^(?!\/api\/|\/mcp|\/health).*/, (_req, res) => {
      res.sendFile(path.join(config.clientDistDir, "index.html"));
    });
  }

  return app;
}

if (require.main === module) {
  const seeded = seedDatabase();
  startOrderSimulator();
  const app = createApp();
  app.listen(config.port, () => {
    console.log(
      `[twiggy-genie] Ready on http://localhost:${config.port} | MCP: /mcp | Eval token: POST /api/eval/token | LLM: ${getActiveLlmProvider()} | DB: ${seeded.restaurants} restaurants, ${seeded.dishes} dishes`
    );
  });
}
