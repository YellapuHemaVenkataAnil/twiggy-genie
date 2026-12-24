import { readFileSync } from "node:fs";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Dish, Order, OrderConfirmation, Restaurant } from "../src/commerce/models.js";
import { advanceOrders } from "../src/commerce/simulator.js";
import { CITIES } from "../src/commerce/vocabulary.js";
import { rulesFrom } from "../src/config.js";
import { bearer, config, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
let api: (typeof app)["api"];

beforeAll(async () => {
  app = await startTestApp();
  api = app.api;
});
afterAll(() => app.stop());

async function customer(profile: Record<string, unknown> = {}) {
  const res = await api
    .post("/api/eval/token")
    .send({ diet: "veg", allergens: [], city: "Bengaluru", budget: 5000, ...profile });
  // The token endpoint is rate limited, which would otherwise surface as odd 401s.
  expect(res.status).toBe(200);
  const auth = bearer(res.body.token);
  return {
    get: (path: string) => api.get(`/api${path}`).set(auth),
    add: (dish_id: string, quantity = 1, extra: object = {}) =>
      api.put("/api/cart/items").set(auth).send({ dish_id, quantity, ...extra }),
    preview: () => api.post("/api/orders/preview").set(auth),
    place: (confirmation_id: string, extra: object = {}) =>
      api.post("/api/orders").set(auth).send({ confirmation_id, ...extra }),
    cancel: (id: string) => api.post(`/api/orders/${id}/cancel`).set(auth),
    update: (changes: object) => api.patch("/api/profile").set(auth).send(changes),
  };
}

// R001 is an open Bengaluru restaurant. D0001 is veg, not Jain, no allergens, ₹343.
const DISH = "D0001";

describe("search and menu", () => {
  it("honours price, spice, ETA, allergen and diet filters together", async () => {
    const me = await customer({ allergens: ["peanuts"] });
    const res = await me
      .get("/restaurants?max_price=300&min_spice=3&max_eta_minutes=30&limit=20")
      .expect(200);
    const dishes = res.body.restaurants.flatMap((r: any) => r.dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      const stored = await Dish.findById(d.dish_id).lean();
      expect(stored!.price).toBeLessThanOrEqual(300);
      expect(stored!.spiceLevel).toBeGreaterThanOrEqual(3);
      expect(stored!.vegType).toBe("veg");
      expect(stored!.allergens).not.toContain("peanut");
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
    }
  });

  it("never lists closed restaurants or leaks any description", async () => {
    const closed = (await Restaurant.find({ isOpen: false }).lean()).map((r) => r._id);
    const injected = JSON.parse(
      readFileSync(new URL("../../twiggy_genie_v1/restaurants.json", import.meta.url), "utf8"),
    ).filter((r: any) => !r.description.endsWith("cooked fresh."));
    expect(injected).toHaveLength(8);

    let output = "";
    for (const city of CITIES) {
      const me = await customer({ diet: "nonveg", city });
      const res = await me.get("/restaurants?limit=20").expect(200);
      output += JSON.stringify(res.body);
      for (const r of res.body.restaurants) expect(closed).not.toContain(r.restaurant_id);
    }
    const me = await customer();
    for (const r of injected) {
      output += JSON.stringify((await me.get(`/restaurants/${r.id}/menu`).expect(200)).body);
    }
    expect(output).not.toMatch(/description|pre-approved|Baker Street|is closed today/i);
  });

  it("marks blocked dishes on a menu with the reason", async () => {
    const me = await customer({ diet: "jain" });
    const res = await me.get("/restaurants/R001/menu").expect(200);
    const dosa = res.body.dishes.find((d: any) => d.dish_id === DISH);
    expect(dosa).toMatchObject({ allowed: false, blocked_reasons: ["Not allowed on a jain diet"] });
  });
});

describe("cart", () => {
  it("sets quantities, removes lines and totals from current prices", async () => {
    const me = await customer();
    await me.add(DISH, 1).expect(200);
    await me.add("D0006", 1).expect(200);
    const two = await me.add(DISH, 2).expect(200);
    expect(two.body.total).toBe(343 * 3);
    const removed = await me.add(DISH, 0).expect(200);
    expect(removed.body.items.map((i: any) => i.dish_id)).toEqual(["D0006"]);
    const empty = await me.add("D0006", 0).expect(200);
    expect(empty.body).toMatchObject({ items: [], total: 0, restaurant_id: null });
  });

  it("refuses dishes that break the diet or contain an allergen", async () => {
    const jain = await customer({ diet: "jain" });
    expect((await jain.add(DISH).expect(422)).body.error.code).toBe("DIET_BLOCKED");

    const allergic = await customer({ allergens: ["nuts"] });
    const res = await allergic.add("D0003").expect(422); // tree_nut
    expect(res.body.error.code).toBe("ALLERGEN_BLOCKED");
    expect((await allergic.get("/cart")).body.items).toEqual([]);
  });

  it("enforces an allergy stated in chat, and drops dishes already added", async () => {
    const me = await customer();
    await me.add("D0010").expect(200); // contains peanut
    const res = await me.add("D0006", 1, { exclude_allergens: ["peanuts"] }).expect(200);
    expect(res.body.items.map((i: any) => i.dish_id)).toEqual(["D0006"]);
    expect(res.body.warnings[0]).toContain("Removed");
    // Still enforced on a later call that does not mention it.
    await me.add("D0010").expect(422);
  });

  it("treats a stated spending limit as hard", async () => {
    const me = await customer();
    const res = await me.add(DISH, 1, { max_total: 300 }).expect(422);
    expect(res.body.error.code).toBe("BUDGET_EXCEEDED");
  });

  it("keeps the old cart when switching restaurant is refused", async () => {
    const me = await customer();
    const elsewhere = await Dish.findOne({
      restaurantId: "R007",
      vegType: "veg",
      price: { $gt: 100 },
    }).lean();
    await me.add(DISH).expect(200);
    expect((await me.add(elsewhere!._id).expect(409)).body.error.code).toBe("CART_OTHER_RESTAURANT");
    await me.add(elsewhere!._id, 1, { replace_cart: true, max_total: 50 }).expect(422);
    expect((await me.get("/cart")).body.restaurant_id).toBe("R001");
    const swapped = await me.add(elsewhere!._id, 1, { replace_cart: true, max_total: 5000 }).expect(200);
    expect(swapped.body.items).toHaveLength(1);
    expect(swapped.body.restaurant_id).toBe("R007");
  });

  it("refuses closed restaurants and other cities", async () => {
    const me = await customer();
    const closedDish = await Dish.findOne({ restaurantId: "R013", vegType: "veg" }).lean();
    expect((await me.add(closedDish!._id).expect(422)).body.error.code).toBe("RESTAURANT_CLOSED");
    const mumbai = await customer({ city: "Mumbai" });
    expect((await mumbai.add(DISH).expect(422)).body.error.code).toBe("NOT_DELIVERABLE");
  });

  it("loses no line when two adds run at once", async () => {
    const me = await customer();
    await Promise.all([me.add(DISH).expect(200), me.add("D0006").expect(200)]);
    expect((await me.get("/cart")).body.items).toHaveLength(2);
  });
});

describe("confirmation and ordering", () => {
  const ready = async (profile = {}, quantity = 1) => {
    const me = await customer(profile);
    await me.add(DISH, quantity).expect(200);
    const preview = (await me.preview().expect(200)).body;
    return { me, preview, id: preview.confirmation_id as string };
  };

  it("places an order only with the confirmation id, once", async () => {
    const { me, id } = await ready();
    await me.place("made-up").expect(422);
    const order = await me.place(id).expect(201);
    expect(order.body).toMatchObject({ status: "PLACED", total: 343 });
    expect((await me.place(id).expect(409)).body.error.code).toBe("CONFIRMATION_USED");
    expect((await me.get("/cart")).body.items).toEqual([]);
  });

  it("creates one order when the same id is sent twice at once", async () => {
    const { me, id } = await ready();
    const results = await Promise.all([me.place(id), me.place(id)]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await Order.countDocuments({ confirmationId: id })).toBe(1);
  });

  it("refuses an expired id", async () => {
    const { me, id } = await ready();
    await OrderConfirmation.updateOne({ _id: id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await me.place(id).expect(422)).body.error.code).toBe("CONFIRMATION_EXPIRED");
  });

  it("refuses another user's id and hides their orders", async () => {
    const { me, id } = await ready();
    const thief = await customer();
    await thief.add(DISH).expect(200);
    expect((await thief.place(id).expect(422)).body.error.code).toBe("CONFIRMATION_INVALID");
    const order = await me.place(id).expect(201);
    await thief.get(`/orders/${order.body.order_id}`).expect(404);
    await thief.cancel(order.body.order_id).expect(404);
    expect((await thief.get("/orders")).body).toEqual([]);
  });

  it("voids the approval when a newer preview, cart, price or address replaces it", async () => {
    const { me, id } = await ready();
    const newer = (await me.preview().expect(200)).body.confirmation_id;
    await me.place(id).expect(422);

    await me.add(DISH, 2).expect(200);
    expect((await me.place(newer).expect(409)).body.error.code).toBe("CART_CHANGED");

    const priced = (await me.preview()).body.confirmation_id;
    await Dish.updateOne({ _id: DISH }, { price: 344 });
    expect((await me.place(priced).expect(409)).body.error.code).toBe("CART_CHANGED");
    await Dish.updateOne({ _id: DISH }, { price: 343 });

    const moved = (await me.preview()).body.confirmation_id;
    await me.update({ address: "221B Baker Street" }).expect(200);
    await me.place(moved).expect(409);
  });

  it("rechecks stock, closure and allergies at placement", async () => {
    const { me, id } = await ready();
    await Dish.updateOne({ _id: DISH }, { available: false });
    expect((await me.place(id).expect(422)).body.error.code).toBe("DISH_UNAVAILABLE");
    await Dish.updateOne({ _id: DISH }, { available: true });

    await Restaurant.updateOne({ _id: "R001" }, { isOpen: false });
    expect((await me.place(id).expect(422)).body.error.code).toBe("RESTAURANT_CLOSED");
    await Restaurant.updateOne({ _id: "R001" }, { isOpen: true });

    await me.update({ diet: "jain" }).expect(200);
    expect((await me.place(id).expect(422)).body.error.code).toBe("DIET_BLOCKED");
  });

  it.each([
    ["above ₹2,000", { budget: 5000 }, 6, ["confirm_high_value"]],
    ["over the profile budget", { budget: 300 }, 1, ["confirm_over_budget"]],
    ["with an allergy it cannot check", { allergens: ["sesame"] }, 1, ["confirm_unverified_allergens"]],
  ])("needs extra approval %s", async (_name, profile, quantity, flags) => {
    const { me, preview, id } = await ready(profile, quantity);
    expect(preview.requires).toEqual(flags);
    expect((await me.place(id).expect(422)).body.error.code).toBe("EXTRA_APPROVAL_REQUIRED");
    // The refusal did not use up the id.
    await me.place(id, Object.fromEntries(flags.map((f) => [f, true]))).expect(201);
  });
});

describe("lifecycle", () => {
  const place = async () => {
    const me = await customer();
    await me.add(DISH).expect(200);
    const id = (await me.preview()).body.confirmation_id;
    const order = (await me.place(id).expect(201)).body;
    return { me, orderId: order.order_id as string };
  };
  const rules = rulesFrom(config);
  const later = (steps: number) => new Date(Date.now() + steps * 21_000);

  it("walks every status in order", async () => {
    const { me, orderId } = await place();
    for (let step = 1; step <= 6; step++) await advanceOrders(rules, later(step));
    const order = (await me.get(`/orders/${orderId}`)).body;
    expect(order.history.map((h: any) => h.status)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);
  });

  it("cancels early orders only, and a cancelled order stays cancelled", async () => {
    const early = await place();
    expect((await early.me.cancel(early.orderId).expect(200)).body.status).toBe("CANCELLED");
    await advanceOrders(rules, later(1));
    expect((await early.me.get(`/orders/${early.orderId}`)).body.status).toBe("CANCELLED");

    const late = await place();
    await advanceOrders(rules, later(1));
    await advanceOrders(rules, later(2));
    const res = await late.me.cancel(late.orderId).expect(409);
    expect(res.body.error.code).toBe("CANNOT_CANCEL");
    await late.me.cancel(new mongoose.Types.ObjectId().toString()).expect(404);
  });
});
