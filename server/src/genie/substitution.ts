/**
 * Stops a silent substitute: when the customer names a dish or a restaurant,
 * nothing else goes into the cart until they have been asked.
 */
import { Dish, Restaurant } from "../commerce/models.js";

export interface Asked {
  dishes: string[];
  restaurant?: string;
}

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

// "not the masala dosa" or "instead of paneer biryani" names what is not wanted.
const UNWANTED = /(?: no| not| remove| drop| without| instead of| rather than)(?: the| my| a| an)? $/;

/**
 * Menu dishes and restaurants named in a message. A dish is recognised by two or
 * more words ("chicken biryani"); a single word such as "biryani" leaves the
 * choice open. Dishes that are on no menu are left to the model.
 */
export async function readAsked(message: string): Promise<Asked> {
  const text = plain(message);
  const phrases = new Set<string>();
  for (const name of (await Dish.distinct("name")) as string[]) {
    const words = plain(name.split(" (")[0]!).trim().split(" ");
    for (let from = 0; from <= words.length - 2; from++) phrases.add(words.slice(from).join(" "));
  }
  const found = [...phrases].filter((phrase) =>
    [` ${phrase} `, ` ${phrase}s `].some((form) => {
      const at = text.indexOf(form);
      return at >= 0 && !UNWANTED.test(text.slice(0, at + 1));
    }),
  );
  // Restaurant names are two words and a number, and so may be one that does not exist.
  const kinds = new Set(((await Restaurant.distinct("name")) as string[]).map((n) => plain(n.replace(/ \d+$/, ""))));
  const restaurant = [...text.matchAll(/(?= ([a-z]+ [a-z]+) (\d+) )/g)].find((m) => kinds.has(` ${m[1]} `));
  return {
    // "egg fried rice" must not be satisfied by any other "fried rice".
    dishes: found.filter((p) => !found.some((other) => other !== p && ` ${other} `.includes(` ${p} `))),
    restaurant: restaurant && `${restaurant[1]} ${restaurant[2]}`,
  };
}

/** Why this dish would be a substitute for what was asked, or null if it is not one. */
export async function substitutes(asked: Asked, dishId: unknown): Promise<string | null> {
  if (asked.dishes.length === 0 && !asked.restaurant) return null;
  const dish = typeof dishId === "string" ? await Dish.findById(dishId).lean() : null;
  if (!dish) return null; // The cart will report the unknown dish.
  const name = dish.name.split(" (")[0]!;
  if (asked.dishes.length > 0 && !asked.dishes.some((p) => plain(name).includes(` ${p} `))) {
    return `The customer asked for ${asked.dishes.join(" or ")}, and this is ${name}`;
  }
  const from = await Restaurant.findById(dish.restaurantId).lean();
  if (asked.restaurant && from && plain(from.name) !== plain(asked.restaurant)) {
    return `The customer asked for ${asked.restaurant}, and this is from ${from.name}`;
  }
  return null;
}
