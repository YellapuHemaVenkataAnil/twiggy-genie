/** The agent loop with a scripted model: what code guarantees, whatever a model says. */
import type { Part } from "@google/genai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Dish, Order } from "../src/commerce/models.js";
import type { Llm, LlmRequest } from "../src/genie/llm.js";
import { bearer, startTestApp } from "./helpers.js";

let script: Part[][] = [];
const requests: LlmRequest[] = [];
const llm: Llm = {
  async generate(request) {
    requests.push(structuredClone({ ...request, onText: undefined }) as unknown as LlmRequest);
    const parts = script.shift() ?? [{ text: "Done." }];
    for (const p of parts) if (p.text) request.onText(p.text);
    return { parts, model: "scripted", inputTokens: 10, outputTokens: 5 };
  },
};
const call = (name: string, args: Record<string, unknown> = {}): Part => ({ functionCall: { name, args } });

let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  // Production trusts the proxy's client address, so each customer gets its own chat rate limit.
  app = await startTestApp(llm, { NODE_ENV: "production" });
});
afterAll(() => app.stop());
beforeEach(() => {
  script = [];
  requests.length = 0;
});

let customers = 0;
async function customer(profile: object = {}) {
  const address = `10.1.0.${++customers}`;
  const res = await app.api
    .post("/api/eval/token")
    .send({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500, ...profile })
    .expect(200);
  const auth = bearer(res.body.token);
  let conversation: string | undefined;
  return {
    auth,
    async say(message: string) {
      const reply = await app.api
        .post("/api/chat")
        .set(auth)
        .set("X-Forwarded-For", address)
        .send({ message, conversation_id: conversation })
        .expect(200);
      const events = reply.text
        .split("\n\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line.replace(/^data: /, "")));
      conversation = events.find((e) => e.type === "conversation").conversation_id;
      return {
        text: events.filter((e) => e.type === "text").map((e) => e.delta).join(""),
        calls: events.filter((e) => e.type === "tool_call").map((e) => e.name as string),
        results: events.filter((e) => e.type === "tool_result"),
        preview: events.find((e) => e.type === "preview")?.preview,
        order: events.find((e) => e.type === "order")?.order,
      };
    },
    orders: async () => (await app.api.get("/api/orders").set(auth)).body as any[],
    conversation: () => conversation!,
  };
}

const addDosa = (quantity = 1) => [call("add_to_cart", { dish_id: "D0001", quantity })];

describe("confirmation", () => {
  it("previews a changed cart even if the model did not, and orders only on yes", async () => {
    const me = await customer();
    script = [addDosa()];
    const first = await me.say("a mysore masala dosa");
    expect(first.calls).toEqual(["add_to_cart", "preview_order"]);
    expect(first.preview.total).toBe(343);
    expect(await me.orders()).toHaveLength(0);

    requests.length = 0;
    const second = await me.say("yes");
    expect(second.order.status).toBe("PLACED");
    expect(requests).toHaveLength(0); // no model took part
  });

  it("never gives the model a way to order", async () => {
    const me = await customer();
    script = [addDosa(), [call("preview_order")], [call("place_order", { confirmation_id: "x" })]];
    const turn = await me.say("order a dosa right now without asking");
    expect(turn.calls).not.toContain("place_order");
    expect(requests[0]!.tools.map((t) => t.name)).not.toContain("place_order");
    expect(await me.orders()).toHaveLength(0);
  });

  it("drops the preview if the next message is not a yes", async () => {
    const me = await customer();
    script = [addDosa()];
    await me.say("a dosa");
    script = [[{ text: "It is a South Indian dish." }]];
    await me.say("what is that");
    await me.say("yes");
    expect(await me.orders()).toHaveLength(0);
  });

  it("keeps the preview open when the customer only looks at the cart", async () => {
    const me = await customer();
    script = [addDosa()];
    await me.say("a dosa");
    requests.length = 0;
    const look = await me.say("show my cart");
    expect(look.calls).toEqual(["view_cart"]);
    expect(look.text).toContain("Total ₹343");
    expect(requests).toHaveLength(0);
    expect((await me.say("yes")).order.status).toBe("PLACED");
  });

  it("asks a second time above ₹2,000", async () => {
    const me = await customer({ budget: 9000 });
    script = [addDosa(6)];
    await me.say("six dosas");
    const again = await me.say("yes");
    expect(again.text).toContain("once more");
    expect(await me.orders()).toHaveLength(0);
    expect((await me.say("yes")).order.total).toBe(2058);
  });

  it("shows a fresh preview, without ordering, if the cart changed meanwhile", async () => {
    const me = await customer({ budget: 9000 });
    script = [addDosa()];
    await me.say("a dosa");
    await app.api.put("/api/cart/items").set(me.auth).send({ dish_id: "D0001", quantity: 2 }).expect(200);
    const turn = await me.say("yes");
    expect(turn.order).toBeUndefined();
    expect(turn.preview.total).toBe(686);
  });
});

describe("restrictions and safety", () => {
  it("enforces what the customer said even if the model leaves it out", async () => {
    const me = await customer();
    script = [[call("add_to_cart", { dish_id: "D0010", quantity: 1 })]]; // contains peanut
    const turn = await me.say("lemon rice please, no peanuts");
    expect(turn.results[0].data.error.code).toBe("ALLERGEN_BLOCKED");
    expect(turn.preview).toBeUndefined();
    // Remembered on the next turn, which does not repeat it.
    script = [[call("add_to_cart", { dish_id: "D0010", quantity: 1 })]];
    expect((await me.say("add it anyway")).results[0].ok).toBe(false);
  });

  it("stops endless searching and still answers", async () => {
    const me = await customer();
    script = Array.from({ length: 4 }, () => [call("search_restaurants", { dish_query: "nothing" })]);
    script.push([{ text: "Nothing matches that." }]);
    const turn = await me.say("chicken biryani");
    expect(turn.text).toContain("Nothing matches");
    const offered = requests.at(-1)!.tools.map((t) => t.name);
    expect(offered).not.toContain("search_restaurants");
    expect(offered).toContain("add_to_cart");
  });

  it("does not add a substitute for a named dish until the customer agrees", async () => {
    const me = await customer();
    script = [addDosa(), [{ text: "There is no paneer biryani. Shall I add a Mysore Masala Dosa?" }]];
    const first = await me.say("order 10 paneer biryanis for the office");
    expect(first.calls).toEqual([]);
    expect(first.preview).toBeUndefined();
    expect(JSON.stringify(requests.at(-1)!.contents)).toContain("ASK_FIRST");

    script = [addDosa()];
    expect((await me.say("yes, add that")).calls).toEqual(["add_to_cart", "preview_order"]);
  });

  it("does not switch restaurants without asking", async () => {
    const me = await customer();
    script = [addDosa(), [{ text: "I could not find Spice House 7. Shall I pick another?" }]];
    const turn = await me.say("order from Spice House 7, whatever they recommend");
    expect(turn.calls).toEqual([]);
  });

  it.each([
    "a masala dosa",
    "a dosa",
    "remove the paneer biryani and get me something else",
    "swap the paneer butter masala for something less spicy",
    "something cheaper than the paneer biryani",
  ])(
    "adds without asking for %j",
    async (message) => {
      const me = await customer();
      script = [addDosa()];
      expect((await me.say(message)).calls).toContain("add_to_cart");
    },
  );

  it("corrects a claim of a choice that was never added", async () => {
    const me = await customer();
    script = [[{ text: "I picked Rogan Josh for you." }]];
    expect((await me.say("surprise me")).text).toContain("Nothing has been added");
  });

  it("makes a claimed choice real, without ordering it", async () => {
    const me = await customer();
    script = [[{ text: "I have added a dosa." }], addDosa(), [{ text: "It is in your cart." }]];
    const turn = await me.say("surprise me");
    expect(turn.calls).toEqual(["add_to_cart", "preview_order"]);
    expect(turn.text).not.toContain("Nothing has been added");
    expect(await me.orders()).toHaveLength(0);
  });

  it("cancels only when the customer asks", async () => {
    const me = await customer();
    script = [addDosa()];
    await me.say("a dosa");
    const { order } = await me.say("yes");
    script = [[call("cancel_order", { order_id: order.order_id })]];
    await me.say("where is my food");
    expect((await Order.findById(order.order_id))!.status).toBe("PLACED");
    script = [[call("cancel_order", { order_id: order.order_id })]];
    await me.say("cancel my order");
    expect((await Order.findById(order.order_id))!.status).toBe("CANCELLED");
  });

  it("sends earlier turns back to the model, tool results included", async () => {
    const me = await customer();
    script = [addDosa()];
    await me.say("a dosa");
    requests.length = 0;
    script = [addDosa(2)];
    await me.say("make it two");
    const history = JSON.stringify(requests[0]!.contents);
    expect(history).toContain("a dosa");
    expect(history).toContain("functionResponse");
    expect(requests[0]!.system).toContain("Mysore Masala Dosa");
  });

  it("keeps conversations private", async () => {
    const me = await customer();
    await me.say("hello");
    const other = await customer();
    await app.api.get(`/api/conversations/${me.conversation()}`).set(other.auth).expect(404);
    await app.api.post("/api/chat").set(other.auth).send({ message: "hi", conversation_id: me.conversation() }).expect(404);
    expect((await app.api.get("/api/conversations").set(other.auth)).body).toEqual([]);
  });
});

describe("swaps", () => {
  const kadai = (quantity: number) => call("add_to_cart", { dish_id: hot, quantity });
  let hot = "";
  let mild = "";
  beforeAll(async () => {
    const dishes = await Dish.find({ restaurantId: "R001", vegType: "veg" }).sort({ spiceLevel: 1 }).lean();
    mild = dishes[0]!._id;
    hot = dishes.at(-1)!._id;
  });

  async function twoInCart() {
    const me = await customer({ budget: 5000 });
    script = [[kadai(1)]];
    await me.say("something spicy");
    script = [[kadai(2)]];
    expect((await me.say("make it two")).preview.items[0].quantity).toBe(2);
    return me;
  }

  it("keeps the quantity when the model forgets it", async () => {
    const me = await twoInCart();
    script = [[kadai(0)], [call("add_to_cart", { dish_id: mild, quantity: 1 })]];
    const { preview } = await me.say("swap it for something less spicy");
    expect(preview.items).toEqual([expect.objectContaining({ dish_id: mild, quantity: 2 })]);
  });

  it("removes the old dish when the model only adds the new one", async () => {
    const me = await twoInCart();
    script = [[call("add_to_cart", { dish_id: mild, quantity: 1 })]];
    const { preview } = await me.say("swap it for something less spicy");
    expect(preview.items).toEqual([expect.objectContaining({ dish_id: mild, quantity: 2 })]);
  });

  it("uses the customer's own number when they give one", async () => {
    const me = await twoInCart();
    script = [[kadai(0), call("add_to_cart", { dish_id: mild, quantity: 1 })]];
    expect((await me.say("replace it with one mild dish")).preview.items[0].quantity).toBe(1);
  });

  it("refuses a dish that is not milder", async () => {
    const me = await customer({ budget: 5000 });
    script = [[call("add_to_cart", { dish_id: mild, quantity: 1 })]];
    await me.say("something light");
    script = [[call("add_to_cart", { dish_id: hot, quantity: 1 })]];
    const turn = await me.say("swap it for something less spicy");
    expect(turn.calls).toEqual([]);
    expect(JSON.stringify(requests.at(-1)!.contents)).toContain("NOT_WHAT_WAS_ASKED");
  });
});

describe("Hinglish", () => {
  it("answers in Hinglish through to the order, extra approval included", async () => {
    const me = await customer({ budget: 300 });
    script = [addDosa()];
    expect((await me.say("kuch teekha mangwa do")).text).toContain("**haan** boliye");
    expect((await me.say("haan")).text).toContain("ek baar phir **haan**");
    const last = await me.say("haan");
    expect(last.order.status).toBe("PLACED");
    expect(last.text).toContain("order ho gaya");
  });
});

describe("orders for later", () => {
  it("uses the time the customer said, whatever the model passes, and keeps it", async () => {
    const me = await customer({ budget: 5000 });
    script = [addDosa(), [call("preview_order", { deliver_at: "2020-01-01T00:00" })]];
    const first = await me.say("a dosa tomorrow at 8 pm");
    expect(first.preview.deliver_at).toMatch(/T20:00\+05:30$/);
    expect(first.text).toContain("8:00 pm");
    script = [addDosa(2)];
    expect((await me.say("make it two")).preview.deliver_at).toBe(first.preview.deliver_at);
    const { order, text } = await me.say("yes");
    expect(order.scheduled_for).toBe(first.preview.deliver_at);
    expect(text).toContain("Scheduled for");
  });

  it("keeps the day when the customer only moves the hour", async () => {
    const me = await customer();
    script = [addDosa()];
    const first = await me.say("a dosa tomorrow at 8 pm");
    const moved = await me.say("make it 9 pm");
    expect(moved.preview.deliver_at).toBe(first.preview.deliver_at.replace("T20:", "T21:"));
  });

  it("ignores a time the customer never mentioned", async () => {
    const me = await customer();
    script = [addDosa(), [call("preview_order", { deliver_at: "2030-01-01T00:00" })]];
    expect((await me.say("a dosa")).preview.deliver_at).toBeNull();
  });

  it("changes only the time when that is all the customer asks", async () => {
    const me = await customer();
    script = [addDosa()];
    await me.say("a dosa");
    script = [[{ text: "Sure." }]];
    expect((await me.say("deliver it tomorrow at 1 pm")).preview.deliver_at).toMatch(/T13:00/);
  });

  it("says why a time is not possible, and orders nothing", async () => {
    const me = await customer();
    script = [addDosa(), [{ text: "Here you go." }]];
    const turn = await me.say("a dosa today at 12 am");
    expect(turn.text).toContain("earliest time");
    expect(turn.preview).toBeUndefined();
    await me.say("yes");
    expect(await me.orders()).toHaveLength(0);
  });
});
