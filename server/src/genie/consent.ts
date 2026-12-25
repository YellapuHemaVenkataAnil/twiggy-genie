/**
 * What the customer actually said, read by code rather than by the model:
 * approval to order, and restrictions to enforce.
 */
import { normalizeAllergens, type Diet } from "../commerce/vocabulary.js";

const YES =
  "yes|yeah|yep|yup|confirm(?:ed)?(?: (?:it|the order|my order|order))?|go ahead|do it|" +
  "place(?: (?:it|the order|my order|this order|order))?|order it|haan(?:ji)?|han|kar ?do|" +
  "(?:order|confirm|place) kar ?do|mangwa do|manga do|bhej do";
const FILLER = "ok|okay|sure|please|pls|ji|thanks|thank you|and|now|bhai|yaar|theek hai|thik hai|accha|acha";
const APPROVAL = new RegExp(`^(?:(?:${YES}|${FILLER})(?: |$))+$`);
const HAS_YES = new RegExp(`(?:^| )(?:${YES})(?: |$)`);

/**
 * True only when the whole message is an approval. "Yes but make it two" or
 * "yes?" is not one, so anything unclear goes back to the conversation.
 */
export function isApproval(message: string): boolean {
  // A number or a word in another script would be lost below, and "yes 2" is not a plain yes.
  if (/[?\d]|(?![a-z])\p{L}/iu.test(message)) return false;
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

// One food, or several joined together: "peanut", "nut and dairy", "soy, egg aur fish".
const FOODS = "(?:(?:tree|ground|shell)[ -]?)?[a-z]+";
const CHAIN = `(${FOODS}(?:(?:, ?(?:and |or )?| and | or | aur | ya | ?& ?| ?/ ?)${FOODS})*)`;
const JOINED = /,|&|\/|\b(?:and|or|aur|ya|nor)\b/;
const LIST_ENDS = /\b(?:under|below|please|so|i|but|give|get|order|for|in|that|which|within|hai|from|with|suggest|show)\b/;
// "no paneer" is a wish about one dish; "allergic to paneer" is about dairy.
const TASTE = new Set(["paneer", "bread", "cream", "curd", "dahi", "tofu"]);
const NOT_A_FOOD = new Set(
  "a an any and the my your his her our their this that no food severe serious bad mild have has had with of to se ki ka some skin dust pollen known other hai or drug seasonal".split(" "),
);

const splitList = (list: string): string[] =>
  list
    .split(LIST_ENDS)[0]!
    .split(JOINED)
    .map((t) => t.trim().replace(/^(?:no|any|the|any kind of) /, ""))
    .filter((t) => t && t.length <= 20);

function statedAllergens(text: string): string[] {
  const found: string[] = [];
  // Said to be an allergy: unknown foods are kept too, so they are flagged.
  const allergies = [
    ...[...text.matchAll(/allergic to ([a-z ,&/-]+)/g), ...text.matchAll(/allerg(?:y|ies)(?: to |: ?| - )([a-z ,&/-]+)/g)].flatMap(
      (m) => splitList(m[1]!),
    ),
    ...[...text.matchAll(new RegExp(`${CHAIN}(?: se)? allerg(?:y|ies|ic)\\b(?! to\\b)`, "g"))].flatMap((m) => splitList(m[1]!)),
  ];
  const { allergens, unverified } = normalizeAllergens(allergies);
  found.push(...allergens, ...unverified.filter((t) => t.length > 2 && !t.includes(" ") && !NOT_A_FOOD.has(t)));

  // Said to be unwanted: only real allergens count, so "no onions" is left alone.
  const unwanted: string[] = [];
  for (const m of text.matchAll(/\b(?:no|without|avoid|skip|exclude|bina|nothing with|free (?:of|from)) (?:any )?([a-z ,&/-]+)/g)) {
    const [first, ...rest] = splitList(m[1]!);
    // The first may run into other words ("no egg in the rice"); later ones may be a dish ("and egg fried rice").
    if (first) unwanted.push(first, first.match(/^(?:(?:tree|ground|shell) )?[a-z]+/)![0]);
    unwanted.push(...rest);
  }
  for (const m of text.matchAll(
    /\b(?:can't|cant|cannot|can not|don't|dont|do not|never|shouldn't|must not) (?:eat|have|take|want|like|add|put|use|include)(?: any(?:thing with)?)? ([a-z ,&/-]+)/g,
  )) {
    unwanted.push(...splitList(m[1]!));
  }
  for (const pattern of [
    `\\b${CHAIN}[ -]free\\b`,
    // Hinglish puts the word after: "peanut nahi", "kaju mat dalna", "dairy ke bina".
    `\\b${CHAIN} (?:nahi|nahin|mat|ke bina|na dal)`,
  ]) {
    for (const m of text.matchAll(new RegExp(pattern, "g"))) unwanted.push(...splitList(m[1]!));
  }
  if (/\beggless\b/.test(text)) unwanted.push("egg");
  if (saysVegan(text)) unwanted.push("dairy", "egg");
  found.push(...normalizeAllergens(unwanted.filter((t) => !TASTE.has(t))).allergens);
  return [...new Set(found)];
}

const saysVegan = (text: string) => /(?<!not )(?<!not a )(?<!non[ -]?)\bvegan\b/.test(text);

function statedDiet(text: string): Diet | undefined {
  if (/(?<!not )(?<!not a )(?<!non[ -]?)\bjain\b/.test(text)) return "jain";
  if (/\beggetarian\b/.test(text)) return "eggetarian";
  const saysVeg =
    saysVegan(text) ||
    /\b(?:i am|i'm|im) (?:a )?(?:pure )?veg(?:etarian)?\b/.test(text) ||
    /(?<!non[ -]?)(?<!not )(?<!not a )\bvegetarian\b/.test(text) ||
    /\b(?:pure|only|strictly) veg\b/.test(text) ||
    /(?<!non[ -]?)\bveg only\b/.test(text) ||
    /\bshakahari\b/.test(text) ||
    /(?<!non[ -]?)\bveg(?:etarian)? (?:hoon|hun|hu)\b/.test(text);
  if (saysVeg) return "veg";
  return /\b(?:no|without|don't eat|dont eat|do not eat) (?:any )?(?:meat|non[ -]?veg)\b/.test(text) ? "eggetarian" : undefined;
}

function statedMaxTotal(text: string): number | undefined {
  const plain = text
    // "1,500" and "1,50,000", but not the list "300,400".
    .replace(/\b\d{1,3}(?:,\d{2})*,\d{3}\b/g, (n) => n.replace(/,/g, ""))
    .replace(/\b(\d+(?:\.\d+)?) ?k\b/g, (_, n) => String(Math.round(Number(n) * 1000)));
  const unit = "(?! ?(?:min|km|hour|hr|cal|people|person|guest|friend|%|baje))";
  const money = `(?:₹ ?|rs\\.? ?|inr |rupees )?(\\d{2,6})\\b${unit}`;
  const match =
    plain.match(
      new RegExp(
        `\\b(?:under|below|less than|cheaper than|within|(?:not|no) (?:more|over|above)(?: than)?|at most|max(?:imum)?(?: of)?|up ?to|(?:budget|limit)(?: is| of| to|:)?) ${money}`,
      ),
    ) ??
    plain.match(/(\d{2,6}) ?(?:₹|rs\.?|rupees|rupaye|rupay|bucks)? ?(?:max|budget|or less|ke andar|se kam|tak)\b/);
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
