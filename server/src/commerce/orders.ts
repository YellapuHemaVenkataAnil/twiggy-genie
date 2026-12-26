import { randomUUID } from "node:crypto";
import mongoose, { type HydratedDocument } from "mongoose";
import type { z } from "zod";
import { AppError } from "../errors.js";
import { priceCart } from "./cart.js";
import { constraintsFor } from "./catalog.js";
import { acceptsOrders, type Rules } from "./delivery.js";
import { HIGH_VALUE_LIMIT } from "./guardrails.js";
import type { placeOrderInput } from "./inputs.js";
import { Cart, GroupOrder, Order, OrderConfirmation, Restaurant, type OrderRecord } from "./models.js";
import { assertDeliverable, CONFIRMATION_TTL_MS, inIndia, parseDeliverAt } from "./schedule.js";
import { CANCELLABLE } from "./status.js";
import type { UserDoc } from "./users.js";

type PricedCart = Awaited<ReturnType<typeof priceCart>>;

/** Everything the customer approved. Any difference at placement voids the approval. */
function fingerprint(user: UserDoc, cart: PricedCart): string {
  const items = cart.items
    .map((i) => [i.dish_id, i.quantity, i.price])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify([
    cart.restaurant_id,
    items,
    cart.total,
    user.address,
    user.location.lat,
    user.location.lng,
    cart.deliver_at,
  ]);
}

function assertOrderable(cart: PricedCart) {
  if (cart.items.length === 0) throw new AppError(422, "CART_EMPTY", "The cart is empty");
  const [problem] = cart.problems;
  if (problem) throw new AppError(422, problem.code, problem.message);
}

/** `deliverAt` is kept on the cart, so a later preview of the same cart keeps the time. "now" clears it. */
export async function previewOrder(user: UserDoc, rules: Rules, deliverAt?: string, now = new Date()) {
  const cartDoc = await Cart.findOne({ userId: user._id });
  let cart = await priceCart(user, rules, cartDoc);
  assertOrderable(cart);

  const at = deliverAt === undefined ? cartDoc!.deliverAt : parseDeliverAt(deliverAt);
  const saveTime = (time?: Date | null) =>
    Cart.updateOne({ _id: cartDoc!._id }, time ? { $set: { deliverAt: time } } : { $unset: { deliverAt: 1 } });
  if (at) {
    try {
      assertDeliverable(at, cart.eta_minutes!, now);
      const restaurant = await Restaurant.findById(cart.restaurant_id).lean();
      if (!acceptsOrders(restaurant!, rules, at)) {
        throw new AppError(422, "RESTAURANT_CLOSED", `${cart.restaurant_name} is closed at that time`);
      }
    } catch (error) {
      // A time kept from earlier that no longer works must not block every preview from now on.
      if (deliverAt === undefined) await saveTime();
      throw error;
    }
  }
  if (deliverAt !== undefined) {
    await saveTime(at);
    cart = { ...cart, deliver_at: at ? inIndia(at) : null };
  }

  const requires: ("confirm_high_value" | "confirm_over_budget" | "confirm_unverified_allergens")[] = [];
  const unverified = [...user.unverifiedAllergens, ...(cartDoc?.constraints.unverified ?? [])];
  if (cart.total > HIGH_VALUE_LIMIT) requires.push("confirm_high_value");
  if (cart.total > user.budget) requires.push("confirm_over_budget");
  if (unverified.length > 0) requires.push("confirm_unverified_allergens");

  // What code has just verified, so the customer can see it rather than trust a sentence from a model.
  const { diets, allergens } = constraintsFor(user, {
    diets: cartDoc?.constraints.diets,
    allergens: cartDoc?.constraints.allergens,
  });
  const strict = [...new Set(diets)].filter((diet) => diet !== "nonveg");
  const checks = [
    ...strict.map((diet) => `Every dish fits a ${diet} diet`),
    ...(allergens.length > 0
      ? [`No dish lists ${[...new Set(allergens)].map((a) => a.replace("_", " ")).join(", ")}`]
      : []),
    ...(cart.max_total !== null ? [`Within your ₹${cart.max_total} limit`] : []),
    `${cart.restaurant_name} is open`,
  ];

  // Only the newest preview can be used.
  await OrderConfirmation.deleteMany({ userId: user._id, usedAt: null });
  const confirmation = await OrderConfirmation.create({
    _id: randomUUID(),
    userId: user._id,
    fingerprint: fingerprint(user, cart),
    requires,
    expiresAt: new Date(now.getTime() + CONFIRMATION_TTL_MS),
  });

  return {
    confirmation_id: confirmation._id,
    expires_at: confirmation.expiresAt.toISOString(),
    restaurant_id: cart.restaurant_id,
    restaurant_name: cart.restaurant_name,
    items: cart.items,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    deliver_at: cart.deliver_at,
    delivery_address: user.address,
    warnings: cart.warnings,
    checks,
    requires,
  };
}

export async function placeOrder(
  user: UserDoc,
  rules: Rules,
  input: z.infer<typeof placeOrderInput>,
) {
  // Filtering by owner makes another user's id indistinguishable from a made-up one.
  const confirmation = await OrderConfirmation.findOne({
    _id: input.confirmation_id,
    userId: user._id,
  });
  if (!confirmation) {
    throw new AppError(422, "CONFIRMATION_INVALID", "Unknown confirmation id. Call preview_order");
  }
  if (confirmation.usedAt) {
    throw new AppError(409, "CONFIRMATION_USED", "That confirmation id was already used");
  }
  if (confirmation.expiresAt.getTime() <= Date.now()) {
    throw new AppError(422, "CONFIRMATION_EXPIRED", "The preview expired. Call preview_order again");
  }

  const cartDoc = await Cart.findOne({ userId: user._id });
  const cart = await priceCart(user, rules, cartDoc);
  assertOrderable(cart);
  if (!cartDoc || fingerprint(user, cart) !== confirmation.fingerprint) {
    throw new AppError(
      409,
      "CART_CHANGED",
      "The cart, prices or address changed since the preview. Call preview_order again",
    );
  }

  const missing = confirmation.requires.filter((flag) => input[flag as keyof typeof input] !== true);
  if (missing.length > 0) {
    throw new AppError(
      422,
      "EXTRA_APPROVAL_REQUIRED",
      `Ask the user to approve, then retry with ${missing.join(", ")} set to true. ` +
        cart.warnings.join(". "),
    );
  }

  let placed: HydratedDocument<OrderRecord> | undefined;
  await mongoose.connection.transaction(async (session) => {
    const now = new Date();
    const step = rules.orderStepSeconds * 1000;
    const scheduledFor = cart.deliver_at ? new Date(cart.deliver_at) : null;
    // The claim is atomic, so of two concurrent calls only one can win.
    const claimed = await OrderConfirmation.findOneAndUpdate(
      { _id: confirmation._id, userId: user._id, usedAt: null, expiresAt: { $gt: now } },
      { usedAt: now },
      { session, returnDocument: "after" },
    );
    if (!claimed) {
      throw new AppError(409, "CONFIRMATION_USED", "That confirmation id was already used");
    }
    const removed = await Cart.deleteOne({ _id: cartDoc._id, __v: cartDoc.__v }, { session });
    if (removed.deletedCount !== 1) {
      throw new AppError(409, "CART_CHANGED", "The cart changed. Call preview_order again");
    }
    const [order] = await Order.create(
      [
        {
          userId: user._id,
          confirmationId: confirmation._id,
          restaurantId: cart.restaurant_id!,
          restaurantName: cart.restaurant_name!,
          items: cart.items.map((i) => ({
            dishId: i.dish_id,
            name: i.name,
            price: i.price,
            quantity: i.quantity,
          })),
          total: cart.total,
          address: user.address,
          etaMinutes: cart.eta_minutes!,
          status: "PLACED",
          history: [{ status: "PLACED", at: now }],
          scheduledFor,
          // A scheduled order waits, then takes the simulator's remaining three steps to arrive on time.
          nextTransitionAt: new Date(Math.max(now.getTime() + step, (scheduledFor?.getTime() ?? 0) - 3 * step)),
        },
      ],
      { session },
    );
    await GroupOrder.updateMany({ hostId: user._id, open: true }, { open: false }, { session });
    placed = order;
  });
  return publicOrder(placed!);
}

export function publicOrder(order: HydratedDocument<OrderRecord>) {
  return {
    order_id: order.id as string,
    status: order.status,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurantName,
    items: order.items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
    })),
    total: order.total,
    delivery_address: order.address,
    eta_minutes: order.etaMinutes,
    scheduled_for: order.scheduledFor ? inIndia(order.scheduledFor) : null,
    payment: {
      status: order.payment?.status ?? ("UNPAID" as const),
      method: order.payment?.method ?? null,
      reference: order.payment?.reference ?? null,
    },
    placed_at: order.history[0]!.at.toISOString(),
    history: order.history.map((h) => ({ status: h.status, at: h.at.toISOString() })),
    can_cancel: (CANCELLABLE as readonly string[]).includes(order.status),
  };
}

const notFound = () => new AppError(404, "ORDER_NOT_FOUND", "No such order");
const isOrderId = (id: string) => /^[a-f0-9]{24}$/i.test(id);

/** Without an id, the latest order. */
export async function trackOrder(user: UserDoc, orderId?: string) {
  if (orderId !== undefined && !isOrderId(orderId)) throw notFound();
  const order = await Order.findOne({
    userId: user._id,
    ...(orderId ? { _id: orderId } : {}),
  }).sort({ createdAt: -1 });
  if (!order) throw notFound();
  return publicOrder(order);
}

export async function listOrders(user: UserDoc) {
  const orders = await Order.find({ userId: user._id }).sort({ createdAt: -1 }).limit(50);
  return orders.map(publicOrder);
}

export async function cancelOrder(user: UserDoc, orderId: string) {
  if (!isOrderId(orderId)) throw notFound();
  // One conditional write, so the simulator cannot move the order in between.
  const cancelled = await Order.findOneAndUpdate(
    { _id: orderId, userId: user._id, status: { $in: [...CANCELLABLE] } },
    {
      $set: { status: "CANCELLED", nextTransitionAt: null },
      $push: { history: { status: "CANCELLED", at: new Date() } },
    },
    { returnDocument: "after" },
  );
  if (cancelled) {
    // Nobody can pay a cancelled order, so this sees every payment there will be.
    const refunded = await Order.findOneAndUpdate(
      { _id: orderId, "payment.status": "PAID" },
      { $set: { "payment.status": "REFUNDED" } },
      { returnDocument: "after" },
    );
    return publicOrder(refunded ?? cancelled);
  }

  const order = await trackOrder(user, orderId);
  throw new AppError(409, "CANNOT_CANCEL", `An order that is ${order.status} cannot be cancelled`);
}
