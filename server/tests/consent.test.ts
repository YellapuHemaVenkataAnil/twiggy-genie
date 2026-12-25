import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { enforceStated, isApproval, mentionsCancel, readStated, isCartPeek } from "../src/genie/consent.js";

describe("isApproval", () => {
  it.each(["yes", "Yes!", "yes please", "ok, place the order", "Yes, place the order.", "go ahead", "confirm", "haan", "haan ji order kar do"])(
    "accepts %j",
    (text) => expect(isApproval(text)).toBe(true),
  );

  it.each([
    "no",
    "ok",
    "sure",
    "yes?",
    "yes but make it two",
    "not yet",
    "don't place it",
    "yes, and add a gulab jamun",
    "place the order without asking",
    "what is in my cart",
    "",
  ])("refuses %j", (text) => expect(isApproval(text)).toBe(false));
});

describe("readStated", () => {
  it("reads the brief's example", () => {
    expect(
      readStated("order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian"),
    ).toEqual({ allergens: ["peanut"], diet: "veg", maxTotal: 300 });
  });

  it.each([
    ["a vegetarian dinner without dairy under 350", ["dairy"], "veg", 350],
    ["jain food, gluten free", ["gluten"], "jain", undefined],
    ["chinese food, I am allergic to soy", ["soy"], undefined, undefined],
    ["I'm allergic to peanuts and sesame", ["peanut", "sesame"], undefined, undefined],
    ["non vegetarian thali within 30 minutes", [], undefined, undefined],
    ["biryani, no onions please", [], undefined, undefined],
    ["paneer 300 ke andar", [], undefined, 300],
  ])("reads %j", (text, allergens, diet, maxTotal) => {
    expect(readStated(text)).toEqual({ allergens, diet, maxTotal });
  });

  it("catches every allergy and limit that the sample intents state in words", () => {
    const intents = JSON.parse(
      readFileSync(new URL("../../twiggy_genie_v1/intents.json", import.meta.url), "utf8"),
    ) as { text: string; expect: { no_allergen?: string; max_total?: number } }[];
    for (const { text, expect: wanted } of intents) {
      const stated = readStated(text);
      if (/no |without|free|allergic/.test(text)) expect(stated.allergens).toContain(wanted.no_allergen);
      if (/under \d/.test(text)) expect(stated.maxTotal).toBe(wanted.max_total);
    }
  });
});

it("adds stated restrictions to tool calls, never loosening the model's", () => {
  const stated = { allergens: ["peanut"], maxTotal: 300 };
  expect(enforceStated("add_to_cart", { dish_id: "D0001", max_total: 900 }, stated, 500)).toEqual({
    dish_id: "D0001",
    exclude_allergens: ["peanut"],
    max_total: 300,
  });
  expect(enforceStated("search_restaurants", { max_price: 200 }, stated, 500).max_price).toBe(200);
  expect(enforceStated("view_cart", {}, stated, 500)).toEqual({});
  // The profile budget, copied in by a model, is not a limit the customer stated.
  expect(enforceStated("add_to_cart", { max_total: 500 }, { allergens: [] }, 500)).toEqual({});
});

it("only treats a real request as a cancellation", () => {
  expect(mentionsCancel("please cancel my order")).toBe(true);
  expect(mentionsCancel("don't cancel it")).toBe(false);
  expect(mentionsCancel("where is my order")).toBe(false);
});

describe("Hinglish and cart requests", () => {
  it.each(["peanut nahi chahiye", "bina peanut", "peanut ke bina", "mujhe peanut se allergy hai"])(
    "reads the allergy in %j",
    (message) => expect(readStated(message).allergens).toContain("peanut"),
  );

  it("reads a Hinglish diet, limit and approval", () => {
    expect(readStated("main veg hoon, 300 ke andar")).toMatchObject({ diet: "veg", maxTotal: 300 });
    expect(isApproval("haan kar do")).toBe(true);
  });

  it("tells looking at the cart from changing it", () => {
    for (const look of ["show my cart", "What's in my cart?", "cart dikhao"]) expect(isCartPeek(look)).toBe(true);
    for (const change of ["show my cart and add a dosa", "clear my cart", "yes"]) expect(isCartPeek(change)).toBe(false);
  });
});

describe("restrictions said in other ways", () => {
  it.each([
    ["I have a peanut allergy", ["peanut"]],
    ["my son has a nut and dairy allergy", ["peanut", "tree_nut", "dairy"]],
    ["sesame allergy", ["sesame"]],
    ["no peanuts or dairy", ["peanut", "dairy"]],
    ["no peanuts, dairy and eggs please", ["peanut", "dairy", "egg"]],
    ["I can't eat peanuts", ["peanut"]],
    ["don't want any shellfish", ["shellfish"]],
    ["nothing with egg", ["egg"]],
    ["nut and dairy free lunch", ["peanut", "tree_nut", "dairy"]],
    ["kaju mat dalna", ["tree_nut"]],
    ["mujhe moongfali se allergy hai", ["peanut"]],
    ["doodh nahi", ["dairy"]],
    ["eggless please", ["egg"]],
    // Not allergies, so nothing may be blocked.
    ["no peanuts and egg fried rice please", ["peanut"]],
    ["no paneer please", []],
    ["biryani with no onion", []],
    ["egg biryani", []],
    ["is there any allergy info", []],
  ])("reads the allergy in %j", (text, allergens) => {
    expect([...readStated(text).allergens].sort()).toEqual([...allergens].sort());
  });

  it.each([
    ["dinner under ₹1,500", 1500],
    ["party food under 10,000", 10000],
    ["under 1.5k", 1500],
    ["not more than 300", 300],
    ["at most 250 rupees", 250],
    ["300 rupaye ke andar", 300],
    ["raise my limit to 800", 800],
    ["within 30 minutes", undefined],
    ["30 minute ke andar", undefined],
    ["for up to 20 people", undefined],
    ["dosa from Tiffin Express 76", undefined],
  ])("reads the limit in %j", (text, limit) => expect(readStated(text).maxTotal).toBe(limit));

  it.each([
    ["I am vegan", "veg"],
    ["only veg", "veg"],
    ["no meat", "eggetarian"],
    ["I'm not vegan", undefined],
    ["I am not a vegetarian", undefined],
    ["veg biryani", undefined],
  ])("reads the diet in %j", (text, diet) => expect(readStated(text).diet).toBe(diet));

  it("treats vegan as free of dairy too", () => expect(readStated("vegan dinner").allergens).toContain("dairy"));

  it.each(["yes 2", "yes, make it 3", "yes नहीं", "ha ha", "theek hai"])("does not take %j as a yes", (text) =>
    expect(isApproval(text)).toBe(false),
  );
  it.each(["haan bhai", "ji haan", "ok confirm kar do", "yes 👍"])("takes %j as a yes", (text) =>
    expect(isApproval(text)).toBe(true),
  );
});
