import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Dish, Restaurant } from "./models.js";
import { CITIES } from "./vocabulary.js";

const DATASET_DIR = new URL("../../../twiggy_genie_v1/", import.meta.url);

const restaurantRow = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(CITIES),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishRow = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().nonnegative(),
  prep_minutes: z.number().int().nonnegative(),
  rating: z.number(),
});

/** Parses every row or throws, so no record is ever dropped silently. */
async function readRows<T>(file: string, row: z.ZodType<T>): Promise<T[]> {
  const path = fileURLToPath(new URL(file, DATASET_DIR));
  return z.array(row).parse(JSON.parse(await readFile(path, "utf8")));
}

/**
 * Loads the dataset. Safe to rerun: rows are upserted by their dataset id, and
 * `available` is only set on first insert so stock changes survive a reseed.
 */
export async function importCatalog(): Promise<{ restaurants: number; dishes: number }> {
  const restaurants = await readRows("restaurants.json", restaurantRow);
  const dishes = await readRows("dishes.json", dishRow);

  const restaurantIds = new Set(restaurants.map((r) => r.id));
  const orphan = dishes.find((d) => !restaurantIds.has(d.restaurant_id));
  if (orphan) throw new Error(`Dish ${orphan.id} refers to unknown restaurant`);

  await Restaurant.bulkWrite(
    restaurants.map((r) => ({
      updateOne: {
        filter: { _id: r.id },
        update: {
          $set: {
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            location: { lat: r.lat, lng: r.lng },
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          },
        },
        upsert: true,
      },
    })),
  );

  await Dish.bulkWrite(
    dishes.map((d) => ({
      updateOne: {
        filter: { _id: d.id },
        update: {
          $set: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
          $setOnInsert: { available: true },
        },
        upsert: true,
      },
    })),
  );

  const counts = {
    restaurants: await Restaurant.countDocuments(),
    dishes: await Dish.countDocuments(),
  };
  if (counts.restaurants !== restaurants.length || counts.dishes !== dishes.length) {
    throw new Error(
      `Count mismatch: database has ${counts.restaurants}/${counts.dishes}, ` +
        `dataset has ${restaurants.length}/${dishes.length}`,
    );
  }
  return counts;
}
