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
