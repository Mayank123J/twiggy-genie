import type {
  CartSummary,
  DishWithSafety,
  GroupOrderRecord,
  OrderPreview,
  OrderRecord,
  RestaurantWithEta,
  ToolTraceEvent,
  UserProfile,
} from "../../shared/types";

const TOKEN_KEY = "twiggy_genie_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => apiFetch<{ llm_provider: string; mcp_tools: string[] }>("/health"),
  me: () => apiFetch<{ user: UserProfile }>("/api/auth/me"),
  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address?: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateProfile: (payload: Partial<Pick<UserProfile, "name" | "city" | "address" | "diet" | "allergens" | "budget">>) =>
    apiFetch<{ user: UserProfile }>("/api/profile", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    return apiFetch<{ restaurants: RestaurantWithEta[]; total_matches: number }>(
      `/api/restaurants?${qs.toString()}`
    );
  },
  getMenu: (restaurantId: string, onlySafe = false) =>
    apiFetch<{ restaurant: RestaurantWithEta; dishes: DishWithSafety[] }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu?only_safe=${onlySafe}`
    ),
  getCart: () => apiFetch<CartSummary>("/api/cart"),
  addToCart: (dish_id: string, quantity = 1, replace_cart = false) =>
    apiFetch<CartSummary>("/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id, quantity, replace_cart }),
    }),
  updateCartQty: (dishId: string, quantity: number) =>
    apiFetch<CartSummary>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<CartSummary>("/api/cart", { method: "DELETE" }),
  previewOrder: () => apiFetch<OrderPreview>("/api/orders/preview", { method: "POST" }),
  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<OrderRecord>("/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),
  listOrders: () => apiFetch<{ orders: OrderRecord[] }>("/api/orders"),
  cancelOrder: (orderId: string) =>
    apiFetch<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" }),
  getPreferences: () =>
    apiFetch<{
      total_orders: number;
      favorite_restaurant: { restaurant_id: string; restaurant_name: string; count: number } | null;
      usual_dishes: Array<{ dish_id: string; name: string; restaurant_name: string; count: number }>;
    }>("/api/preferences"),
  createGroupOrder: (restaurant_id: string, title?: string) =>
    apiFetch<GroupOrderRecord>("/api/group-orders", {
      method: "POST",
      body: JSON.stringify({ restaurant_id, title }),
    }),
  getGroupOrder: (code: string) =>
    apiFetch<GroupOrderRecord>(`/api/group-orders/${encodeURIComponent(code)}`),
  addGroupItem: (code: string, payload: { added_by: string; dish_id: string; quantity: number; note?: string }) =>
    apiFetch<GroupOrderRecord>(`/api/group-orders/${encodeURIComponent(code)}/items`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export interface PendingConfirmationState {
  confirmation_id: string;
  total: number;
  requires_high_value_confirmation: boolean;
  high_value_acknowledged?: boolean;
}

export interface StreamCallbacks {
  onToken?: (text: string) => void;
  onToolStart?: (trace: ToolTraceEvent) => void;
  onToolEnd?: (trace: ToolTraceEvent) => void;
  onCart?: (cart: CartSummary) => void;
  onPreview?: (preview: OrderPreview) => void;
  onOrder?: (order: OrderRecord) => void;
  onDone?: (result: {
    reply: string;
    toolCalls: ToolTraceEvent[];
    cart: CartSummary;
    preview: OrderPreview | null;
    order: OrderRecord | null;
    pendingConfirmation: PendingConfirmationState | null;
    quickReplies: string[];
    provider: string;
    model: string;
    latencyMs: number;
  }) => void;
}

export async function streamChat(
  payload: {
    message: string;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    pendingConfirmation: PendingConfirmationState | null;
  },
  callbacks: StreamCallbacks
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ ...payload, stream: true }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    throw new Error(errText || `Chat failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";

    for (const part of parts) {
      const line = part.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      const evt = JSON.parse(jsonStr) as Record<string, unknown>;
      if (evt.type === "token") callbacks.onToken?.(String(evt.text ?? ""));
      if (evt.type === "tool_start") callbacks.onToolStart?.(evt.trace as ToolTraceEvent);
      if (evt.type === "tool_end") callbacks.onToolEnd?.(evt.trace as ToolTraceEvent);
      if (evt.type === "cart_update") callbacks.onCart?.(evt.cart as CartSummary);
      if (evt.type === "preview") callbacks.onPreview?.(evt.preview as OrderPreview);
      if (evt.type === "order") callbacks.onOrder?.(evt.order as OrderRecord);
      if (evt.type === "done") callbacks.onDone?.(evt.result as Parameters<NonNullable<StreamCallbacks["onDone"]>>[0]);
      if (evt.type === "error") throw new Error(String(evt.error ?? "Chat stream error"));
    }
  }
}
