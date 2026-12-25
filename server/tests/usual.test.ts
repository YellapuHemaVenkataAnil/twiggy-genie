/** "Your usual" from past orders, and why a search came back empty. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Dish } from "../src/commerce/models.js";
import { bearer, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.stop());

async function customer(profile: object = {}) {
  const res = await app.api
    .post("/api/eval/token")
    .send({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500, ...profile })
    .expect(200);
  const auth = bearer(res.body.token);
  return {
    async order(dish: string, quantity = 1) {
      await app.api.put("/api/cart/items").set(auth).send({ dish_id: dish, quantity, replace_cart: true }).expect(200);
      const preview = await app.api.post("/api/orders/preview").set(auth).expect(200);
      const approvals = Object.fromEntries(preview.body.requires.map((flag: string) => [flag, true]));
      const placed = await app.api
        .post("/api/orders")
        .set(auth)
        .send({ confirmation_id: preview.body.confirmation_id, ...approvals });
      expect(placed.status).toBeLessThan(300);
      return placed.body.order_id as string;
    },
    usual: async () => (await app.api.get("/api/cart").set(auth).expect(200)).body.usual,
    profile: (change: object) => app.api.patch("/api/profile").set(auth).send(change).expect(200),
    cancel: (id: string) => app.api.post(`/api/orders/${id}/cancel`).set(auth).expect(200),
    search: async (query: object) => (await app.api.get("/api/restaurants").set(auth).query(query).expect(200)).body,
  };
}

describe("your usual", () => {
  it("is nothing before the first order", async () => {
    expect(await (await customer()).usual()).toBeNull();
  });

  it("is the basket ordered most often, not simply the latest", async () => {
    const me = await customer();
    await me.order("D0001", 2);
    await me.order("D0001", 2);
    await me.order("D0010");
    const usual = await me.usual();
    expect(usual).toMatchObject({ times_ordered: 2, items: [{ dish_id: "D0001", quantity: 2 }] });
  });

  it("ignores cancelled orders", async () => {
    const me = await customer();
    await me.cancel(await me.order("D0001"));
    expect(await me.usual()).toBeNull();
  });

  it("never offers a dish the profile no longer allows", async () => {
    const me = await customer();
    const dish = (await Dish.findOne({ _id: "D0010" }).lean())!;
    await me.order(dish._id);
    expect((await me.usual()).items[0].dish_id).toBe(dish._id);
    await me.profile({ allergens: ["peanut"] });
    expect(await me.usual()).toBeNull();
  });

  it("belongs to one customer only", async () => {
    await (await customer()).order("D0001");
    expect(await (await customer()).usual()).toBeNull();
  });
});

describe("an empty search says why", () => {
  it("blames the allergy or diet, not the menu", async () => {
    const me = await customer({ city: "Pune", allergens: ["soy"] });
    const found = await me.search({ cuisine: "Chinese" });
    expect(found.total_matches).toBe(0);
    expect(found.no_match_reason).toContain("Pune does have Chinese dishes, but none is safe");
    expect(found.no_match_reason).toContain("Contains soy");
  });

  it("blames the price limit and says the cheapest", async () => {
    const found = await (await customer()).search({ max_price: 1 });
    expect(found.no_match_reason).toMatch(/none under ₹1 \(the cheapest is ₹\d+\)/);
  });

  it("says when no dish has that name", async () => {
    const found = await (await customer()).search({ dish_query: "sushi" });
    expect(found.no_match_reason).toContain('No open restaurant in Bengaluru has "sushi" dishes');
  });

  it("says nothing when there are results", async () => {
    expect((await (await customer()).search({})).no_match_reason).toBeUndefined();
  });
});
