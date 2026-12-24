import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp } from "./helpers.js";

const TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];

let app: Awaited<ReturnType<typeof startTestApp>>;
const clients: Client[] = [];

beforeAll(async () => {
  app = await startTestApp();
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await app.stop();
});

async function token(profile: object = {}) {
  const res = await app.api
    .post("/api/eval/token")
    .send({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500, ...profile })
    .expect(200);
  return res.body.token as string;
}

async function connect(bearer: string, mode: "legacy" | "auto" = "auto") {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
    }),
  );
  clients.push(client);
  return client;
}

/** The SDK client also validates structured results against each tool's output schema. */
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[])[0]!.text;
  return { isError: result.isError === true, data: result.structuredContent as any, text };
}

describe("authentication", () => {
  it.each([
    ["no token", {}],
    ["a bad token", { Authorization: "Bearer nonsense" }],
  ])("returns 401 with %s", async (_name, headers) => {
    const res = await app.api
      .post("/mcp")
      .set(headers)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      .expect(401);
    expect(res.headers["www-authenticate"]).toContain("Bearer");
  });
});

describe.each(["legacy", "auto"] as const)("protocol negotiation: %s", (mode) => {
  it("lists exactly the eight tools, each with typed schemas", async () => {
    const client = await connect(await token(), mode);
    // Guards against both runs silently speaking the same protocol.
    expect(client.getProtocolEra()).toBe(mode === "auto" ? "modern" : "legacy");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
    for (const tool of tools) {
      expect(tool.outputSchema?.type).toBe("object");
      // An empty property schema would mean the type was lost in conversion.
      for (const property of Object.values(tool.inputSchema.properties ?? {})) {
        expect(property).toHaveProperty("type");
      }
    }
  });

  it("orders from search to tracking to cancellation", async () => {
    const client = await connect(await token({ allergens: ["peanuts"] }), mode);
    const found = await call(client, "search_restaurants", {
      max_price: 300,
      min_spice: 3,
      max_eta_minutes: 30,
      exclude_allergens: ["peanut"],
    });
    const dish = found.data.restaurants[0].dishes[0];

    const menu = await call(client, "get_menu", { restaurant_id: found.data.restaurants[0].restaurant_id });
    expect(menu.data.dishes).toHaveLength(25);

    await call(client, "add_to_cart", { dish_id: dish.dish_id, quantity: 1, max_total: 300 });
    const cart = await call(client, "view_cart");
    expect(cart.data).toMatchObject({ total: dish.price, profile: { allergens: ["peanut"] } });

    const preview = await call(client, "preview_order");
    const placed = await call(client, "place_order", { confirmation_id: preview.data.confirmation_id });
    expect(placed.data.status).toBe("PLACED");
    expect((await call(client, "track_order")).data.order_id).toBe(placed.data.order_id);
    const cancelled = await call(client, "cancel_order", { order_id: placed.data.order_id });
    expect(cancelled.data.status).toBe("CANCELLED");
  });
});

describe("tool safety", () => {
  it("reports failures as tool errors with a stable code", async () => {
    const client = await connect(await token({ diet: "jain" }));
    const blocked = await call(client, "add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toContain("DIET_BLOCKED");

    const forged = await call(client, "place_order", { confirmation_id: "made-up" });
    expect(forged.text).toContain("CONFIRMATION_INVALID");
  });

  it("rejects invalid arguments without running the tool", async () => {
    const client = await connect(await token());
    for (const [name, args] of [
      ["add_to_cart", { dish_id: "D0001", quantity: -1 }],
      ["add_to_cart", { quantity: 1 }],
      ["place_order", {}],
    ] as const) {
      expect((await call(client, name, args)).isError).toBe(true);
    }
    expect((await call(client, "view_cart")).data.items).toEqual([]);
  });

  it("keeps one user's cart, confirmation and orders from another", async () => {
    const mine = await connect(await token());
    const theirs = await connect(await token());
    await call(mine, "add_to_cart", { dish_id: "D0001", quantity: 1 });
    const preview = await call(mine, "preview_order");
    const id = preview.data.confirmation_id;

    expect((await call(theirs, "view_cart")).data.items).toEqual([]);
    expect((await call(theirs, "place_order", { confirmation_id: id })).text).toContain("CONFIRMATION_INVALID");
    const order = (await call(mine, "place_order", { confirmation_id: id })).data;
    expect((await call(theirs, "track_order", { order_id: order.order_id })).text).toContain("ORDER_NOT_FOUND");
    expect((await call(theirs, "cancel_order", { order_id: order.order_id })).text).toContain("ORDER_NOT_FOUND");
  });
});
