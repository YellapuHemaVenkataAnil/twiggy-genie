import { AppError } from "../errors.js";
import type { z } from "zod";
import { acceptsOrders, etaMinutes, type Rules } from "./delivery.js";
import { blockReasons, type Constraints } from "./guardrails.js";
import type { searchInput } from "./inputs.js";
import { Dish, Restaurant } from "./models.js";
import type { UserDoc } from "./users.js";
import { normalizeAllergens, parseCity, type Diet } from "./vocabulary.js";

const DISHES_PER_RESULT = 5;

export function constraintsFor(
  user: UserDoc,
  extra: { diets?: readonly Diet[]; allergens?: readonly string[]; unverified?: readonly string[] } = {},
): Constraints {
  return {
    diets: [user.diet, ...(extra.diets ?? [])],
    allergens: [...user.allergens, ...(extra.allergens ?? [])],
    unverifiedAllergens: [...user.unverifiedAllergens, ...(extra.unverified ?? [])],
  };
}

/**
 * The dishes this customer can actually get: from open restaurants in their city
 * and safe for them, without size suffixes. An assistant that sees this list has
 * no reason to offer anything else. Names are third-party data, so only plain
 * words are passed on.
 */
export async function availableDishNames(user: UserDoc, rules: Rules): Promise<string[]> {
  const restaurants = await Restaurant.find({ city: user.city }).lean();
  const open = restaurants.filter((r) => acceptsOrders(r, rules)).map((r) => r._id);
  const dishes = await Dish.find({ restaurantId: { $in: open }, available: true }).lean();
  const constraints = constraintsFor(user);
  const names = dishes
    .filter((dish) => blockReasons(dish, constraints).length === 0)
    .map((dish) => dish.name.split(" (")[0]!);
  return [...new Set(names)].filter((name) => /^[A-Za-z ]{1,40}$/.test(name)).sort();
}

// Restaurant descriptions are untrusted text and are deliberately never returned.
export async function searchRestaurants(
  user: UserDoc,
  rules: Rules,
  query: z.infer<typeof searchInput>,
) {
  const city = query.city ? parseCity(query.city) : user.city;
  if (!city) throw new AppError(400, "UNSUPPORTED_CITY", "Twiggy does not serve that city");

  const excluded = normalizeAllergens(query.exclude_allergens ?? []);
  const constraints = constraintsFor(user, {
    diets: query.diet ? [query.diet] : [],
    allergens: excluded.allergens,
    unverified: excluded.unverified,
  });

  const cuisine = query.cuisine?.trim().toLowerCase();
  const restaurants = (await Restaurant.find({ city }).lean()).filter(
    (r) =>
      acceptsOrders(r, rules) &&
      (!cuisine || r.cuisine.toLowerCase() === cuisine) &&
      r.rating >= (query.min_rating ?? 0),
  );
  const dishes = await Dish.find({
    restaurantId: { $in: restaurants.map((r) => r._id) },
    available: true,
  }).lean();

  const words = query.dish_query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];

  const results = restaurants.flatMap((restaurant) => {
    const matching = dishes
      .filter((d) => d.restaurantId === restaurant._id)
      .map((d) => ({ dish: d, eta: etaMinutes(d.prepMinutes, restaurant.location, user.location) }))
      .filter(
        ({ dish, eta }) =>
          words.every((w) => dish.name.toLowerCase().includes(w)) &&
          dish.price <= (query.max_price ?? Infinity) &&
          dish.spiceLevel >= (query.min_spice ?? 0) &&
          dish.spiceLevel <= (query.max_spice ?? 5) &&
          eta <= (query.max_eta_minutes ?? Infinity) &&
          blockReasons(dish, constraints).length === 0,
      )
      .sort((a, b) =>
        query.sort_by === "price"
          ? a.dish.price - b.dish.price
          : query.sort_by === "eta"
            ? a.eta - b.eta
            : b.dish.rating - a.dish.rating || a.dish.price - b.dish.price,
      );
    if (matching.length === 0) return [];
    return [
      {
        restaurant_id: restaurant._id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        price_band: restaurant.priceBand,
        eta_minutes: Math.min(...matching.map((m) => m.eta)),
        cheapest_price: Math.min(...matching.map((m) => m.dish.price)),
        matching_dish_count: matching.length,
        dishes: matching.slice(0, DISHES_PER_RESULT).map(({ dish, eta }) => ({
          dish_id: dish._id,
          name: dish.name,
          price: dish.price,
          veg_type: dish.vegType,
          spice_level: dish.spiceLevel,
          rating: dish.rating,
          eta_minutes: eta,
        })),
      },
    ];
  });

  results.sort((a, b) =>
    query.sort_by === "price"
      ? a.cheapest_price - b.cheapest_price
      : query.sort_by === "eta"
        ? a.eta_minutes - b.eta_minutes
        : b.rating - a.rating || a.eta_minutes - b.eta_minutes,
  );
  return { total_matches: results.length, restaurants: results.slice(0, query.limit ?? 8) };
}

export async function getMenu(user: UserDoc, rules: Rules, restaurantId: string) {
  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) throw new AppError(404, "RESTAURANT_NOT_FOUND", "No such restaurant");

  const constraints = constraintsFor(user);
  const dishes = await Dish.find({ restaurantId: restaurant._id }).sort({ _id: 1 }).lean();
  return {
    restaurant_id: restaurant._id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    is_open: acceptsOrders(restaurant, rules),
    delivers_to_you: restaurant.city === user.city,
    dishes: dishes.map((dish) => {
      const reasons = blockReasons(dish, constraints).map((r) => r.message);
      if (!dish.available) reasons.push("Out of stock");
      return {
        dish_id: dish._id,
        name: dish.name,
        price: dish.price,
        veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        spice_level: dish.spiceLevel,
        allergens: [...dish.allergens],
        rating: dish.rating,
        prep_minutes: dish.prepMinutes,
        eta_minutes: etaMinutes(dish.prepMinutes, restaurant.location, user.location),
        allowed: reasons.length === 0,
        blocked_reasons: reasons,
      };
    }),
  };
}
