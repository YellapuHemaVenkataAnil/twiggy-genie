/** "Your usual": worked out from the customer's own past orders, never guessed by a model. */
import { constraintsFor } from "./catalog.js";
import { acceptsOrders, type Rules } from "./delivery.js";
import { blockReasons } from "./guardrails.js";
import { Dish, Order, Restaurant } from "./models.js";
import type { UserDoc } from "./users.js";

const HISTORY = 50;

/**
 * The basket ordered most often, the latest one winning a tie. A basket is left
 * out if it cannot be ordered today: closed, out of stock, another city, or no
 * longer allowed by the profile. Prices are today's.
 */
export async function usualOrder(user: UserDoc, rules: Rules) {
  const orders = await Order.find({ userId: user._id, status: { $ne: "CANCELLED" } })
    .sort({ createdAt: -1 })
    .limit(HISTORY)
    .lean();

  const baskets = new Map<string, { order: (typeof orders)[number]; times: number }>();
  for (const order of orders) {
    const key = order.items.map((i) => `${i.dishId}x${i.quantity}`).sort().join(",");
    const basket = baskets.get(key);
    if (basket) basket.times++;
    else baskets.set(key, { order, times: 1 });
  }

  const constraints = constraintsFor(user);
  // The map is newest first and the sort is stable, so ties keep the latest.
  for (const { order, times } of [...baskets.values()].sort((a, b) => b.times - a.times)) {
    const restaurant = await Restaurant.findById(order.restaurantId).lean();
    if (!restaurant || restaurant.city !== user.city || !acceptsOrders(restaurant, rules)) continue;
    const dishes = await Dish.find({ _id: { $in: order.items.map((i) => i.dishId) }, available: true }).lean();
    const items = order.items.flatMap((item) => {
      const dish = dishes.find((d) => d._id === item.dishId);
      if (!dish || blockReasons(dish, constraints).length > 0) return [];
      return [{ dish_id: dish._id, name: dish.name, price: dish.price, quantity: item.quantity }];
    });
    if (items.length !== order.items.length) continue;
    return {
      restaurant_name: restaurant.name,
      items,
      total: items.reduce((sum, i) => sum + i.price * i.quantity, 0),
      times_ordered: times,
    };
  }
  return null;
}
