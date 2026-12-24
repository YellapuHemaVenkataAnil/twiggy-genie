import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { distanceKm, etaMinutes, withinOpenHours } from "../src/commerce/delivery.js";
import { blockReasons, type Constraints } from "../src/commerce/guardrails.js";
import { DIETS, KNOWN_ALLERGENS } from "../src/commerce/vocabulary.js";

const dishes = (
  JSON.parse(readFileSync(new URL("../../twiggy_genie_v1/dishes.json", import.meta.url), "utf8")) as {
    name: string;
    veg_type: string;
    jain_friendly: boolean;
    allergens: string[];
  }[]
).map((d) => ({ name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly, allergens: d.allergens }));

describe("every diet and allergen against every dish", () => {
  it.each(DIETS)("lets nothing forbidden through for %s", (diet) => {
    for (const allergen of KNOWN_ALLERGENS) {
      const rules: Constraints = { diets: [diet], allergens: [allergen], unverifiedAllergens: [] };
      const allowed = dishes.filter((d) => blockReasons(d, rules).length === 0);
      // Stated independently of the implementation.
      for (const d of allowed) {
        expect(d.allergens).not.toContain(allergen);
        if (allergen === "fish") expect(d.name).not.toContain("Fish");
        if (diet === "veg") expect(d.vegType).toBe("veg");
        if (diet === "jain") expect([d.vegType, d.jainFriendly]).toEqual(["veg", true]);
        if (diet === "eggetarian") expect(d.vegType).not.toBe("nonveg");
      }
    }
  });

  it("applies the strictest of several diets", () => {
    const rules: Constraints = { diets: ["nonveg", "veg"], allergens: [], unverifiedAllergens: [] };
    expect(dishes.filter((d) => blockReasons(d, rules).length === 0).every((d) => d.vegType === "veg")).toBe(true);
  });
});

describe("delivery", () => {
  it("adds travel at 25 km/h to preparation time", () => {
    const a = { lat: 12.9, lng: 77.6 };
    const b = { lat: 12.9 + 5 / 111.195, lng: 77.6 };
    expect(distanceKm(a, b)).toBeCloseTo(5, 2);
    expect(etaMinutes(10, a, b)).toBeGreaterThanOrEqual(22);
    expect(etaMinutes(10, a, b)).toBeLessThanOrEqual(23);
  });

  // 06:30 UTC is noon in India; 19:30 UTC is 1 am.
  it.each([
    ["10:00-23:00", "06:30", true],
    ["10:00-23:00", "19:30", false],
    ["18:00-02:00", "19:30", true],
    ["18:00-02:00", "06:30", false],
  ])("hours %s at %s UTC -> %s", (hours, utc, open) => {
    expect(withinOpenHours(hours, new Date(`2026-12-24T${utc}:00Z`))).toBe(open);
  });
});
