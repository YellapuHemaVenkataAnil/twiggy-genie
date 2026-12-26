/** Input schemas shared by the REST API and the MCP tools, so their names and limits match. */
import { z } from "zod";
import { DIETS } from "./vocabulary.js";

const excludeAllergens = z.array(z.string().max(40)).max(20);

const money = z.coerce.number().positive().max(1_000_000);
const spice = z.coerce.number().int().min(0).max(5);

export const searchShape = {
  city: z.string().max(40).optional().describe("Defaults to the user's city"),
  cuisine: z
    .string()
    .max(40)
    .optional()
    .describe(
      "One of: Biryani, Chinese, Desserts, Healthy, North Indian, Seafood, South Indian, Street Food. For sweets use Desserts",
    ),
  dish_query: z.string().max(80).optional().describe("Words that must appear in the dish name"),
  diet: z.enum(DIETS).optional().describe("Can only be stricter than the profile"),
  max_price: money.optional().describe("Highest price of one dish, in rupees"),
  min_spice: spice.optional(),
  max_spice: spice.optional(),
  min_rating: z.coerce.number().min(0).max(5).optional().describe("Restaurant rating"),
  max_eta_minutes: z.coerce.number().positive().max(600).optional(),
  exclude_allergens: excludeAllergens.optional().describe("Added to the profile's allergens"),
  sort_by: z.enum(["rating", "price", "eta"]).optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
};
export const searchInput = z.object(searchShape);

export const addToCartShape = {
  dish_id: z.string().max(20),
  quantity: z.number().int().min(0).max(50).describe("Sets the quantity; 0 removes the dish"),
  diet: z.enum(DIETS).optional().describe("Stricter diet stated by the user"),
  exclude_allergens: excludeAllergens.optional().describe("Allergies stated by the user"),
  max_total: money.optional().describe("Spending limit the user stated for this order"),
  replace_cart: z.boolean().optional().describe("Empty a cart from another restaurant first"),
};
export const addToCartInput = z.object(addToCartShape);

export const previewShape = {
  deliver_at: z
    .string()
    .max(40)
    .optional()
    .describe('Only for an order for later: Indian time like 2026-12-26T20:00, up to 7 days ahead. "now" removes it'),
};
export const previewInput = z.object(previewShape);

export const placeOrderShape = {
  confirmation_id: z.string().max(64).describe("From preview_order"),
  confirm_high_value: z.boolean().optional().describe("User approved a total above ₹2,000"),
  confirm_over_budget: z.boolean().optional().describe("User approved exceeding their budget"),
  confirm_unverified_allergens: z
    .boolean()
    .optional()
    .describe("User accepted that some allergies cannot be checked"),
};
export const placeOrderInput = z.object(placeOrderShape);
