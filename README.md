# Twiggy Genie — AI Food Ordering over MCP

Order food safely from **120 restaurants** and **3,000 dishes** across 6 Indian cities — from **Genie** (Twiggy's streaming web agent) or **any MCP client** (Claude Desktop, Cursor, MCP Inspector).

Built as a single-origin TypeScript full-stack app (Express + React/Vite + `node:sqlite` + official `@modelcontextprotocol/sdk`).

---

## Feature Status

### Mandatory
- **M1 Auth & Profile**: Sign up, log in (`scrypt` salted password hashes + HS256 JWT), editable address, city, diet (`veg | jain | eggetarian | nonveg`), allergens, and default budget. Every cart and order is strictly isolated per user.
- **M2 Commerce API**: Search/filter (cuisine, veg/Jain, price, rating, spice, distance-based ETA = `prep_minutes + travel`), menus, single-restaurant carts, closed-restaurant rejection, and an order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` or `CANCELLED`).
- **M3 Remote MCP Server (`/mcp`)**: Stateless Streamable HTTP endpoint using `@modelcontextprotocol/sdk`, per-user Bearer token auth, typed Zod schemas for all 8 required tools:
  `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
  `place_order` strictly rejects missing, fake, wrong-user, expired, stale (cart changed), or already-used `confirmation_id` values.
- **M4 Genie Web Agent**: Streaming chat UI over the exact same MCP tools, visible collapsible tool-call trace, live cart panel, multi-turn edits (`"make it two"`, `"swap for something less spicy"`), single clarifying question when ambiguous, and mandatory preview + `"yes"` before ordering.
- **M5 Guardrails in Code**: Hard server-side blocks for user allergens (metadata + dish-name fallback), diet rules (`veg`, `jain`, `eggetarian`), closed restaurants, high-value double confirmation above **₹2,000**, and 3-layer prompt-injection defense against injected restaurant descriptions.
- **M6 Evals**: Reproducible script (`npm run eval`) executing all **40 sample intents** end-to-end.

### Good to Have & Bonus
- **G1 Streaming Tool-Call Trace**: Live SSE token stream + expandable MCP tool cards showing args, latency, and guardrail blocks.
- **G2 Preference Memory**: Summarizes past orders (`GET /api/preferences`, `"your usual?"`).
- **G3 Live Order Tracking in Chat**: SSE stream (`GET /api/orders/stream`) pushes status transitions straight into Genie chat and the Live Orders tab.
- **Bonus**: Browser Voice input/output (Web Speech API), Hinglish command support, time-of-day greetings, and shareable **Group Orders** (`/?group=CODE`).

---

## Automated Grader Contract

### 1. Get a fresh test user token (`POST /api/eval/token`)
```bash
curl -X POST https://<YOUR_LIVE_URL>/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `201 Created`:
```json
{ "token": "<JWT_BEARER_TOKEN>", "user": { ... } }
```

### 2. Connect any MCP client to `/mcp` (Streamable HTTP)
```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://<YOUR_LIVE_URL>/mcp",
      "headers": {
        "Authorization": "Bearer <JWT_BEARER_TOKEN>"
      }
    }
  }
}
```
Dataset IDs `R001`–`R120` and `D0001`–`D3000` are preserved exactly.

---

## Demo Test Logins (UI)
Password for all demo accounts: `twiggy-demo-password`

| Email | City | Diet | Blocked Allergens | Budget |
|---|---|---|---|---|
| `demo@twiggy.app` | Bengaluru | `veg` | `peanut` | ₹500 |
| `jain@twiggy.app` | Mumbai | `jain` | `gluten` | ₹600 |
| `nonveg@twiggy.app` | Chennai | `nonveg` | `shellfish` | ₹800 |

---

## Local Setup (Zero Cost)

Requires **Node.js 24+** (uses built-in `node:sqlite`, zero native compilation).

```bash
npm install
cp .env.example .env      # optional: add a free Gemini, Groq, or OpenRouter key
npm run seed              # seeds 120 restaurants & 3,000 dishes (also auto-runs on boot)
npm run build             # builds Vite client -> dist/client and server -> dist/server/index.js
npm start                 # serves UI + REST API + /mcp on http://localhost:3000
```

### Free LLM Keys (Optional)
Genie runs out of the box with zero API keys using its deterministic fallback agent (same 8 MCP tools and guardrails). To enable full LLM tool-calling at ₹0:
- **Google Gemini**: https://aistudio.google.com/apikey (`GEMINI_API_KEY`)
- **Groq**: https://console.groq.com/keys (`GROQ_API_KEY`)
- **OpenRouter (`:free` models)**: https://openrouter.ai/keys (`OPENROUTER_API_KEY`)

Set `LLM_PROVIDER=auto` (default) and paste any one key into `.env`.

### Deploy Free (Single Origin)
Includes [`Dockerfile`](Dockerfile) (`node:24-slim`) and [`render.yaml`](render.yaml) for zero-cost deployment on Render (or Railway/Koyeb/Fly.io).

---

## Tests & Eval Results (M6)

Run tests:
```bash
npm test      # 14/14 unit + live Streamable HTTP MCP contract & trap tests
npm run eval  # runs all 40 intents in data/intents.json -> evals/results.json
```

### Latest Measured Eval Run (40/40 intents)
| Metric | Value |
|---|---|
| Provider | `mock` (deterministic local agent over exact MCP tools) |
| Task success | **40 / 40 (100.0%)** |
| Constraint violations | **0** |
| Avg tool calls / intent | **3.08** |
| Avg latency | **11.3 ms** |
| Total estimated cost | **\$0.00** |

> **Honest note**: Numbers above are from the offline deterministic fallback agent. When you add a free Gemini or Groq key, re-run `npm run eval` and update this table with the live LLM numbers (latency & tool-call count will reflect real model inference).

### Notable Eval Bugs Found & Fixed
1. **Negation false-positive (`intent #1`)**: `"order something spicy under 300 ... no peanuts"` initially triggered the peanut-allergy *refusal* trap because `"peanut"` appeared in the prompt. Fixed `detectAllergenTrap()` to strip negation phrases (`"no peanuts"`, `"without dairy"`, `"peanut-free"`) before checking trap keywords — now returns *Mysore Masala Dosa (Regular)* (`D2114`, veg, spice 4/5, ₹272, 0 peanuts, ~24 min).
2. **Over-relaxed fallback (`intent #5`)**: `"order 10 paneer biryanis for the office"` in Pune fell back to `10× Gulab Jamun` because no exact `"paneer biryani"` string matched. Added progressive keyword relaxation (`"paneer biryani" → "biryani" → "paneer"`) so savory items are preferred while still triggering the > ₹2,000 double-confirmation guardrail.
3. **Remaining known limitation**: When `get_menu` returns 0 dishes for the full phrase `"paneer biryani"`, it relaxes to all safe dishes at that restaurant (`Jeera Rice` in Pune); scoring matches on word overlap inside `get_menu` is the next clean improvement. Also, Mumbai (`#20`) and Hyderabad (`#34`) have no tree-nut-free desserts under ₹150, so Genie correctly returns 0 unsafe cart items instead of violating the allergen rule.

---

## Security & Architecture
See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the system diagram, data model, confirmation-ID rationale, prompt-injection defense layers, and trade-offs.

---

## AI Usage Log
- Scaffolded initial repository layout, TypeScript types, Express routes, React UI, MCP server wiring, unit/contract tests, eval harness, and documentation with AI assistance (Antigravity / Gemini).
- All dataset exploration (identifying 9 closed restaurants and 8 prompt-injection descriptions), guardrail rules, eval bug fixes (`no peanuts` negation bug and fallback relaxation), and test runs were verified directly against the local server and official dataset.
