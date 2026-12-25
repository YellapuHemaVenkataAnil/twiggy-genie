/**
 * "Swap the paneer for something less spicy": what a swap must keep and must
 * improve, checked by code because a model tends to forget the quantity.
 */
import { Dish } from "../commerce/models.js";

const SWAP = /\b(?:swap|replace|switch|exchange|badal|badlo|instead of|change (?:the|my|it|this|that))\b/;
const QUANTITY = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|ek|teen|chaar|paanch|\d{1,2}(?! ?(?:min|km)))\b/;
const MILDER = /\b(?:less spicy|less spice|milder|mild|not (?:so|too|as) spicy|kam (?:teekha|tikha|spicy|mirch))\b/;
const CHEAPER = /\b(?:cheaper|less expensive|sasta|saste|sasti)\b/;

export interface Swap {
  /** False when the customer gave a quantity of their own. */
  keepQuantity: boolean;
  milder: boolean;
  cheaper: boolean;
}

export function readSwap(message: string): Swap | null {
  const text = message.toLowerCase();
  if (!SWAP.test(text)) return null;
  return { keepQuantity: !QUANTITY.test(text), milder: MILDER.test(text), cheaper: CHEAPER.test(text) };
}

/** Why the new dish is not the improvement asked for, or null if it is. */
export async function failsSwap(swap: Swap, oldId: string, newId: unknown): Promise<string | null> {
  if (typeof newId !== "string" || (!swap.milder && !swap.cheaper)) return null;
  const [before, after] = await Promise.all([Dish.findById(oldId).lean(), Dish.findById(newId).lean()]);
  if (!before || !after) return null;
  if (swap.milder && after.spiceLevel >= before.spiceLevel) {
    return `${after.name} is spice ${after.spiceLevel}, not milder than ${before.name} at ${before.spiceLevel}`;
  }
  if (swap.cheaper && after.price >= before.price) {
    return `${after.name} costs ₹${after.price}, not less than ${before.name} at ₹${before.price}`;
  }
  return null;
}
