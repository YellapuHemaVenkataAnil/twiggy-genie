export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

const CITY_ALIASES: Record<string, City> = {
  bangalore: "Bengaluru",
  bombay: "Mumbai",
  "new delhi": "Delhi",
  madras: "Chennai",
  poona: "Pune",
};

export function parseCity(input: string): City | undefined {
  const key = input.trim().toLowerCase();
  return CITIES.find((c) => c.toLowerCase() === key) ?? CITY_ALIASES[key];
}

/** The dataset's allergen tags, plus "fish", which the dataset does not tag. */
export const KNOWN_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
  "fish",
] as const;
export type Allergen = (typeof KNOWN_ALLERGENS)[number];

const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  milk: ["dairy"],
  lactose: ["dairy"],
  "milk product": ["dairy"],
  butter: ["dairy"],
  cheese: ["dairy"],
  ghee: ["dairy"],
  yogurt: ["dairy"],
  yoghurt: ["dairy"],
  curd: ["dairy"],
  cream: ["dairy"],
  paneer: ["dairy"],
  doodh: ["dairy"],
  dahi: ["dairy"],
  makhan: ["dairy"],
  wheat: ["gluten"],
  bread: ["gluten"],
  maida: ["gluten"],
  atta: ["gluten"],
  soya: ["soy"],
  soybean: ["soy"],
  "soy bean": ["soy"],
  "soy sauce": ["soy"],
  tofu: ["soy"],
  groundnut: ["peanut"],
  "ground nut": ["peanut"],
  mungfali: ["peanut"],
  moongfali: ["peanut"],
  moongphali: ["peanut"],
  "peanut butter": ["peanut"],
  kaju: ["tree_nut"],
  badam: ["tree_nut"],
  pista: ["tree_nut"],
  akhrot: ["tree_nut"],
  hazelnut: ["tree_nut"],
  pecan: ["tree_nut"],
  "dry fruit": ["tree_nut"],
  anda: ["egg"],
  ande: ["egg"],
  almond: ["tree_nut"],
  cashew: ["tree_nut"],
  walnut: ["tree_nut"],
  pistachio: ["tree_nut"],
  treenut: ["tree_nut"],
  "tree nut": ["tree_nut"],
  nut: ["peanut", "tree_nut"],
  "shell fish": ["shellfish"],
  prawn: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  jhinga: ["shellfish"],
  machli: ["fish"],
  machhli: ["fish"],
  seafood: ["shellfish", "fish"],
  "sea food": ["shellfish", "fish"],
};

const NO_ALLERGY = new Set(["", "none", "no", "nil", "n/a"]);

function lookup(term: string): Allergen[] | undefined {
  const tag = term.replace(/ /g, "_");
  const known = KNOWN_ALLERGENS.find((a) => a === term || a === tag);
  return known ? [known] : ALLERGEN_ALIASES[term];
}

/**
 * Maps what a person types to dataset tags. Anything we cannot map is returned
 * in `unverified` so that later checks can warn instead of silently ignoring it.
 */
export function normalizeAllergens(input: readonly string[]): {
  allergens: Allergen[];
  unverified: string[];
} {
  const allergens = new Set<Allergen>();
  const unverified = new Set<string>();

  for (const raw of input) {
    const term = raw.trim().toLowerCase().replace(/[-_\s]+/g, " ");
    if (NO_ALLERGY.has(term)) continue;
    const match =
      lookup(term) ??
      (term.endsWith("es") ? lookup(term.slice(0, -2)) : undefined) ??
      (term.endsWith("s") ? lookup(term.slice(0, -1)) : undefined);
    if (match) match.forEach((a) => allergens.add(a));
    else unverified.add(term);
  }

  return { allergens: [...allergens], unverified: [...unverified] };
}
