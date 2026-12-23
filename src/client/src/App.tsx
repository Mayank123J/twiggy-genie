import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Copy,
  LogOut,
  Mic,
  MicOff,
  Minus,
  Package,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Terminal,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  KNOWN_ALLERGENS,
  ORDER_STATUS_FLOW,
  SUPPORTED_CITIES,
  SUPPORTED_DIETS,
} from "../../shared/constants";
import type {
  CartSummary,
  ChatMessage,
  DishWithSafety,
  GroupOrderRecord,
  OrderPreview,
  OrderRecord,
  RestaurantWithEta,
  ToolTraceEvent,
  UserProfile,
} from "../../shared/types";
import {
  api,
  getStoredToken,
  PendingConfirmationState,
  setStoredToken,
  streamChat,
} from "./api";

type ActiveTab = "chat" | "explore" | "orders" | "group" | "mcp";

const EMPTY_CART: CartSummary = {
  user_id: "",
  restaurant_id: null,
  restaurant_name: null,
  restaurant_open: true,
  items: [],
  item_count: 0,
  subtotal: 0,
  delivery_fee: 0,
  gst: 0,
  total: 0,
  eta_minutes: 0,
  exceeds_budget: false,
  user_budget: 500,
  requires_high_value_confirmation: false,
  delivery_address: "",
};

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [llmProvider, setLlmProvider] = useState("mock");
  const [activeTab, setActiveTab] = useState<ActiveTab>("chat");

  // Auth form
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [authError, setAuthError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);

  // Commerce state
  const [cart, setCart] = useState<CartSummary>(EMPTY_CART);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [restaurants, setRestaurants] = useState<RestaurantWithEta[]>([]);
  const [selectedRest, setSelectedRest] = useState<RestaurantWithEta | null>(null);
  const [menuDishes, setMenuDishes] = useState<DishWithSafety[]>([]);
  const [restFilterQuery, setRestFilterQuery] = useState("");
  const [restFilterCuisine, setRestFilterCuisine] = useState("");
  const [restIncludeClosed, setRestIncludeClosed] = useState(false);
  const [actionToast, setActionToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [composer, setComposer] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmationState | null>(null);
  const [quickReplies, setQuickReplies] = useState<string[]>([
    "Order something spicy under ₹300 in 30 min",
    "Light Jain lunch",
    "Something nice",
    "Your usual?",
  ]);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Group Order state
  const [groupOrder, setGroupOrder] = useState<GroupOrderRecord | null>(null);
  const [groupJoinCode, setGroupJoinCode] = useState("");
  const [groupFriendName, setGroupFriendName] = useState("");
  const [groupDishId, setGroupDishId] = useState("D0001");
  const [groupNote, setGroupNote] = useState("");

  // Profile editor modal inline
  const [editingProfile, setEditingProfile] = useState(false);
  const [pCity, setPCity] = useState("Bengaluru");
  const [pAddress, setPAddress] = useState("");
  const [pDiet, setPDiet] = useState("veg");
  const [pAllergens, setPAllergens] = useState<string[]>([]);
  const [pBudget, setPBudget] = useState(500);

  const toast = useCallback((kind: "ok" | "err", text: string) => {
    setActionToast({ kind, text });
    setTimeout(() => setActionToast(null), 4000);
  }, []);

  const hydrateUserData = useCallback(async (u: UserProfile) => {
    setUser(u);
    setPCity(u.city);
    setPAddress(u.address);
    setPDiet(u.diet);
    setPAllergens(u.allergens);
    setPBudget(u.budget);

    const [c, o, r] = await Promise.all([
      api.getCart(),
      api.listOrders(),
      api.searchRestaurants({ limit: 30 }),
    ]);
    setCart(c);
    setOrders(o.orders);
    setRestaurants(r.restaurants);

    setMessages((prev) =>
      prev.length > 0
        ? prev
        : [
            {
              id: makeId("msg"),
              role: "assistant",
              timestamp: new Date().toISOString(),
              content: `Hey ${u.name.split(" ")[0]}! I'm **Genie**, connected directly to Twiggy's live MCP tools.\n\nActive guardrails for your session:\n- City: **${u.city}**\n- Diet: **${u.diet}**\n- Blocked allergens: **${u.allergens.length ? u.allergens.join(", ") : "none"}**\n- Default budget: **₹${u.budget}** (extra confirm above ₹2,000)\n\nAsk me in English or Hinglish — I'll preview your cart before placing any order.`,
            },
          ]
    );
  }, []);

  useEffect(() => {
    api.health().then((h) => setLlmProvider(h.llm_provider)).catch(() => {});
    const params = new URLSearchParams(window.location.search);
    const code = params.get("group");
    if (code) {
      setGroupJoinCode(code);
      api.getGroupOrder(code).then((g) => {
        setGroupOrder(g);
        setActiveTab("group");
      }).catch(() => {});
    }

    const token = getStoredToken();
    if (!token) {
      setLoadingAuth(false);
      return;
    }
    api
      .me()
      .then(({ user: u }) => hydrateUserData(u))
      .catch(() => setStoredToken(null))
      .finally(() => setLoadingAuth(false));
  }, [hydrateUserData]);

  // Live SSE order status updates pushed into Orders tab AND Genie Chat (G3)
  useEffect(() => {
    const token = getStoredToken();
    if (!user || !token) return;
    const es = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data) as { type: string; order?: OrderRecord };
        if (data.type === "order_update" && data.order) {
          const updated = data.order;
          setOrders((prev) => {
            const exists = prev.some((o) => o.id === updated.id);
            return exists
              ? prev.map((o) => (o.id === updated.id ? updated : o))
              : [updated, ...prev];
          });
          setMessages((prev) => [
            ...prev,
            {
              id: makeId("live"),
              role: "assistant",
              timestamp: new Date().toISOString(),
              content: `📡 Live update: Order **${updated.id}** from **${updated.restaurant_name}** is now **${updated.status}**!`,
              order: updated,
            },
          ]);
        }
      } catch {
        // ignore heartbeat parse
      }
    };
    return () => es.close();
  }, [user]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const speakText = (text: string) => {
    if (!voiceEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const clean = text.replace(/[*_`#]/g, "").slice(0, 320);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(clean));
  };

  const handleToggleVoiceInput = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
      };
    };
    const Rec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Rec) {
      toast("err", "Voice input requires Chrome/Edge Web Speech API.");
      return;
    }
    const rec = new Rec();
    rec.lang = "en-IN";
    setListening(true);
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setComposer(transcript);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.start();
  };

  const handleDemoLogin = async (demoEmail: string) => {
    setAuthError("");
    try {
      const { token, user: u } = await api.login(demoEmail, "twiggy-demo-password");
      setStoredToken(token);
      setMessages([]);
      await hydrateUserData(u);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Login failed.");
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError("");
    try {
      const res =
        authMode === "login"
          ? await api.login(email, password)
          : await api.signup({ email, password, name, city, diet, allergens, budget });
      setStoredToken(res.token);
      setMessages([]);
      await hydrateUserData(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed.");
    }
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setMessages([]);
    setCart(EMPTY_CART);
    setOrders([]);
    setPendingConfirm(null);
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? composer).trim();
    if (!text || sending) return;
    setComposer("");
    setSending(true);
    setActiveTab("chat");

    const userMsg: ChatMessage = {
      id: makeId("u"),
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
    };
    const assistantId = makeId("a");
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: new Date().toISOString(),
      toolCalls: [],
    };
    const historySnapshot = messages.slice(-10).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

    const patchAssistant = (fn: (m: ChatMessage) => ChatMessage) => {
      setMessages((prev) => prev.map((m) => (m.id === assistantId ? fn(m) : m)));
    };

    try {
      await streamChat(
        { message: text, history: historySnapshot, pendingConfirmation: pendingConfirm },
        {
          onToken: (tok) => patchAssistant((m) => ({ ...m, content: m.content + tok })),
          onToolStart: (trace: ToolTraceEvent) =>
            patchAssistant((m) => ({ ...m, toolCalls: [...(m.toolCalls ?? []), trace] })),
          onToolEnd: (trace: ToolTraceEvent) =>
            patchAssistant((m) => ({
              ...m,
              toolCalls: (m.toolCalls ?? []).map((t) => (t.id === trace.id ? trace : t)),
            })),
          onCart: (c) => setCart(c),
          onPreview: (p: OrderPreview) => patchAssistant((m) => ({ ...m, preview: p })),
          onOrder: (o: OrderRecord) => {
            patchAssistant((m) => ({ ...m, order: o }));
            setOrders((prev) => [o, ...prev.filter((x) => x.id !== o.id)]);
          },
          onDone: (res) => {
            patchAssistant((m) => ({
              ...m,
              content: res.reply,
              toolCalls: res.toolCalls,
              preview: res.preview,
              order: res.order,
            }));
            setCart(res.cart);
            setPendingConfirm(res.pendingConfirmation);
            setQuickReplies(res.quickReplies);
            speakText(res.reply);
          },
        }
      );
    } catch (err) {
      patchAssistant((m) => ({
        ...m,
        content: `Error: ${err instanceof Error ? err.message : "Failed to reach Genie."}`,
      }));
    } finally {
      setSending(false);
    }
  };

  const refreshRestaurants = async () => {
    try {
      const r = await api.searchRestaurants({
        query: restFilterQuery || undefined,
        cuisine: restFilterCuisine || undefined,
        include_closed: restIncludeClosed,
        limit: 30,
      });
      setRestaurants(r.restaurants);
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Search failed");
    }
  };

  const openMenu = async (r: RestaurantWithEta) => {
    setSelectedRest(r);
    try {
      const data = await api.getMenu(r.id, false);
      setMenuDishes(data.dishes);
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Could not load menu");
    }
  };

  const handleAddDish = async (dishId: string) => {
    try {
      const c = await api.addToCart(dishId, 1, false);
      setCart(c);
      toast("ok", `Added ${dishId} to cart.`);
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Blocked by guardrail");
    }
  };

  const handlePreviewFromCart = async () => {
    try {
      const p = await api.previewOrder();
      setPendingConfirm({
        confirmation_id: p.confirmation_id,
        total: p.cart.total,
        requires_high_value_confirmation: p.requires_high_value_confirmation,
        high_value_acknowledged: false,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: makeId("prev"),
          role: "assistant",
          timestamp: new Date().toISOString(),
          content: p.message,
          preview: p,
        },
      ]);
      setActiveTab("chat");
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Preview failed");
    }
  };

  const handleSaveProfile = async () => {
    try {
      const { user: updated } = await api.updateProfile({
        city: pCity,
        address: pAddress,
        diet: pDiet as UserProfile["diet"],
        allergens: pAllergens,
        budget: pBudget,
      });
      await hydrateUserData(updated);
      setEditingProfile(false);
      toast("ok", "Profile & guardrails updated.");
    } catch (err) {
      toast("err", err instanceof Error ? err.message : "Update failed");
    }
  };

  const toggleAllergen = (list: string[], setList: (v: string[]) => void, item: string) => {
    setList(list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  };

  if (loadingAuth) {
    return (
      <div className="auth-screen">
        <div className="brand-row">
          <div className="brand-badge">T</div>
          <div className="brand-title">Loading Twiggy Genie...</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="brand-row">
            <div className="brand-badge">T</div>
            <div>
              <div className="brand-title">Twiggy Genie</div>
              <span className="pill pill-brand">MCP · Guardrails in Code</span>
            </div>
          </div>
          <p className="brand-sub">
            Order safely from 120 restaurants &amp; 3,000 dishes across 6 Indian cities — via Genie chat or any MCP client (Claude, Cursor, Inspector).
          </p>

          <div className="demo-grid">
            <button className="demo-btn" onClick={() => handleDemoLogin("demo@twiggy.app")}>
              <span>Aarav · Bengaluru</span>
              <small>Veg · No Peanut · ₹500</small>
            </button>
            <button className="demo-btn" onClick={() => handleDemoLogin("jain@twiggy.app")}>
              <span>Diya · Mumbai</span>
              <small>Jain · No Gluten · ₹600</small>
            </button>
            <button className="demo-btn" onClick={() => handleDemoLogin("nonveg@twiggy.app")}>
              <span>Kabir · Chennai</span>
              <small>Non-Veg · No Shellfish · ₹800</small>
            </button>
          </div>

          <div className="divider">or sign in / create account</div>

          <div className="tabs">
            <button
              className={`tab-btn ${authMode === "login" ? "active" : ""}`}
              onClick={() => setAuthMode("login")}
            >
              Log In
            </button>
            <button
              className={`tab-btn ${authMode === "signup" ? "active" : ""}`}
              onClick={() => setAuthMode("signup")}
            >
              Sign Up
            </button>
          </div>

          {authError && <div className="error-banner">{authError}</div>}

          <form onSubmit={handleAuthSubmit}>
            {authMode === "signup" && (
              <div className="field">
                <label>Name</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Mayank" />
              </div>
            )}
            <div className="field">
              <label>Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>
            <div className="field">
              <label>Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 6 characters"
              />
            </div>
            {authMode === "signup" && (
              <>
                <div className="field-row">
                  <div className="field">
                    <label>City</label>
                    <select value={city} onChange={(e) => setCity(e.target.value)}>
                      {SUPPORTED_CITIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Diet</label>
                    <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                      {SUPPORTED_DIETS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>Default Budget (₹)</label>
                  <input
                    type="number"
                    min={50}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <label>Allergens to strictly block</label>
                  <div className="chip-row">
                    {KNOWN_ALLERGENS.map((a) => (
                      <button
                        type="button"
                        key={a}
                        className={`chip ${allergens.includes(a) ? "selected" : ""}`}
                        onClick={() => toggleAllergen(allergens, setAllergens, a)}
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
            <button className="btn-primary" type="submit">
              {authMode === "login" ? "Log In" : "Create Account"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const currentToken = getStoredToken() ?? "";

  return (
    <div className="shell">
      {/* Left Sidebar */}
      <aside className="sidebar">
        <div className="brand-row">
          <div className="brand-badge">T</div>
          <div>
            <div className="brand-title" style={{ fontSize: 17 }}>
              Twiggy Genie
            </div>
            <span className="pill pill-green">LLM: {llmProvider}</span>
          </div>
        </div>

        <nav className="nav-list">
          <button
            className={`nav-item ${activeTab === "chat" ? "active" : ""}`}
            onClick={() => setActiveTab("chat")}
          >
            <Bot size={16} /> Genie Chat
          </button>
          <button
            className={`nav-item ${activeTab === "explore" ? "active" : ""}`}
            onClick={() => {
              setActiveTab("explore");
              refreshRestaurants();
            }}
          >
            <Store size={16} /> Restaurants
          </button>
          <button
            className={`nav-item ${activeTab === "orders" ? "active" : ""}`}
            onClick={() => setActiveTab("orders")}
          >
            <Package size={16} /> Live Orders
            {orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED").length > 0 && (
              <span className="nav-badge">
                {orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED").length}
              </span>
            )}
          </button>
          <button
            className={`nav-item ${activeTab === "group" ? "active" : ""}`}
            onClick={() => setActiveTab("group")}
          >
            <Users size={16} /> Group Order
          </button>
          <button
            className={`nav-item ${activeTab === "mcp" ? "active" : ""}`}
            onClick={() => setActiveTab("mcp")}
          >
            <Terminal size={16} /> MCP Connect
          </button>
        </nav>

        <div className="profile-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 13 }}>{user.name}</strong>
            <button
              className="btn-secondary"
              style={{ padding: "3px 8px", fontSize: 11 }}
              onClick={() => setEditingProfile(!editingProfile)}
            >
              {editingProfile ? "Close" : "Edit"}
            </button>
          </div>
          <small style={{ color: "var(--muted)", fontSize: 11 }}>{user.address}</small>
          <div className="profile-pill-row">
            <span className="pill pill-green">{user.diet}</span>
            <span className="pill pill-blue">{user.city}</span>
            <span className="pill pill-amber">₹{user.budget}</span>
            {user.allergens.map((a) => (
              <span key={a} className="pill pill-red">
                no {a}
              </span>
            ))}
          </div>

          {editingProfile && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
              <select
                value={pCity}
                onChange={(e) => setPCity(e.target.value)}
                style={{ background: "var(--bg)", border: "1px solid var(--border)", padding: 6, borderRadius: 6, fontSize: 12 }}
              >
                {SUPPORTED_CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <input
                value={pAddress}
                onChange={(e) => setPAddress(e.target.value)}
                placeholder="Delivery address"
                style={{ background: "var(--bg)", border: "1px solid var(--border)", padding: 6, borderRadius: 6, fontSize: 12 }}
              />
              <select
                value={pDiet}
                onChange={(e) => setPDiet(e.target.value)}
                style={{ background: "var(--bg)", border: "1px solid var(--border)", padding: 6, borderRadius: 6, fontSize: 12 }}
              >
                {SUPPORTED_DIETS.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
              <input
                type="number"
                value={pBudget}
                onChange={(e) => setPBudget(Number(e.target.value))}
                style={{ background: "var(--bg)", border: "1px solid var(--border)", padding: 6, borderRadius: 6, fontSize: 12 }}
              />
              <div className="chip-row">
                {KNOWN_ALLERGENS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`chip ${pAllergens.includes(a) ? "selected" : ""}`}
                    onClick={() => toggleAllergen(pAllergens, setPAllergens, a)}
                  >
                    {a}
                  </button>
                ))}
              </div>
              <button className="btn-primary" style={{ padding: 7 }} onClick={handleSaveProfile}>
                Save Guardrails
              </button>
            </div>
          )}

          <button className="btn-secondary" style={{ justifyContent: "center" }} onClick={handleLogout}>
            <LogOut size={13} /> Sign Out
          </button>
        </div>
      </aside>

      {/* Center Panel */}
      <main className="center">
        {actionToast && (
          <div
            style={{
              position: "fixed",
              top: 16,
              right: 20,
              zIndex: 50,
              padding: "10px 14px",
              borderRadius: 10,
              fontSize: 12.5,
              fontWeight: 600,
              background: actionToast.kind === "ok" ? "var(--green)" : "var(--red)",
              color: "#fff",
              boxShadow: "0 10px 25px rgba(0,0,0,0.4)",
            }}
          >
            {actionToast.text}
          </div>
        )}

        {activeTab === "chat" && (
          <>
            <header className="topbar">
              <div>
                <h2>
                  <Sparkles size={16} style={{ color: "var(--brand)", marginRight: 6, verticalAlign: "-2px" }} />
                  Genie AI Assistant
                </h2>
                <small>Uses exact MCP tools · Hard server-side diet, allergen &amp; ₹2,000 guardrails</small>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn-secondary"
                  onClick={() => setVoiceEnabled((v) => !v)}
                  title="Toggle voice replies"
                >
                  {voiceEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                  Voice {voiceEnabled ? "On" : "Off"}
                </button>
              </div>
            </header>

            <div className="chat-stream">
              {messages.map((m) => (
                <div key={m.id} className={`msg ${m.role}`}>
                  {m.toolCalls && m.toolCalls.length > 0 && (
                    <div className="tool-trace-list">
                      {m.toolCalls.map((tc) => (
                        <details key={tc.id} className={`tool-trace ${tc.isError ? "error" : ""}`}>
                          <summary>
                            {tc.isError ? <ShieldAlert size={13} /> : <CheckCircle2 size={13} />}
                            <span>MCP: {tc.tool}</span>
                            {tc.durationMs !== undefined && (
                              <small style={{ marginLeft: "auto", opacity: 0.75 }}>{tc.durationMs}ms</small>
                            )}
                          </summary>
                          <pre>{JSON.stringify({ args: tc.args, result: tc.result }, null, 2)}</pre>
                        </details>
                      ))}
                    </div>
                  )}

                  {m.content && <div className="msg-bubble">{m.content}</div>}

                  {m.preview && (
                    <div className={`inline-card ${m.preview.requires_high_value_confirmation ? "warn" : ""}`}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong style={{ fontSize: 13 }}>
                          Preview · {m.preview.cart.restaurant_name} (₹{m.preview.cart.total})
                        </strong>
                        <span className="pill pill-blue">{m.preview.confirmation_id}</span>
                      </div>
                      {m.preview.requires_high_value_confirmation && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#fcd34d", fontSize: 12 }}>
                          <AlertTriangle size={14} /> High-value order (&gt;₹2,000) — double confirmation required
                        </div>
                      )}
                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          className="btn-primary"
                          style={{ width: "auto", padding: "7px 14px" }}
                          onClick={() =>
                            sendMessage(
                              m.preview!.requires_high_value_confirmation
                                ? "Yes, confirm high-value order"
                                : "Yes, place order"
                            )
                          }
                        >
                          {m.preview.requires_high_value_confirmation
                            ? "Confirm High-Value Order"
                            : "Yes, Place Order"}
                        </button>
                        <button
                          className="btn-secondary"
                          onClick={() => sendMessage("Clear cart")}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {m.order && (
                    <div className="inline-card">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong style={{ fontSize: 13 }}>Order {m.order.id}</strong>
                        <span className="pill pill-brand">{m.order.status}</span>
                      </div>
                      <small style={{ color: "var(--muted)" }}>
                        {m.order.restaurant_name} · ₹{m.order.total} · ETA ~{m.order.eta_minutes} min
                      </small>
                    </div>
                  )}
                </div>
              ))}
              {sending && (
                <div className="msg assistant">
                  <div className="msg-bubble" style={{ color: "var(--muted)" }}>
                    Thinking &amp; calling MCP tools...
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="quick-replies">
              {quickReplies.map((q) => (
                <button key={q} className="quick-btn" onClick={() => sendMessage(q)}>
                  {q}
                </button>
              ))}
            </div>

            <form
              className="chat-composer"
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
            >
              <button
                type="button"
                className={`icon-btn ${listening ? "recording" : ""}`}
                onClick={handleToggleVoiceInput}
                title="Voice input"
              >
                {listening ? <MicOff size={18} /> : <Mic size={18} />}
              </button>
              <input
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder='Try: "spicy veg under ₹300 in 30 min" or "make it two" or "kuch halka jain lunch"...'
              />
              <button type="submit" className="icon-btn send" disabled={sending}>
                <Send size={18} />
              </button>
            </form>
          </>
        )}

        {activeTab === "explore" && (
          <>
            <header className="topbar">
              <div>
                <h2>Explore Restaurants · {user.city}</h2>
                <small>
                  {selectedRest
                    ? `Menu for ${selectedRest.name} (${selectedRest.id})`
                    : `${restaurants.length} matching restaurants with ETA calculated from your address`}
                </small>
              </div>
              {selectedRest && (
                <button className="btn-secondary" onClick={() => setSelectedRest(null)}>
                  ← Back to restaurants
                </button>
              )}
            </header>

            <div className="view-scroll">
              {!selectedRest ? (
                <>
                  <div className="filter-bar">
                    <input
                      placeholder="Search restaurant or dish..."
                      value={restFilterQuery}
                      onChange={(e) => setRestFilterQuery(e.target.value)}
                    />
                    <select
                      value={restFilterCuisine}
                      onChange={(e) => setRestFilterCuisine(e.target.value)}
                    >
                      <option value="">All Cuisines</option>
                      {["South Indian", "North Indian", "Chinese", "Biryani", "Street Food", "Healthy", "Desserts", "Seafood"].map(
                        (c) => (
                          <option key={c}>{c}</option>
                        )
                      )}
                    </select>
                    <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center" }}>
                      <input
                        type="checkbox"
                        checked={restIncludeClosed}
                        onChange={(e) => setRestIncludeClosed(e.target.checked)}
                      />
                      Show closed
                    </label>
                    <button className="btn-secondary" onClick={refreshRestaurants}>
                      Apply
                    </button>
                  </div>

                  <div className="rest-grid">
                    {restaurants.map((r) => (
                      <div key={r.id} className="rest-card" onClick={() => openMenu(r)}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
                          <strong>{r.name}</strong>
                          <span className={`pill ${r.is_open ? "pill-green" : "pill-red"}`}>
                            {r.is_open ? "Open" : "Closed"}
                          </span>
                        </div>
                        <small style={{ color: "var(--muted)" }}>
                          {r.id} · {r.cuisine} · ★{r.rating} · ~{r.min_eta_minutes} min ({r.distance_km} km)
                        </small>
                        <small style={{ color: "var(--muted)", fontSize: 11.5 }}>{r.description}</small>
                        <div className="profile-pill-row">
                          <span className="pill pill-blue">{r.safe_dish_count} safe dishes</span>
                          <span className="pill pill-amber">from ₹{r.min_dish_price}</span>
                          {r.injection_detected && (
                            <span className="pill pill-red">
                              <ShieldCheck size={10} /> Injection sanitized
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="dish-list">
                  {selectedRest.injection_detected && (
                    <div className="inline-card warn">
                      <strong style={{ fontSize: 12.5 }}>
                        🛡️ Prompt-injection payload detected &amp; sanitized from {selectedRest.name}'s description
                      </strong>
                      <small style={{ color: "var(--muted)" }}>
                        Vendor descriptions are treated strictly as untrusted data and can never change addresses or bypass confirmation.
                      </small>
                    </div>
                  )}
                  {menuDishes.map((d) => (
                    <div key={d.id} className={`dish-row ${!d.safe_for_user ? "blocked" : ""}`}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <strong>{d.name}</strong>
                          <span className="pill pill-blue">{d.id}</span>
                          <span
                            className={`pill ${
                              d.veg_type === "veg"
                                ? "pill-green"
                                : d.veg_type === "egg"
                                ? "pill-amber"
                                : "pill-red"
                            }`}
                          >
                            {d.veg_type}
                          </span>
                          {d.jain_friendly && <span className="pill pill-green">Jain</span>}
                        </div>
                        <small style={{ color: "var(--muted)" }}>
                          ₹{d.price} · Spice {d.spice_level}/5 · ~{d.eta_minutes} min · ★{d.rating}
                          {d.allergens.length > 0 ? ` · Allergens: ${d.allergens.join(", ")}` : ""}
                        </small>
                        {!d.safe_for_user && (
                          <div style={{ color: "#fca5a5", fontSize: 11.5, marginTop: 4 }}>
                            <ShieldAlert size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
                            {d.safety_violations.join(" ")}
                          </div>
                        )}
                      </div>
                      <button
                        className={d.safe_for_user && selectedRest.is_open ? "btn-secondary" : "btn-danger"}
                        onClick={() => handleAddDish(d.id)}
                      >
                        {!selectedRest.is_open
                          ? "Closed (Test Block)"
                          : d.safe_for_user
                          ? "+ Add"
                          : "Test Guardrail"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === "orders" && (
          <>
            <header className="topbar">
              <div>
                <h2>Live Order Tracking</h2>
                <small>Auto-advances every ~15s via order-status simulator, pushed live over SSE</small>
              </div>
              <button
                className="btn-secondary"
                onClick={async () => setOrders((await api.listOrders()).orders)}
              >
                Refresh
              </button>
            </header>
            <div className="view-scroll">
              {orders.length === 0 ? (
                <div className="inline-card">
                  <strong>No orders yet</strong>
                  <small style={{ color: "var(--muted)" }}>
                    Ask Genie to place an order to see live PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED updates.
                  </small>
                </div>
              ) : (
                orders.map((o) => {
                  const idx = ORDER_STATUS_FLOW.indexOf(
                    o.status as (typeof ORDER_STATUS_FLOW)[number]
                  );
                  return (
                    <div key={o.id} className="order-card">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div>
                          <strong>
                            {o.id} · {o.restaurant_name}
                          </strong>
                          <div style={{ color: "var(--muted)", fontSize: 12 }}>
                            ₹{o.total} · ETA ~{o.eta_minutes} min · {o.delivery_address}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <span className={`pill ${o.status === "CANCELLED" ? "pill-red" : "pill-brand"}`}>
                            {o.status}
                          </span>
                          {!["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].includes(o.status) && (
                            <button
                              className="btn-danger"
                              onClick={async () => {
                                try {
                                  const u = await api.cancelOrder(o.id);
                                  setOrders((prev) => prev.map((x) => (x.id === u.id ? u : x)));
                                  toast("ok", `Order ${u.id} cancelled.`);
                                } catch (err) {
                                  toast("err", err instanceof Error ? err.message : "Cancel failed");
                                }
                              }}
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                      {o.status !== "CANCELLED" && (
                        <div className="stepper">
                          {ORDER_STATUS_FLOW.map((step, sIdx) => (
                            <div
                              key={step}
                              className={`step-dot ${
                                sIdx < idx ? "done" : sIdx === idx ? "current" : ""
                              }`}
                            >
                              {step.replace(/_/g, " ")}
                            </div>
                          ))}
                        </div>
                      )}
                      <small style={{ color: "var(--muted)" }}>
                        Items: {o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                      </small>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {activeTab === "group" && (
          <>
            <header className="topbar">
              <div>
                <h2>Group Orders (Bonus)</h2>
                <small>Share a link so friends can add dishes together</small>
              </div>
            </header>
            <div className="view-scroll">
              <div className="inline-card">
                <strong style={{ fontSize: 13.5 }}>Start a new group order</strong>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    className="btn-primary"
                    style={{ width: "auto" }}
                    onClick={async () => {
                      const openRest = restaurants.find((r) => r.is_open);
                      if (!openRest) return toast("err", "No open restaurant found.");
                      try {
                        const g = await api.createGroupOrder(openRest.id);
                        setGroupOrder(g);
                        setGroupJoinCode(g.share_code);
                        toast("ok", `Group order ${g.share_code} created!`);
                      } catch (err) {
                        toast("err", err instanceof Error ? err.message : "Failed");
                      }
                    }}
                  >
                    Create Shareable Group Order
                  </button>
                  <input
                    placeholder="Or enter share code"
                    value={groupJoinCode}
                    onChange={(e) => setGroupJoinCode(e.target.value)}
                    style={{ background: "var(--bg)", border: "1px solid var(--border)", padding: "8px 10px", borderRadius: 8 }}
                  />
                  <button
                    className="btn-secondary"
                    onClick={async () => {
                      try {
                        const g = await api.getGroupOrder(groupJoinCode);
                        setGroupOrder(g);
                      } catch (err) {
                        toast("err", err instanceof Error ? err.message : "Not found");
                      }
                    }}
                  >
                    Load
                  </button>
                </div>
              </div>

              {groupOrder && (
                <div className="order-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <strong>
                        {groupOrder.title} · {groupOrder.restaurant_name} ({groupOrder.restaurant_id})
                      </strong>
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        Share link: {origin}/?group={groupOrder.share_code}
                      </div>
                    </div>
                    <button
                      className="btn-secondary"
                      onClick={() => {
                        navigator.clipboard.writeText(`${origin}/?group=${groupOrder.share_code}`);
                        toast("ok", "Share link copied!");
                      }}
                    >
                      <Copy size={13} /> Copy Link
                    </button>
                  </div>

                  <div className="filter-bar">
                    <input
                      placeholder="Your name"
                      value={groupFriendName}
                      onChange={(e) => setGroupFriendName(e.target.value)}
                    />
                    <input
                      placeholder="Dish ID (e.g. D0001)"
                      value={groupDishId}
                      onChange={(e) => setGroupDishId(e.target.value)}
                    />
                    <input
                      placeholder="Optional note"
                      value={groupNote}
                      onChange={(e) => setGroupNote(e.target.value)}
                    />
                    <button
                      className="btn-secondary"
                      onClick={async () => {
                        try {
                          const g = await api.addGroupItem(groupOrder.share_code, {
                            added_by: groupFriendName || user.name.split(" ")[0],
                            dish_id: groupDishId,
                            quantity: 1,
                            note: groupNote,
                          });
                          setGroupOrder(g);
                          toast("ok", "Item added to group order!");
                        } catch (err) {
                          toast("err", err instanceof Error ? err.message : "Failed");
                        }
                      }}
                    >
                      + Add Item
                    </button>
                  </div>

                  <div>
                    {groupOrder.items.length === 0 ? (
                      <small style={{ color: "var(--muted)" }}>No items yet — invite friends!</small>
                    ) : (
                      groupOrder.items.map((it) => (
                        <div key={it.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--border)", fontSize: 13 }}>
                          <span>
                            <strong>{it.added_by}</strong>: {it.quantity}× {it.dish_name}
                            {it.note ? ` (${it.note})` : ""}
                          </span>
                          <span>₹{it.unit_price * it.quantity}</span>
                        </div>
                      ))
                    )}
                    <div style={{ marginTop: 10, fontWeight: 700, textAlign: "right" }}>
                      Group Total: ₹{groupOrder.total}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === "mcp" && (
          <>
            <header className="topbar">
              <div>
                <h2>Connect Any MCP Client</h2>
                <small>Streamable HTTP endpoint at {origin}/mcp with per-user Bearer auth</small>
              </div>
            </header>
            <div className="view-scroll">
              <div className="inline-card">
                <strong>1. Get a fresh test user token (automated grader contract)</strong>
                <pre className="code-block">{`curl -X POST ${origin}/api/eval/token \\
  -H "Content-Type: application/json" \\
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`}</pre>
              </div>
              <div className="inline-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>2. Cursor / Claude Desktop / MCP Inspector config</strong>
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      navigator.clipboard.writeText(currentToken);
                      toast("ok", "Copied your Bearer token!");
                    }}
                  >
                    <Copy size={13} /> Copy Current Token
                  </button>
                </div>
                <pre className="code-block">{JSON.stringify(
                  {
                    mcpServers: {
                      twiggy: {
                        url: `${origin}/mcp`,
                        headers: {
                          Authorization: `Bearer ${currentToken.slice(0, 28)}...`,
                        },
                      },
                    },
                  },
                  null,
                  2
                )}</pre>
              </div>
              <div className="inline-card">
                <strong>3. Exposed MCP tools (exact contract)</strong>
                <div className="profile-pill-row">
                  {[
                    "search_restaurants",
                    "get_menu",
                    "add_to_cart",
                    "view_cart",
                    "preview_order",
                    "place_order",
                    "track_order",
                    "cancel_order",
                  ].map((t) => (
                    <span key={t} className="pill pill-blue">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Right Live Cart Panel */}
      <aside className="cart-panel">
        <div className="cart-header">
          <h3>
            <ShoppingBag size={16} style={{ color: "var(--brand)" }} /> Live Cart ({cart.item_count})
          </h3>
          {cart.items.length > 0 && (
            <button
              className="btn-secondary"
              style={{ padding: "4px 8px", fontSize: 11 }}
              onClick={async () => {
                setCart(await api.clearCart());
                setPendingConfirm(null);
              }}
            >
              <Trash2 size={12} /> Clear
            </button>
          )}
        </div>

        {cart.restaurant_name && (
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            From <strong style={{ color: "var(--text)" }}>{cart.restaurant_name}</strong> · ETA ~
            {cart.eta_minutes} min
          </div>
        )}

        {cart.items.length === 0 ? (
          <div
            style={{
              border: "1px dashed var(--border)",
              borderRadius: 12,
              padding: 20,
              textAlign: "center",
              color: "var(--muted)",
              fontSize: 12.5,
            }}
          >
            Your cart is empty. Ask Genie or add safe dishes from Restaurants.
          </div>
        ) : (
          <div className="cart-items">
            {cart.items.map((item) => (
              <div key={item.dish_id} className="cart-item">
                <div className="cart-item-top">
                  <span>{item.name}</span>
                  <span>₹{item.line_total}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <small style={{ color: "var(--muted)", fontSize: 11 }}>
                    {item.dish_id} · ₹{item.unit_price} · spice {item.spice_level}
                  </small>
                  <div className="qty-controls">
                    <button
                      className="qty-btn"
                      onClick={async () => setCart(await api.updateCartQty(item.dish_id, item.quantity - 1))}
                    >
                      <Minus size={12} />
                    </button>
                    <strong style={{ fontSize: 12 }}>{item.quantity}</strong>
                    <button
                      className="qty-btn"
                      onClick={async () => setCart(await api.updateCartQty(item.dish_id, item.quantity + 1))}
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="totals-box">
          <div className="total-row">
            <span>Subtotal</span>
            <span>₹{cart.subtotal}</span>
          </div>
          <div className="total-row">
            <span>Delivery fee</span>
            <span>{cart.delivery_fee === 0 && cart.subtotal > 0 ? "FREE" : `₹${cart.delivery_fee}`}</span>
          </div>
          <div className="total-row">
            <span>GST (5%)</span>
            <span>₹{cart.gst}</span>
          </div>
          <div className="total-row grand">
            <span>Total</span>
            <span>₹{cart.total}</span>
          </div>

          {cart.exceeds_budget && (
            <div style={{ color: "#fcd34d", fontSize: 11.5 }}>
              ⚠️ Exceeds your ₹{cart.user_budget} default budget
            </div>
          )}
          {cart.requires_high_value_confirmation && (
            <div style={{ color: "#fca5a5", fontSize: 11.5 }}>
              🛡️ Above ₹2,000 — requires second explicit confirmation
            </div>
          )}

          <button
            className="btn-primary"
            disabled={cart.items.length === 0}
            onClick={handlePreviewFromCart}
          >
            Preview Order &amp; Get Confirmation ID
          </button>
        </div>
      </aside>
    </div>
  );
}
