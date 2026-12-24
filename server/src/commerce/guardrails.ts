/** Every diet and allergen decision in the product is made here. */
import type { Diet } from "./vocabulary.js";

export const HIGH_VALUE_LIMIT = 2000;

export interface DishFacts {
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: readonly string[];
}

export interface Constraints {
  /** A dish must satisfy every one of these: the profile's diet plus any stated in chat. */
  diets: Diet[];
  allergens: string[];
  /** Allergies the dataset has no tag for. */
  unverifiedAllergens: string[];
}

export interface BlockReason {
  code: "DIET_BLOCKED" | "ALLERGEN_BLOCKED";
  message: string;
}

const DIET_ALLOWS: Record<Diet, (dish: DishFacts) => boolean> = {
  veg: (d) => d.vegType === "veg",
  jain: (d) => d.vegType === "veg" && d.jainFriendly,
  eggetarian: (d) => d.vegType === "veg" || d.vegType === "egg",
  nonveg: () => true,
};

function containsAllergen(dish: DishFacts, allergen: string): boolean {
  if (dish.allergens.includes(allergen)) return true;
  // The dataset does not tag fish, so the name is the only evidence.
  return allergen === "fish" && /\bfish\b/i.test(dish.name);
}

export function blockReasons(dish: DishFacts, constraints: Constraints): BlockReason[] {
  const reasons: BlockReason[] = [];
  for (const diet of new Set(constraints.diets)) {
    if (!DIET_ALLOWS[diet](dish)) {
      reasons.push({ code: "DIET_BLOCKED", message: `Not allowed on a ${diet} diet` });
    }
  }
  for (const allergen of new Set(constraints.allergens)) {
    if (containsAllergen(dish, allergen)) {
      reasons.push({ code: "ALLERGEN_BLOCKED", message: `Contains ${allergen}` });
    }
  }
  const name = dish.name.toLowerCase();
  for (const term of new Set(constraints.unverifiedAllergens)) {
    if (name.includes(term)) {
      reasons.push({ code: "ALLERGEN_BLOCKED", message: `Name mentions ${term}` });
    }
  }
  return reasons;
}
