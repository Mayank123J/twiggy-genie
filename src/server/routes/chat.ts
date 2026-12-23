import { Router } from "express";
import { AuthenticatedRequest, requireAuth } from "../auth";
import { runGenieTurn } from "../agent/genie";

export const chatRouter = Router();

chatRouter.post("/api/chat", requireAuth, async (req: AuthenticatedRequest, res) => {
  const message = String(req.body?.message ?? "").trim();
  if (!message) {
    res.status(400).json({ error: "message is required." });
    return;
  }

  const wantsStream = req.headers.accept?.includes("text/event-stream") || req.body?.stream === true;
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  const pendingConfirmation = req.body?.pendingConfirmation ?? null;

  if (wantsStream) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const result = await runGenieTurn({
        user: req.user!,
        message,
        history,
        pendingConfirmation,
        onEvent: writeEvent,
      });
      writeEvent({ type: "done", result });
    } catch (err) {
      writeEvent({
        type: "error",
        error: err instanceof Error ? err.message : "Agent error.",
      });
    } finally {
      res.end();
    }
    return;
  }

  try {
    const result = await runGenieTurn({
      user: req.user!,
      message,
      history,
      pendingConfirmation,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Agent error." });
  }
});
