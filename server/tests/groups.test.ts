/** Group orders by shared link, suggestions, and the checks on a preview. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GroupOrder, Restaurant } from "../src/commerce/models.js";
import { describeMoment, cityWeather, periodAt } from "../src/commerce/moment.js";
import { bearer, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
let ip = 0;
beforeAll(async () => {
  app = await startTestApp(undefined, { NODE_ENV: "production" });
});
afterAll(() => app.stop());

async function host(profile: object = {}, dish = "D0001") {
  const from = { "X-Forwarded-For": `10.9.0.${++ip}` };
  const res = await app.api.post("/api/eval/token").set(from)
    .send({ diet: "veg", allergens: [], city: "Bengaluru", budget: 5000, ...profile });
  const auth = bearer(res.body.token);
  const set = (dish_id: string, quantity: number, extra = {}) =>
    app.api.put("/api/cart/items").set(auth).send({ dish_id, quantity, ...extra });
  await set(dish, 1).expect(200);
  const code = (await app.api.post("/api/group").set(auth).expect(201)).body.group.code as string;
  return {
    auth,
    set,
    code,
    add: (dish_id: string, quantity = 1, name = "Ravi") =>
      app.api.post(`/api/groups/${code}/items`).set(from).send({ name, dish_id, quantity }),
    view: async () => (await app.api.get(`/api/groups/${code}`).set(from).expect(200)).body,
    remove: (id: string) => app.api.delete(`/api/groups/${code}/items/${id}`).set(from),
    cart: async () => (await app.api.get("/api/cart").set(auth)).body,
    preview: async () => (await app.api.post("/api/orders/preview").set(auth).expect(200)).body,
    place: (body: object) => app.api.post("/api/orders").set(auth).send(body),
  };
}
const lines = (cart: any) => Object.fromEntries(cart.items.map((i: any) => [i.dish_id, i.quantity]));

describe("group orders", () => {
  it("adds friends' dishes to the host's cart, and says who added what", async () => {
    const h = await host();
    await h.add("D0010", 2).expect(201);
    await h.add("D0001", 1, "Asha").expect(201);
    expect(lines(await h.cart())).toEqual({ D0001: 2, D0010: 2 });
    expect((await h.view()).items.map((i: any) => i.by)).toEqual(["Ravi", "Asha"]);
  });

  it("counts everyone when friends add at the same moment", async () => {
    const h = await host();
    const results = await Promise.all(["A", "B", "C", "D"].map((name) => h.add("D0001", 1, name)));
    const added = results.filter((r) => r.status === 201).length;
    expect(added).toBeGreaterThan(0);
    expect(lines(await h.cart()).D0001).toBe(1 + added);
    expect((await h.view()).items).toHaveLength(added);
  });

  it("keeps the host's allergy, diet and limit, without telling friends what they are", async () => {
    const h = await host({ allergens: ["peanut"] });
    expect((await h.view()).menu.some((d: any) => d.allergens.includes("peanut"))).toBe(false);
    const refused = await h.add("D0010").expect(422); // contains peanut
    expect(refused.body.error.message).not.toMatch(/peanut/i);
    await h.set("D0001", 1, { max_total: 400 }).expect(200);
    const over = await h.add("D0001").expect(422);
    expect(over.body.error.message).not.toContain("400");
    expect(lines(await h.cart())).toEqual({ D0001: 1 });
    expect(JSON.stringify(await h.view())).not.toMatch(/peanut|hostId|address|budget/i);
  });

  it("voids an open preview when a friend adds something", async () => {
    const h = await host();
    const { confirmation_id } = await h.preview();
    await h.add("D0001").expect(201);
    const refused = await h.place({ confirmation_id });
    expect(refused.body.error.code).toBe("CART_CHANGED");
  });

  it("closes once the host orders, and never touches the next cart", async () => {
    const h = await host();
    const { item_id } = (await h.add("D0001").expect(201)).body;
    const { confirmation_id } = await h.preview();
    await h.place({ confirmation_id }).expect(201);
    expect((await h.view()).open).toBe(false);
    await h.set("D0001", 1).expect(200);
    expect((await h.add("D0001").expect(409)).body.error.code).toBe("GROUP_CLOSED");
    await h.remove(item_id).expect(409);
    expect(lines(await h.cart())).toEqual({ D0001: 1 });
  });

  it("lets a friend remove only what they added", async () => {
    const h = await host();
    const { item_id } = (await h.add("D0001", 2).expect(201)).body;
    expect(JSON.stringify(await h.view())).not.toContain(item_id);
    await h.remove("made-up").expect(404);
    await h.remove(item_id).expect(204);
    await h.remove(item_id).expect(404);
    expect(lines(await h.cart())).toEqual({ D0001: 1 });
  });

  it("never takes the host's portion when a friend removes a dish the host had lowered", async () => {
    const h = await host(); // 1 portion of their own
    const { item_id } = (await h.add("D0001", 2).expect(201)).body;
    await h.set("D0001", 2).expect(200); // one of Ravi's goes
    expect((await h.view()).items).toEqual([expect.objectContaining({ by: "Ravi", quantity: 1 })]);
    await h.remove(item_id).expect(204);
    expect(lines(await h.cart())).toEqual({ D0001: 1 });
  });

  it("drops the newest friend first, and forgets a line that is fully gone", async () => {
    const h = await host();
    const ravi = (await h.add("D0001", 1).expect(201)).body.item_id;
    const asha = (await h.add("D0001", 1, "Asha").expect(201)).body.item_id;
    await h.set("D0001", 2).expect(200);
    expect((await h.view()).items.map((i: any) => i.by)).toEqual(["Ravi"]);
    await h.remove(asha).expect(404);
    expect(lines(await h.cart())).toEqual({ D0001: 2 });
    await h.remove(ravi).expect(204);
    expect(lines(await h.cart())).toEqual({ D0001: 1 });
  });

  it("leaves friends' lines alone when the host adds more or changes another dish", async () => {
    const h = await host();
    await h.add("D0001", 2).expect(201);
    await h.set("D0001", 5).expect(200);
    await h.set("D0010", 1).expect(200);
    await h.set("D0010", 0).expect(200);
    expect((await h.view()).items).toEqual([expect.objectContaining({ quantity: 2 })]);
  });

  it("forgets friends' dishes when the host empties the cart or states a new allergy", async () => {
    const h = await host();
    const { item_id } = (await h.add("D0001", 2).expect(201)).body;
    await app.api.delete("/api/cart").set(h.auth).expect(204);
    await h.set("D0001", 1).expect(200);
    await h.remove(item_id).expect(404);
    expect(lines(await h.cart())).toEqual({ D0001: 1 });

    await h.add("D0010").expect(201); // contains peanut
    await h.set("D0001", 1, { exclude_allergens: ["peanut"] }).expect(200);
    expect((await h.view()).items).toEqual([]);
  });

  it("refuses dishes from elsewhere, bad input, wrong codes and expired links", async () => {
    const h = await host();
    const other = (await Restaurant.findOne({ city: "Bengaluru", isOpen: true, _id: { $ne: "R001" } }))!._id;
    const { body } = await app.api.get(`/api/restaurants/${other}/menu`).set(h.auth);
    await h.add(body.dishes[0].dish_id).expect(404);
    await h.add("D0001", 0).expect(400);
    await h.add("D0001", 11).expect(400);
    await h.add("D0001", 1, "<script>").expect(400);
    await app.api.get("/api/groups/nope").expect(404);
    await app.api.get(`/api/groups/${"A".repeat(22)}`).expect(404);
    await GroupOrder.updateOne({ _id: h.code }, { expiresAt: new Date(0) });
    expect((await h.view()).open).toBe(false);
    await h.add("D0001").expect(409);
    // The host can start again after it expired.
    const again = await app.api.post("/api/group").set(h.auth).expect(201);
    expect(again.body.group.code).not.toBe(h.code);
  });

  it("needs a dish in the cart, and gives the same link when asked twice", async () => {
    const h = await host();
    expect((await app.api.post("/api/group").set(h.auth)).body.group.code).toBe(h.code);
    await app.api.delete("/api/cart").set(h.auth).expect(204);
    expect((await h.view()).open).toBe(false);
    await app.api.post("/api/group").set(h.auth).expect(422);
    await app.api.post("/api/group").expect(401);
  });
});

it("shows the checks a preview passed", async () => {
  const h = await host({ allergens: ["peanut", "nuts"] });
  await h.set("D0001", 1, { max_total: 400 }).expect(200);
  expect((await h.preview()).checks).toEqual([
    "Every dish fits a veg diet",
    "No dish lists peanut, tree nut",
    "Within your ₹400 limit",
    expect.stringContaining("is open"),
  ]);
});

describe("suggestions", () => {
  it("offers only dishes the customer can order within budget", async () => {
    const h = await host({ allergens: ["dairy", "gluten"], budget: 300 });
    const { ideas, moment } = (await app.api.get("/api/suggestions").set(h.auth).expect(200)).body;
    expect(moment).toContain("Bengaluru");
    expect(ideas.length).toBeGreaterThan(0);
    for (const idea of ideas) {
      expect(idea.price).toBeLessThanOrEqual(300);
      const there = await app.api.get("/api/restaurants").set(h.auth).query({ dish_query: idea.dish, sort_by: "price", limit: 20 });
      const same = there.body.restaurants.find((r: any) => r.name === idea.restaurant_name);
      expect(idea.price).toBe(same.cheapest_price);
      await h.set(idea.dish_id, 1, { replace_cart: true }).expect(200);
    }
  });

  it("knows the time in India", () => {
    expect(periodAt(new Date("2026-12-25T02:30:00Z"))).toBe("breakfast"); // 08:00
    expect(periodAt(new Date("2026-12-25T07:00:00Z"))).toBe("lunch"); // 12:30
    expect(periodAt(new Date("2026-12-25T18:00:00Z"))).toBe("late night"); // 23:30
  });

  it("reads the weather once, and does without it when the service fails", async () => {
    let calls = 0;
    const rainy = cityWeather((async () => {
      calls++;
      return Response.json({ current: { temperature_2m: 24.4, precipitation: 1.2 } });
    }) as typeof fetch);
    expect(describeMoment("Mumbai", "snack", await rainy("Mumbai"))).toBe("snack time in Mumbai, 24°C and rainy");
    await rainy("Mumbai");
    expect(calls).toBe(2); // one per service, then remembered
    const one = cityWeather((async (url: string) =>
      url.includes("open-meteo")
        ? new Response("too many", { status: 429 })
        : Response.json({ current_condition: [{ temp_C: "35", precipMM: "0.0" }] })) as unknown as typeof fetch);
    expect(describeMoment("Mumbai", "snack", await one("Mumbai"))).toBe("snack time in Mumbai, 35°C and hot");
    const down = cityWeather((async () => { throw new Error("down"); }) as typeof fetch);
    expect(describeMoment("Mumbai", "snack", await down("Mumbai"))).toBe("snack time in Mumbai");
  });
});
