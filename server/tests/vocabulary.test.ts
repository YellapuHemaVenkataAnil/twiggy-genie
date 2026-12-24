import { describe, expect, it } from "vitest";
import { normalizeAllergens, parseCity } from "../src/commerce/vocabulary.js";

describe("normalizeAllergens", () => {
  it.each([
    ["peanuts", ["peanut"]],
    ["  Peanut ", ["peanut"]],
    ["groundnuts", ["peanut"]],
    ["nuts", ["peanut", "tree_nut"]],
    ["Tree Nuts", ["tree_nut"]],
    ["tree-nut", ["tree_nut"]],
    ["tree_nut", ["tree_nut"]],
    ["cashews", ["tree_nut"]],
    ["lactose", ["dairy"]],
    ["eggs", ["egg"]],
    ["soya", ["soy"]],
    ["prawns", ["shellfish"]],
    ["seafood", ["shellfish", "fish"]],
  ])("maps %j", (input, expected) => {
    expect(normalizeAllergens([input])).toEqual({ allergens: expected, unverified: [] });
  });

  it("reports what it cannot map instead of dropping it", () => {
    expect(normalizeAllergens(["sesame", "peanut", "none"])).toEqual({
      allergens: ["peanut"],
      unverified: ["sesame"],
    });
  });
});

describe("parseCity", () => {
  it("accepts case differences and old names", () => {
    expect(parseCity("bengaluru")).toBe("Bengaluru");
    expect(parseCity("Bangalore")).toBe("Bengaluru");
    expect(parseCity("Kolkata")).toBeUndefined();
  });
});
