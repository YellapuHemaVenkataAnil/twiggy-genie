/** Orders for later and test-mode payments. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Order } from "../src/commerce/models.js";
import { inIndia } from "../src/commerce/schedule.js";
import { advanceOrders } from "../src/commerce/simulator.js";
import { bearer, startTestApp } from "./helpers.js";

const RULES = { enforceOpenHours: false, orderStepSeconds: 20 };
const HOUR = 60 * 60_000;
const inHours = (n: number) => inIndia(new Date(Date.now() + n * HOUR));
let app: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => {
  app = await startTestApp();
});
afterAll(() => app.stop());

async function customer() {
  const res = await app.api.post("/api/eval/token").send({ diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 });
  const auth = bearer(res.body.token);
  const me = {
    auth,
    set: (quantity: number) => app.api.put("/api/cart/items").set(auth).send({ dish_id: "D0001", quantity }).expect(200),
    preview: (deliver_at?: string) => app.api.post("/api/orders/preview").set(auth).send({ deliver_at }),
    place: (confirmation_id: string) => app.api.post("/api/orders").set(auth).send({ confirmation_id }),
    pay: (id: string, method = "UPI") => app.api.post(`/api/orders/${id}/pay`).set(auth).send({ method }),
    get: async (id: string) => (await app.api.get(`/api/orders/${id}`).set(auth).expect(200)).body,
    async order(deliver_at?: string) {
      const { body } = await me.preview(deliver_at).expect(200);
      return (await me.place(body.confirmation_id).expect(201)).body;
    },
  };
  await me.set(1);
  return me;
}

describe("orders for later", () => {
  it("waits, then arrives at the time the customer approved", async () => {
    const me = await customer();
    const at = inHours(5);
    const order = await me.order(at);
    expect(order.scheduled_for).toBe(at);
    const due = new Date(at).getTime();
    await advanceOrders(RULES, new Date(due - 5 * 60_000));
    expect((await me.get(order.order_id)).status).toBe("PLACED");
    for (let step = 3; step >= 0; step--) await advanceOrders(RULES, new Date(due - step * 20_000));
    expect((await me.get(order.order_id)).status).toBe("DELIVERED");
  });

  it("keeps the time when the cart changes, and drops it when asked", async () => {
    const me = await customer();
    const at = inHours(4);
    await me.preview(at).expect(200);
    await me.set(2);
    expect((await me.preview().expect(200)).body.deliver_at).toBe(at);
    expect((await me.preview("now").expect(200)).body.deliver_at).toBeNull();
    expect((await me.order()).scheduled_for).toBeNull();
  });

  it("needs a new yes when the time changes", async () => {
    const me = await customer();
    const first = (await me.preview(inHours(4)).expect(200)).body;
    await me.preview(inHours(6)).expect(200);
    await me.place(first.confirmation_id).expect(422);
  });

  it("refuses times that are too soon, too far or not times", async () => {
    const me = await customer();
    expect((await me.preview(inHours(0.1)).expect(422)).body.error.code).toBe("TIME_TOO_SOON");
    expect((await me.preview(inHours(-5)).expect(422)).body.error.code).toBe("TIME_TOO_SOON");
    expect((await me.preview(inHours(24 * 8)).expect(422)).body.error.code).toBe("TIME_TOO_FAR");
    for (const bad of ["tonight", "2026-13-45T99:99", ""]) await me.preview(bad).expect(400);
    // None of those was kept.
    expect((await me.preview().expect(200)).body.deliver_at).toBeNull();
  });

  it("lets go of a kept time once it has passed", async () => {
    const me = await customer();
    await me.preview(inHours(4)).expect(200);
    const { Cart } = await import("../src/commerce/models.js");
    await Cart.updateMany({ deliverAt: { $exists: true } }, { deliverAt: new Date() });
    await me.preview().expect(422);
    expect((await me.preview().expect(200)).body.deliver_at).toBeNull();
  });

  it("can be cancelled while it waits", async () => {
    const me = await customer();
    const { order_id } = await me.order(inHours(5));
    await app.api.post(`/api/orders/${order_id}/cancel`).set(me.auth).expect(200);
    await advanceOrders(RULES, new Date(Date.now() + 6 * HOUR));
    expect((await me.get(order_id)).status).toBe("CANCELLED");
  });
});

describe("test payments", () => {
  it("pays once, however often it is clicked", async () => {
    const me = await customer();
    const { order_id, payment } = await me.order();
    expect(payment.status).toBe("UNPAID");
    const all = await Promise.all([me.pay(order_id), me.pay(order_id), me.pay(order_id, "CARD")]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(new Set(all.map((r) => r.body.payment.reference)).size).toBe(1);
  });

  it("refunds on cancellation, and never takes money for a cancelled order", async () => {
    const me = await customer();
    const { order_id } = await me.order();
    await me.pay(order_id).expect(200);
    const cancelled = await app.api.post(`/api/orders/${order_id}/cancel`).set(me.auth).expect(200);
    expect(cancelled.body.payment.status).toBe("REFUNDED");
    await me.pay(order_id).expect(409);
  });

  it("is only for the customer's own order, and takes no card details", async () => {
    const me = await customer();
    const { order_id } = await me.order();
    await (await customer()).pay(order_id).expect(404);
    await me.pay(order_id, "CASH").expect(400);
    await app.api.post(`/api/orders/${order_id}/pay`).set(me.auth).send({ method: "CARD", number: "1" }).expect(400);
    await Order.updateOne({ _id: order_id }, { status: "DELIVERED" });
    await me.pay(order_id).expect(409);
  });

  it("shows orders from before payments existed", async () => {
    const me = await customer();
    const { order_id } = await me.order();
    await Order.collection.updateOne({ _id: (await Order.findById(order_id))!._id }, { $unset: { payment: 1, scheduledFor: 1 } });
    expect(await me.get(order_id)).toMatchObject({ scheduled_for: null, payment: { status: "UNPAID" } });
    await me.pay(order_id).expect(200);
  });
});
