/** Ideas for a new chat: dishes that fit the time and weather, and that this customer can really order. */
import { constraintsFor } from "./catalog.js";
import { acceptsOrders, etaMinutes, type Rules } from "./delivery.js";
import { blockReasons } from "./guardrails.js";
import { Dish, Restaurant } from "./models.js";
import { describeMoment, periodAt, type Period, type Sky, type WeatherSource } from "./moment.js";
import type { UserDoc } from "./users.js";

const BY_PERIOD: Record<Period, string[]> = {
  breakfast: ["Idli Sambar", "Masala Dosa", "Rava Upma", "Aloo Paratha", "Medu Vada"],
  lunch: ["Veg Thali", "Hyderabadi Chicken Biryani", "Paneer Butter Masala", "Jeera Rice", "Millet Khichdi"],
  snack: ["Pav Bhaji", "Vada Pav", "Bhel Puri", "Chicken Kathi Roll", "Sprouts Chaat", "Pani Puri"],
  dinner: ["Butter Chicken", "Kadai Paneer", "Dal Makhani", "Rogan Josh", "Veg Dum Biryani", "Paneer Butter Masala", "Jeera Rice"],
  "late night": ["Chicken Kathi Roll", "Veg Hakka Noodles", "Egg Biryani", "Schezwan Fried Rice", "Gulab Jamun", "Jeera Rice"],
};
const BY_SKY: Record<Sky, string[]> = {
  rainy: ["Vada Pav", "Pav Bhaji", "Medu Vada", "Chilli Paneer", "Masala Dosa"],
  hot: ["Fruit Custard", "Quinoa Salad", "Paneer Tikka Salad", "Sprouts Chaat", "Rasmalai"],
  cold: ["Gulab Jamun", "Dal Makhani", "Butter Chicken", "Millet Khichdi", "Kadai Paneer"],
};
const IDEAS = 3;

export async function suggestions(user: UserDoc, rules: Rules, weatherOf?: WeatherSource, now = new Date()) {
  const period = periodAt(now);
  const weather = await weatherOf?.(user.city);

  const open = new Map(
    (await Restaurant.find({ city: user.city }).lean()).filter((r) => acceptsOrders(r, rules, now)).map((r) => [r._id, r]),
  );
  const constraints = constraintsFor(user);
  const best = new Map<string, { dish_id: string; dish: string; restaurant_name: string; price: number; veg_type: string; eta_minutes: number }>();
  const dishes = await Dish.find({
    restaurantId: { $in: [...open.keys()] },
    available: true,
    price: { $lte: user.budget },
  })
    .sort({ rating: -1, price: 1, _id: 1 })
    .lean();
  for (const dish of dishes) {
    const base = dish.name.split(" (")[0]!;
    if (blockReasons(dish, constraints).length > 0) continue;
    const restaurant = open.get(dish.restaurantId)!;
    // The best rated decides the restaurant; the price shown is the lowest there, as "from" says.
    const known = best.get(base);
    if (known && (known.restaurant_name !== restaurant.name || known.price <= dish.price)) continue;
    best.set(base, {
      dish_id: dish._id,
      dish: base,
      restaurant_name: restaurant.name,
      price: dish.price,
      veg_type: dish.vegType,
      eta_minutes: etaMinutes(dish.prepMinutes, restaurant.location, user.location),
    });
  }

  // One for the weather first, then the time of day.
  const forSky = (weather?.sky ? BY_SKY[weather.sky] : []).filter((name) => best.has(name)).slice(0, 1);
  const names = [...new Set([...forSky, ...BY_PERIOD[period].filter((name) => best.has(name))])].slice(0, IDEAS);
  return { moment: describeMoment(user.city, period, weather), ideas: names.map((name) => best.get(name)!) };
}
