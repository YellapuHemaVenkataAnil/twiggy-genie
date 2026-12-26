import type { HydratedDocument } from "mongoose";
import type { z } from "zod";
import { AppError } from "../errors.js";
import { constraintsFor } from "./catalog.js";
import { acceptsOrders, etaMinutes, type Rules } from "./delivery.js";
import { quantitiesOf, trimGroupLines } from "./group-lines.js";
import { blockReasons, HIGH_VALUE_LIMIT } from "./guardrails.js";
import type { addToCartInput } from "./inputs.js";
import { Cart, Dish, Restaurant, type CartRecord } from "./models.js";
import { inIndia } from "./schedule.js";
import type { UserDoc } from "./users.js";
import { normalizeAllergens } from "./vocabulary.js";

const WRITE_ATTEMPTS = 5;

export type CartDoc = HydratedDocument<CartRecord>;

// Cart lines have no _id, so they are removed by position.
function removeLine(cart: CartDoc, dishId: string): void {
  const index = cart.items.findIndex((i) => i.dishId === dishId);
  if (index >= 0) cart.items.splice(index, 1);
}

function cartConstraints(user: UserDoc, cart: CartDoc | null) {
  return constraintsFor(user, {
    diets: cart?.constraints.diets,
    allergens: cart?.constraints.allergens,
    unverified: cart?.constraints.unverified,
  });
}

/**
 * Prices and checks a cart from current data. Nothing is cached on the cart, so
 * a price, stock or profile change shows up here.
 */
export async function priceCart(user: UserDoc, rules: Rules, cart: CartDoc | null) {
  const constraints = cartConstraints(user, cart);
  const restaurant = cart?.restaurantId
    ? await Restaurant.findById(cart.restaurantId).lean()
    : null;
  const dishes = await Dish.find({ _id: { $in: cart?.items.map((i) => i.dishId) ?? [] } }).lean();

  const problems: { code: string; message: string }[] = [];
  if (restaurant && !acceptsOrders(restaurant, rules)) {
    problems.push({ code: "RESTAURANT_CLOSED", message: `${restaurant.name} is closed` });
  }
  if (restaurant && restaurant.city !== user.city) {
    problems.push({ code: "NOT_DELIVERABLE", message: `${restaurant.name} is not in ${user.city}` });
  }

  const items = (cart?.items ?? []).map((item) => {
    const dish = dishes.find((d) => d._id === item.dishId);
    if (!dish || !dish.available) {
      problems.push({ code: "DISH_UNAVAILABLE", message: `${dish?.name ?? item.dishId} is out of stock` });
    }
    for (const reason of dish ? blockReasons(dish, constraints) : []) {
      problems.push({ code: reason.code, message: `${dish!.name}: ${reason.message}` });
    }
    const price = dish?.price ?? 0;
    return {
      dish_id: item.dishId,
      name: dish?.name ?? item.dishId,
      price,
      quantity: item.quantity,
      line_total: price * item.quantity,
    };
  });

  const total = items.reduce((sum, i) => sum + i.line_total, 0);
  const maxTotal = cart?.constraints.maxTotal ?? undefined;
  if (maxTotal !== undefined && total > maxTotal) {
    problems.push({ code: "BUDGET_EXCEEDED", message: `Total ₹${total} is over your limit of ₹${maxTotal}` });
  }

  const warnings: string[] = [];
  if (total > user.budget) warnings.push(`Total ₹${total} is over your usual budget of ₹${user.budget}`);
  if (total > HIGH_VALUE_LIMIT) warnings.push(`Total is above ₹${HIGH_VALUE_LIMIT} and needs extra approval`);
  if (items.length > 0 && constraints.unverifiedAllergens.length > 0) {
    warnings.push(
      `Menu data cannot confirm these are absent: ${[...new Set(constraints.unverifiedAllergens)].join(", ")}`,
    );
  }

  return {
    restaurant_id: restaurant?._id ?? null,
    restaurant_name: restaurant?.name ?? null,
    items,
    total,
    eta_minutes:
      restaurant && dishes.length > 0
        ? etaMinutes(Math.max(...dishes.map((d) => d.prepMinutes)), restaurant.location, user.location)
        : null,
    max_total: maxTotal ?? null,
    deliver_at: cart?.deliverAt ? inIndia(cart.deliverAt) : null,
    warnings,
    problems,
  };
}

export async function viewCart(user: UserDoc, rules: Rules) {
  return priceCart(user, rules, await Cart.findOne({ userId: user._id }));
}

export async function clearCart(user: UserDoc): Promise<void> {
  const removed = await Cart.findOneAndDelete({ userId: user._id }).lean();
  if (removed) await trimGroupLines(user._id, quantitiesOf(removed.items), new Map());
}

/** A change relative to what is in the cart now, allowed only while it holds this restaurant. */
interface Relative {
  restaurantId: string;
  delta: number;
}
const MAX_QUANTITY = 50;

async function applyChange(user: UserDoc, rules: Rules, input: z.infer<typeof addToCartInput>, by?: Relative) {
  const dish = await Dish.findById(input.dish_id).lean();
  if (!dish) throw new AppError(404, "DISH_NOT_FOUND", "No such dish");

  const cart = (await Cart.findOne({ userId: user._id })) ?? new Cart({ userId: user._id });
  const before = quantitiesOf(cart.items);
  const save = async () => {
    await cart.save();
    // A friend's own change already keeps the group's record right.
    if (!by) await trimGroupLines(user._id, before, quantitiesOf(cart.items));
  };
  let { quantity } = input;
  if (by) {
    if (cart.restaurantId !== by.restaurantId) {
      throw new AppError(409, "GROUP_CLOSED", "The host is not ordering from this restaurant any more");
    }
    if (dish.restaurantId !== by.restaurantId) throw new AppError(404, "DISH_NOT_FOUND", "No such dish");
    quantity = Math.max(0, (cart.items.find((i) => i.dishId === dish._id)?.quantity ?? 0) + by.delta);
    if (quantity > MAX_QUANTITY) throw new AppError(422, "TOO_MANY", `At most ${MAX_QUANTITY} of one dish`);
  }
  const notes: string[] = [];

  // Constraints stated in chat are saved first, so they hold even if this add is refused.
  const excluded = normalizeAllergens(input.exclude_allergens ?? []);
  const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];
  cart.set({
    "constraints.diets": union(cart.constraints.diets, input.diet ? [input.diet] : []),
    "constraints.allergens": union(cart.constraints.allergens, excluded.allergens),
    "constraints.unverified": union(cart.constraints.unverified, excluded.unverified),
  });
  if (input.max_total !== undefined) cart.set("constraints.maxTotal", input.max_total);

  const constraints = cartConstraints(user, cart);
  const held = await Dish.find({ _id: { $in: cart.items.map((i) => i.dishId) } }).lean();
  for (const other of held) {
    if (blockReasons(other, constraints).length > 0) {
      removeLine(cart, other._id);
      notes.push(`Removed ${other.name}: it breaks your diet or allergy rules`);
    }
  }

  const refuse = async (status: number, code: string, message: string) => {
    if (cart.items.length === 0) cart.restaurantId = undefined;
    await save();
    throw new AppError(status, code, message);
  };

  const line = cart.items.find((i) => i.dishId === dish._id);
  if (quantity === 0) {
    removeLine(cart, dish._id);
  } else {
    const [reason] = blockReasons(dish, constraints);
    if (reason) await refuse(422, reason.code, `${dish.name}: ${reason.message}`);
    if (!dish.available) await refuse(422, "DISH_UNAVAILABLE", `${dish.name} is out of stock`);

    const restaurant = await Restaurant.findById(dish.restaurantId).lean();
    if (!restaurant || !acceptsOrders(restaurant, rules)) {
      await refuse(422, "RESTAURANT_CLOSED", `${restaurant?.name ?? "That restaurant"} is closed`);
    }
    if (restaurant!.city !== user.city) {
      await refuse(422, "NOT_DELIVERABLE", `${restaurant!.name} does not deliver to ${user.city}`);
    }
    const otherRestaurant = cart.items.length > 0 && cart.restaurantId !== dish.restaurantId;
    if (otherRestaurant && !input.replace_cart) {
      await refuse(
        409,
        "CART_OTHER_RESTAURANT",
        "The cart holds dishes from another restaurant. Ask the user, then retry with replace_cart",
      );
    }

    // A stated limit is hard: refuse anything that would push the total past it.
    // Checked before emptying the cart, so a refusal never destroys the old one.
    const totalBefore = otherRestaurant ? 0 : (await priceCart(user, rules, cart)).total;
    const after = totalBefore + dish.price * (quantity - (line?.quantity ?? 0));
    const limit = cart.constraints.maxTotal;
    if (limit != null && after > limit && after > totalBefore) {
      await refuse(422, "BUDGET_EXCEEDED", `That makes ₹${after}, over your limit of ₹${limit}`);
    }

    if (otherRestaurant) {
      cart.items.splice(0);
      notes.push("Emptied the previous restaurant's dishes");
    }
    cart.restaurantId = dish.restaurantId;
    if (line) line.quantity = quantity;
    else cart.items.push({ dishId: dish._id, quantity });
  }

  if (cart.items.length === 0) cart.restaurantId = undefined;
  await save();

  const view = await priceCart(user, rules, cart);
  return { ...view, warnings: [...notes, ...view.warnings] };
}

/** Sets one dish's quantity. */
export const setCartItem = (user: UserDoc, rules: Rules, input: z.infer<typeof addToCartInput>) =>
  changeCart(user, rules, input);

/** Adds to or takes from a dish's quantity, so friends adding at the same time all count. */
export const changeCartBy = (user: UserDoc, rules: Rules, restaurantId: string, dishId: string, delta: number) =>
  changeCart(user, rules, { dish_id: dishId, quantity: 0 }, { restaurantId, delta });

/** Retries if a parallel call changed the cart first. */
async function changeCart(user: UserDoc, rules: Rules, input: z.infer<typeof addToCartInput>, by?: Relative) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await applyChange(user, rules, input, by);
    } catch (error) {
      const { name, code } = error as { name?: string; code?: unknown };
      const raced = name === "VersionError" || name === "DocumentNotFoundError" || code === 11000;
      if (!raced) throw error;
      if (attempt === WRITE_ATTEMPTS) {
        throw new AppError(409, "CART_CONFLICT", "The cart changed at the same time, try again");
      }
    }
  }
}
