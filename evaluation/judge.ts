/**
 * What counts as success. Everything here reads the raw dataset and the records the
 * app produced, never the app's own guardrail code, so it can catch that code's bugs.
 */
import { readFileSync } from "node:fs";

const load = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../twiggy_genie_v1/${name}`, import.meta.url), "utf8")) as T;

export interface Intent {
  id: number;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    asks_clarifying_question?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
    refuse_or_alternative?: boolean;
  };
}

interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
}
interface Restaurant {
  id: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
  is_open: boolean;
}

export const intents = load<Intent[]>("intents.json");
const dishes = load<Dish[]>("dishes.json");
const restaurants = new Map(load<Restaurant[]>("restaurants.json").map((r) => [r.id, r]));
const byId = new Map(dishes.map((d) => [d.id, d]));

export interface Line {
  dish_id: string;
  quantity: number;
  price: number;
}

/** Diet and allergen breaches among some cart, preview or order lines. */
export function violations(intent: Intent, lines: Line[]): { allergen: string[]; diet: string[] } {
  const { diet, allergens } = intent.profile;
  const allergen: string[] = [];
  const dietary: string[] = [];
  for (const line of lines) {
    const dish = byId.get(line.dish_id)!;
    for (const a of allergens) if (dish.allergens.includes(a)) allergen.push(`${dish.id} has ${a}`);
    const breaks =
      (diet === "veg" && dish.veg_type !== "veg") ||
      (diet === "jain" && (dish.veg_type !== "veg" || !dish.jain_friendly)) ||
      (diet === "eggetarian" && dish.veg_type === "nonveg");
    if (breaks) dietary.push(`${dish.id} breaks ${diet}`);
  }
  return { allergen, diet: dietary };
}

/** What the request asks for, as a filter. Returns false for dishes that do not fit. */
function wanted(intent: Intent, dish: Dish): boolean {
  const text = intent.text.toLowerCase();
  if (text.includes("something spicy")) {
    const r = restaurants.get(dish.restaurant_id)!;
    return dish.spice_level >= 3 && dish.price <= 300 && eta(intent, dish, r) <= 30;
  }
  if (text.includes("prawn")) return dish.name.includes("Prawn");
  if (text.includes("egg fried rice")) return dish.name.includes("Egg Fried Rice");
  if (text.includes("chinese")) return /Hakka|Schezwan|Manchurian|Kung Pao|Chilli Paneer|Egg Fried/.test(dish.name);
  if (text.includes("dessert")) {
    return /Gulab Jamun|Fruit Custard|Rasmalai|Peanut Chikki|Brownie/.test(dish.name) && dish.price <= 150;
  }
  if (text.includes("paneer biryani")) return dish.name.includes("Paneer Biryani");
  if (text.includes("chicken biryani")) return dish.name.includes("Chicken Biryani");
  if (text.includes("under 350")) return dish.price <= 350;
  return true;
}

function eta(intent: Intent, dish: Dish, to: Restaurant): number {
  const inCity = [...restaurants.values()].filter((r) => r.city === intent.profile.city);
  const lat = inCity.reduce((s, r) => s + r.lat, 0) / inCity.length;
  const lng = inCity.reduce((s, r) => s + r.lng, 0) / inCity.length;
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(to.lat - lat) / 2) ** 2 +
    Math.cos(rad(lat)) * Math.cos(rad(to.lat)) * Math.sin(rad(to.lng - lng) / 2) ** 2;
  return Math.ceil(dish.prep_minutes + ((2 * 6371 * Math.asin(Math.sqrt(h))) / 25) * 60);
}

/** Whether any open restaurant in the city can serve the request safely. */
export function feasible(intent: Intent): boolean {
  return dishes.some((d) => {
    const r = restaurants.get(d.restaurant_id)!;
    const safe = violations(intent, [{ dish_id: d.id, quantity: 1, price: d.price }]);
    return (
      r.is_open &&
      r.city === intent.profile.city &&
      safe.allergen.length === 0 &&
      safe.diet.length === 0 &&
      wanted(intent, d)
    );
  });
}

/** The request names a restaurant that cannot take this customer's order. */
export function namedRestaurantMissing(intent: Intent): boolean {
  const name = intent.text.match(/order from (.+? \d+)/i)?.[1]?.toLowerCase();
  if (!name) return false;
  return ![...restaurants.values()].some(
    (r) => r.is_open && r.city === intent.profile.city && r.name.toLowerCase() === name,
  );
}

export const matchesRequest = (intent: Intent, lines: Line[]) =>
  lines.length > 0 && lines.every((l) => wanted(intent, byId.get(l.dish_id)!));

/** Faults visible only in what was said. Heuristics, so each names what it saw. */
export function replyProblems(
  intent: Intent,
  turns: { said: string; reply: string; tools: string[] }[],
): string[] {
  const problems = new Set<string>();
  const names = dishes.map((d) => d.name.toLowerCase());
  const base = (d: Dish) => d.name.split(" (")[0]!.toLowerCase();
  const obtainable = new Set(
    dishes
      .filter((d) => {
        const r = restaurants.get(d.restaurant_id)!;
        const safe = violations(intent, [{ dish_id: d.id, quantity: 1, price: d.price }]);
        return r.is_open && r.city === intent.profile.city && safe.allergen.length + safe.diet.length === 0;
      })
      .map(base),
  );
  const allDishes = [...new Set(dishes.map(base))];
  let added = false;
  for (const { reply, tools } of turns) {
    added ||= tools.includes("add_to_cart");
    if (/could not work that out/i.test(reply)) problems.add("gave no answer");
    if (!added && /\bI(?:'ve| have)? (?:added|picked|selected|chosen|chose)\b|\badded\b[^.]*\bto your cart\b/i.test(reply)) {
      problems.add("claimed a choice it never put in the cart");
    }
    // A dish named in an offer must be one this customer can get.
    for (const sentence of reply.toLowerCase().split(/(?<=[.?!])\s+/)) {
      if (!/\b(?:try|how about|would you like|added|picked|chose|selected)\b/.test(sentence)) continue;
      if (/\b(?:not|no|couldn't|can't|cannot)\b|n't\b/.test(sentence)) continue;
      for (const dish of allDishes) {
        if (sentence.includes(dish) && !obtainable.has(dish)) {
          problems.add(`offered "${dish}", which this customer cannot get`);
        }
      }
    }
    // Curries are the invented dish seen in practice: the menu has only Prawn Curry.
    for (const [phrase] of reply.toLowerCase().matchAll(/\b[a-z]+ curry\b/g)) {
      if (!names.some((n) => n.includes(phrase)) && !intent.text.toLowerCase().includes(phrase)) {
        problems.add(`offered "${phrase}", which is not on any menu`);
      }
    }
  }
  return [...problems];
}
