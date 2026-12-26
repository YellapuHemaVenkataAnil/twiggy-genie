/** Typed output schema of every tool. Clients validate results against these. */
import { z } from "zod";
import { ORDER_STATUSES } from "../commerce/status.js";
import { DIETS } from "../commerce/vocabulary.js";

const status = z.enum(ORDER_STATUSES);

const orderLine = z.object({
  dish_id: z.string(),
  name: z.string(),
  price: z.number(),
  quantity: z.number(),
});

const cartLine = orderLine.extend({ line_total: z.number() });

const profile = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string()),
  city: z.string(),
  budget: z.number(),
  address: z.string(),
});

export const searchOutput = z.object({
  total_matches: z.number(),
  no_match_reason: z.string().optional().describe("Why nothing was found. Tell the customer this reason"),
  restaurants: z.array(
    z.object({
      restaurant_id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      price_band: z.number(),
      eta_minutes: z.number(),
      cheapest_price: z.number(),
      matching_dish_count: z.number(),
      dishes: z.array(
        z.object({
          dish_id: z.string(),
          name: z.string(),
          price: z.number(),
          veg_type: z.string(),
          spice_level: z.number(),
          rating: z.number(),
          eta_minutes: z.number(),
        }),
      ),
    }),
  ),
});

export const menuOutput = z.object({
  restaurant_id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  is_open: z.boolean(),
  delivers_to_you: z.boolean(),
  dishes: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      price: z.number(),
      veg_type: z.string(),
      jain_friendly: z.boolean(),
      spice_level: z.number(),
      allergens: z.array(z.string()),
      rating: z.number(),
      prep_minutes: z.number(),
      eta_minutes: z.number(),
      allowed: z.boolean(),
      blocked_reasons: z.array(z.string()),
    }),
  ),
});

export const cartOutput = z.object({
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  items: z.array(cartLine),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  max_total: z.number().nullable(),
  deliver_at: z.string().nullable(),
  warnings: z.array(z.string()),
  problems: z.array(z.object({ code: z.string(), message: z.string() })),
});

const usual = z.object({
  restaurant_name: z.string(),
  items: z.array(orderLine),
  total: z.number(),
  times_ordered: z.number(),
});

export const viewCartOutput = cartOutput.extend({
  profile,
  usual: usual.nullable().describe("The order this customer repeats most, if it can be ordered today"),
});

export const previewOutput = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  items: z.array(cartLine),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  deliver_at: z.string().nullable().describe("Scheduled time, or null for as soon as possible"),
  delivery_address: z.string(),
  warnings: z.array(z.string()),
  checks: z.array(z.string()).describe("Safety rules the server verified for this exact cart"),
  requires: z
    .array(z.string())
    .describe("Flags place_order needs, each only after the user approves it"),
});

export const orderOutput = z.object({
  order_id: z.string(),
  status,
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(orderLine),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  scheduled_for: z.string().nullable(),
  payment: z.object({
    status: z.enum(["UNPAID", "PAID", "REFUNDED"]).describe("UNPAID is paid on delivery"),
    method: z.string().nullable(),
    reference: z.string().nullable(),
  }),
  placed_at: z.string(),
  history: z.array(z.object({ status, at: z.string() })),
  can_cancel: z.boolean(),
});
