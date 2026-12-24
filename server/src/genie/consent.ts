/**
 * What the customer actually said, read by code rather than by the model:
 * approval to order, and restrictions to enforce.
 */
import { normalizeAllergens, type Diet } from "../commerce/vocabulary.js";

const YES =
  "yes|yeah|yep|yup|confirm(?:ed)?(?: (?:it|the order|my order|order))?|go ahead|do it|" +
  "place(?: (?:it|the order|my order|this order|order))?|order it|haan(?:ji)?|kar do|order kar do";
const FILLER = "ok|okay|sure|please|pls|ji|thanks|thank you|and|now";
const APPROVAL = new RegExp(`^(?:(?:${YES}|${FILLER})(?: |$))+$`);
const HAS_YES = new RegExp(`(?:^| )(?:${YES})(?: |$)`);

/**
 * True only when the whole message is an approval. "Yes but make it two" or
 * "yes?" is not one, so anything unclear goes back to the conversation.
 */
export function isApproval(message: string): boolean {
  if (message.includes("?")) return false;
  const text = message
    .toLowerCase()
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return APPROVAL.test(text) && HAS_YES.test(text);
}

const CART_PEEK =
  /^(?:please )?(?:(?:show|view|see|check)(?: me)?(?: my| the)? cart|what(?:'s| is) in (?:my|the) cart|(?:my |mera )?cart (?:dikhao|dikha do|batao))(?: please)?$/;

/** True when the message only asks to see the cart, so a preview can stay open. */
export function isCartPeek(message: string): boolean {
  return CART_PEEK.test(message.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim());
}

export function mentionsCancel(message: string): boolean {
  return /\bcancel/i.test(message) && !/\b(?:don'?t|do not|never) cancel/i.test(message);
}

export interface Stated {
  allergens: string[];
  diet?: Diet;
  maxTotal?: number;
}

function statedAllergens(text: string): string[] {
  const found: string[] = [];
  // "allergic to X and Y": keep unknown names too, so they are flagged.
  for (const match of text.matchAll(/allerg(?:ic|y|ies) (?:to |: ?)?([a-z ,&-]+)/g)) {
    const list = match[1]!.split(/\b(?:under|below|please|so|i|but|give|get|order)\b/)[0]!;
    const terms = list.split(/,|&|\band\b|\bor\b/).map((t) => t.trim()).filter((t) => t && t.length <= 20);
    const { allergens, unverified } = normalizeAllergens(terms);
    found.push(...allergens, ...unverified.filter((t) => !t.includes(" ")));
  }
  // "no X", "without X", "X free": only real allergens, so "no onions" is left alone.
  const loose = [
    ...text.matchAll(/\b(?:no|without|avoid) ((?:tree |ground |shell ?)?[a-z]+)/g),
    ...text.matchAll(/\b((?:tree[ -]|ground[ -]|shell)?[a-z]+)[ -]free\b/g),
  ].map((m) => m[1]!);
  // Hinglish puts the word after or says "bina": "peanut nahi", "bina dairy", "soy se allergy".
  loose.push(
    ...[...text.matchAll(/\bbina ([a-z]+)/g), ...text.matchAll(/\b([a-z]+) (?:nahi|nahin|mat|ke bina|se allergy)\b/g)].map(
      (m) => m[1]!,
    ),
  );
  found.push(...normalizeAllergens(loose).allergens);
  return [...new Set(found)];
}

function statedDiet(text: string): Diet | undefined {
  if (/\bjain\b/.test(text)) return "jain";
  if (/\beggetarian\b/.test(text)) return "eggetarian";
  const saysVeg =
    /\b(?:i am|i'm|im) (?:a )?(?:pure )?veg(?:etarian)?\b/.test(text) ||
    /(?<!non[ -]?)(?<!not )(?<!not a )\bvegetarian\b/.test(text) ||
    /\bpure veg\b/.test(text) ||
    /(?<!non[ -]?)\bveg(?:etarian)? (?:hoon|hun|hu)\b/.test(text);
  return saysVeg ? "veg" : undefined;
}

function statedMaxTotal(text: string): number | undefined {
  const money = "(?:₹|rs\\.? ?|inr )?(\\d{2,6})\\b(?! ?(?:min|mins|minute|minutes|km|hour|hours|cal))";
  const match =
    text.match(new RegExp(`\\b(?:under|below|less than|within|max(?:imum)?(?: of)?|up ?to|budget(?: is| of)?) ${money}`)) ??
    text.match(/(?:₹|rs\.? ?)(\d{2,6})\b (?:max|budget|or less)/) ??
    text.match(/\b(\d{2,6}) (?:ke andar|se kam|tak)\b/);
  return match ? Number(match[1]) : undefined;
}

export function readStated(message: string): Stated {
  const text = message.toLowerCase().replace(/’/g, "'");
  return { allergens: statedAllergens(text), diet: statedDiet(text), maxTotal: statedMaxTotal(text) };
}

export function mergeStated(before: Stated, now: Stated): Stated {
  return {
    allergens: [...new Set([...before.allergens, ...now.allergens])],
    diet: now.diet ?? before.diet,
    maxTotal: now.maxTotal ?? before.maxTotal,
  };
}

/** Writes the stated restrictions into a tool call, whatever the model passed. */
export function enforceStated(
  tool: string,
  args: Record<string, unknown>,
  stated: Stated,
  profileBudget: number,
): Record<string, unknown> {
  if (tool !== "search_restaurants" && tool !== "add_to_cart") return args;
  const result = { ...args };
  // The profile budget only asks for approval. A model copying it into max_total
  // would turn it into a hard block the customer never asked for.
  if (stated.maxTotal === undefined && args.max_total === profileBudget) delete result.max_total;
  const fromModel = Array.isArray(args.exclude_allergens) ? (args.exclude_allergens as string[]) : [];
  const allergens = [...new Set([...fromModel, ...stated.allergens])];
  if (allergens.length > 0) result.exclude_allergens = allergens;
  // The stricter diet wins; the server applies it on top of the profile anyway.
  if (stated.diet && args.diet !== "jain") result.diet = stated.diet;
  if (stated.maxTotal !== undefined) {
    const key = tool === "add_to_cart" ? "max_total" : "max_price";
    result[key] = Math.min(stated.maxTotal, typeof args[key] === "number" ? (args[key] as number) : Infinity);
  }
  return result;
}
