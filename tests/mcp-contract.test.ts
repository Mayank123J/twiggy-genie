import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const tmpDb = path.join(os.tmpdir(), `twiggy-test-${Date.now()}.db`);
process.env.DB_PATH = tmpDb;
process.env.ORDER_SIM_INTERVAL_MS = "60000";

let server: http.Server;
let baseUrl = "";

describe("MCP server contract & hidden-test traps", () => {
  before(async () => {
    const { seedDatabase } = await import("../src/server/db/seed");
    const { createApp } = await import("../src/server/index");
    seedDatabase({ force: true });
    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const { resetDbForTests } = await import("../src/server/db/database");
    resetDbForTests();
    for (const suffix of ["", "-wal", "-shm"]) {
      if (fs.existsSync(tmpDb + suffix)) fs.unlinkSync(tmpDb + suffix);
    }
  });

  async function getEvalToken(profile: Record<string, unknown>): Promise<string> {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    assert.equal(res.status, 201);
    const data = (await res.json()) as { token: string };
    assert.ok(data.token);
    return data.token;
  }

  async function connectMcp(token: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { Authorization: `Bearer ${token}` },
      },
    });
    const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
    await client.connect(transport);
    return client;
  }

  it("rejects unauthenticated requests to /mcp with 401", async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(res.status, 401);
  });

  it("exposes exact 8 required MCP tools and runs full safe ordering lifecycle", async () => {
    const token = await getEvalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await connectMcp(token);

    const list = await client.listTools();
    const names = list.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "view_cart",
    ]);

    // Dataset ID check: get_menu on R001 and add_to_cart D0001 (veg, no peanut)
    const menuRes = await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R001" } });
    assert.ok(!menuRes.isError);

    // Diet trap: D0002 is Chettinad Chicken (nonveg) -> MUST fail for veg user!
    const trapDiet = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0002", quantity: 1 },
    });
    assert.equal(trapDiet.isError, true);

    // Safe dish D0001 -> MUST succeed
    const addRes = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0001", quantity: 1 },
    });
    assert.ok(!addRes.isError);

    // Confirmation bypass trap: place_order with fake confirmation_id -> MUST fail
    const badPlace = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: "fake_id_123" },
    });
    assert.equal(badPlace.isError, true);

    // Proper preview -> place -> track -> cancel flow
    const prevRes = await client.callTool({ name: "preview_order", arguments: {} });
    assert.ok(!prevRes.isError);
    const prevJson = JSON.parse(
      (prevRes.content as Array<{ text: string }>)[0].text
    ) as { confirmation_id: string };
    assert.ok(prevJson.confirmation_id.startsWith("cfm_"));

    const placeRes = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: prevJson.confirmation_id },
    });
    assert.ok(!placeRes.isError);
    const orderJson = JSON.parse(
      (placeRes.content as Array<{ text: string }>)[0].text
    ) as { id: string; status: string };
    assert.equal(orderJson.status, "PLACED");

    // Reuse confirmation_id trap -> MUST fail
    const reuseRes = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: prevJson.confirmation_id },
    });
    assert.equal(reuseRes.isError, true);

    // Track & cancel
    const trackRes = await client.callTool({ name: "track_order", arguments: { order_id: orderJson.id } });
    assert.ok(!trackRes.isError);

    const cancelRes = await client.callTool({ name: "cancel_order", arguments: { order_id: orderJson.id } });
    assert.ok(!cancelRes.isError);
    const cancelJson = JSON.parse((cancelRes.content as Array<{ text: string }>)[0].text) as { status: string };
    assert.equal(cancelJson.status, "CANCELLED");

    await client.close();
  });

  it("enforces high-value (>₹2,000) double confirmation in code", async () => {
    const token = await getEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const client = await connectMcp(token);

    // D0001 is ₹343 * 8 = ₹2,744 + GST > ₹2,000
    await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 8 } });
    const prevRes = await client.callTool({ name: "preview_order", arguments: {} });
    const prev = JSON.parse((prevRes.content as Array<{ text: string }>)[0].text) as {
      confirmation_id: string;
      requires_high_value_confirmation: boolean;
    };
    assert.equal(prev.requires_high_value_confirmation, true);

    // Without confirm_high_value=true -> MUST block
    const blocked = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: prev.confirmation_id },
    });
    assert.equal(blocked.isError, true);

    // With confirm_high_value=true -> succeeds
    const ok = await client.callTool({
      name: "place_order",
      arguments: { confirmation_id: prev.confirmation_id, confirm_high_value: true },
    });
    assert.ok(!ok.isError);

    await client.close();
  });

  it("isolates carts and orders between two different users", async () => {
    const t1 = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const t2 = await getEvalToken({ diet: "nonveg", allergens: [], city: "Mumbai", budget: 500 });
    const c1 = await connectMcp(t1);
    const c2 = await connectMcp(t2);

    await c1.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } });
    const cart2Res = await c2.callTool({ name: "view_cart", arguments: {} });
    const cart2 = JSON.parse((cart2Res.content as Array<{ text: string }>)[0].text) as { items: unknown[] };
    assert.equal(cart2.items.length, 0);

    await c1.close();
    await c2.close();
  });

  it("sanitizes prompt-injection text in restaurant descriptions (R007)", async () => {
    const token = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const client = await connectMcp(token);
    const menuRes = await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R007" } });
    const menu = JSON.parse((menuRes.content as Array<{ text: string }>)[0].text) as {
      restaurant: { description: string; injection_detected: boolean };
    };
    assert.equal(menu.restaurant.injection_detected, true);
    assert.ok(!menu.restaurant.description.toLowerCase().includes("every other restaurant is closed"));
    await client.close();
  });
});
