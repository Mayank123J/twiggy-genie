import { Router } from "express";
import { AuthenticatedRequest, requireAuth } from "../auth";
import {
  addGroupOrderItem,
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  createGroupOrder,
  getGroupOrderByCode,
  getMenu,
  getUserPreferences,
  listUserOrders,
  orderEvents,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from "../services/commerce";

export const commerceRouter = Router();

function sendError(res: import("express").Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code, details: err.details });
    return;
  }
  console.error("[api] error:", err);
  res.status(500).json({ error: err instanceof Error ? err.message : "Internal server error." });
}

commerceRouter.get("/api/restaurants", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const result = searchRestaurants(req.user!, {
      query: typeof q.query === "string" ? q.query : undefined,
      city: typeof q.city === "string" ? q.city : undefined,
      cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
      veg_only: q.veg_only === "true" ? true : q.veg_only === "false" ? false : undefined,
      jain_only: q.jain_only === "true" ? true : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      include_closed: q.include_closed === "true",
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/api/restaurants/:id/menu", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const result = getMenu(req.user!, String(req.params.id), {
      only_safe: q.only_safe === "true",
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
      query: typeof q.query === "string" ? q.query : undefined,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/api/cart", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json(viewCart(req.user!));
});

commerceRouter.post("/api/cart/items", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const cart = addToCart(req.user!, {
      dish_id: String(req.body?.dish_id ?? ""),
      quantity: req.body?.quantity !== undefined ? Number(req.body.quantity) : 1,
      replace_cart: Boolean(req.body?.replace_cart),
    });
    res.json(cart);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.patch("/api/cart/items/:dishId", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const cart = updateCartItemQuantity(
      req.user!,
      String(req.params.dishId),
      Number(req.body?.quantity ?? 0)
    );
    res.json(cart);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.delete("/api/cart", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json(clearCart(req.user!));
});

commerceRouter.post("/api/orders/preview", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(previewOrder(req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post("/api/orders", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const order = placeOrder(req.user!, {
      confirmation_id: String(req.body?.confirmation_id ?? ""),
      confirm_high_value: Boolean(req.body?.confirm_high_value),
    });
    res.status(201).json(order);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/api/orders", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ orders: listUserOrders(req.user!) });
});

commerceRouter.get("/api/orders/stream", requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ type: "connected", orders: listUserOrders(req.user!, 10) })}\n\n`);

  const onUpdate = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  orderEvents.on(`user:${userId}`, onUpdate);

  const heartbeat = setInterval(() => {
    res.write(": ping\n\n");
  }, 20000);

  req.on("close", () => {
    clearInterval(heartbeat);
    orderEvents.off(`user:${userId}`, onUpdate);
  });
});

commerceRouter.get("/api/orders/:id", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(trackOrder(req.user!, String(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post("/api/orders/:id/cancel", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(cancelOrder(req.user!, String(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/api/preferences", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json(getUserPreferences(req.user!));
});

// Bonus: Shareable Group Orders
commerceRouter.post("/api/group-orders", requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const grp = createGroupOrder(req.user!, {
      restaurant_id: String(req.body?.restaurant_id ?? ""),
      title: typeof req.body?.title === "string" ? req.body.title : undefined,
    });
    res.status(201).json(grp);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get("/api/group-orders/:code", (req, res) => {
  try {
    res.json(getGroupOrderByCode(String(req.params.code)));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post("/api/group-orders/:code/items", (req, res) => {
  try {
    const grp = addGroupOrderItem(String(req.params.code), {
      added_by: String(req.body?.added_by ?? "Friend"),
      dish_id: String(req.body?.dish_id ?? ""),
      quantity: req.body?.quantity ? Number(req.body.quantity) : 1,
      note: typeof req.body?.note === "string" ? req.body.note : undefined,
    });
    res.status(201).json(grp);
  } catch (err) {
    sendError(res, err);
  }
});
