// The first match wins, so the more telling word comes first: "biryani" before "chicken".
const ICONS: [RegExp, string][] = [
  [/biryani|rice|khichdi/i, "🍚"],
  [/noodles/i, "🍜"],
  [/roll/i, "🌯"],
  [/salad|sprouts/i, "🥗"],
  [/jamun|rasmalai|custard|chikki/i, "🍮"],
  [/brownie/i, "🍫"],
  [/prawn|crab/i, "🦐"],
  [/fish/i, "🐟"],
  [/vada pav|dabeli/i, "🍔"],
  [/paratha|bhature|puri|pav/i, "🫓"],
  [/idli|upma/i, "🥣"],
  [/dosa/i, "🫓"],
  [/vada/i, "🧆"],
  [/thali/i, "🍱"],
  [/chicken|mutton|rogan/i, "🍗"],
  [/paneer|dal|manchurian|curry|masala/i, "🍛"],
];

/** The kind of dish. The menu has no photos, and a stock photo could show the wrong food. */
export const foodIcon = (dish: string) => ICONS.find(([words]) => words.test(dish))?.[1] ?? "🍽️";
