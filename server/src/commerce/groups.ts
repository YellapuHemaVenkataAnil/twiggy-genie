/**
 * Group orders: friends open a shared link and add dishes to the host's cart.
 * A link can only add dishes from one restaurant, and remove what it added. It
 * cannot see the host's details, preview or order. Every dish passes the host's
 * diet, allergy and spending rules, and a change voids any open preview.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError } from "../errors.js";
import { changeCartBy } from "./cart.js";
import { getMenu } from "./catalog.js";
import type { Rules } from "./delivery.js";
import { Cart, GroupOrder, Restaurant, User } from "./models.js";
import type { UserDoc } from "./users.js";

export const GROUP_TTL_MS = 2 * 60 * 60_000;
export const GROUP_LINES = 30;

export const groupItemInput = z.object({
  // Shown to the host, and never sent to a model.
  name: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .regex(/^[\p{L}\p{M}\p{N} .'-]+$/u, "Use letters and numbers only"),
  dish_id: z.string().max(20),
  quantity: z.number().int().min(1).max(10),
});

const closed = () => new AppError(409, "GROUP_CLOSED", "This group order is closed");
const live = () => ({ open: true, expiresAt: { $gt: new Date() } });

/** What the host sees. */
export async function hostGroup(user: UserDoc) {
  const group = await GroupOrder.findOne({ hostId: user._id, ...live() }).lean();
  return {
    group: group && {
      code: group._id,
      restaurant_name: group.restaurantName,
      expires_at: group.expiresAt.toISOString(),
      items: group.items.map((i) => ({ by: i.by, name: i.name, quantity: i.quantity })),
    },
  };
}

export async function startGroup(user: UserDoc) {
  const cart = await Cart.findOne({ userId: user._id }).lean();
  if (!cart?.restaurantId || cart.items.length === 0) {
    throw new AppError(422, "CART_EMPTY", "Add a dish first, so friends know which restaurant it is");
  }
  const current = await GroupOrder.findOne({ hostId: user._id, ...live() }).lean();
  if (current?.restaurantId === cart.restaurantId) return hostGroup(user);

  await closeGroup(user);
  const restaurant = await Restaurant.findById(cart.restaurantId).lean();
  try {
    await GroupOrder.create({
      _id: randomBytes(16).toString("base64url"),
      hostId: user._id,
      restaurantId: cart.restaurantId,
      restaurantName: restaurant!.name,
      expiresAt: new Date(Date.now() + GROUP_TTL_MS),
    });
  } catch (error) {
    // Two clicks at once: the other one made the link.
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  return hostGroup(user);
}

export async function closeGroup(user: UserDoc): Promise<void> {
  await GroupOrder.updateMany({ hostId: user._id, open: true }, { open: false });
}

async function find(code: string) {
  const group = /^[\w-]{22}$/.test(code) ? await GroupOrder.findById(code).lean() : null;
  const host = group && (await User.findById(group.hostId));
  if (!group || !host) throw new AppError(404, "GROUP_NOT_FOUND", "That link is not valid");
  return { group, host, isOpen: group.open && group.expiresAt.getTime() > Date.now() };
}

/** What anyone with the link sees. */
export async function viewGroup(code: string, rules: Rules) {
  const { group, host, isOpen } = await find(code);
  const cart = await Cart.findOne({ userId: host._id }).lean();
  const active = isOpen && cart?.restaurantId === group.restaurantId;
  const menu = active ? await getMenu(host, rules, group.restaurantId, cart?.constraints) : undefined;
  return {
    restaurant_name: group.restaurantName,
    open: active,
    expires_at: group.expiresAt.toISOString(),
    items: group.items.map((i) => ({ by: i.by, name: i.name, quantity: i.quantity })),
    menu: (menu?.is_open ? menu.dishes : [])
      .filter((d) => d.allowed)
      .map(({ dish_id, name, price, veg_type, spice_level, allergens }) => ({
        dish_id,
        name,
        price,
        veg_type,
        spice_level,
        allergens,
      })),
  };
}

// A friend is told that a dish cannot be added, not the host's allergies or limit.
const FOR_FRIENDS: Record<string, string> = {
  ALLERGEN_BLOCKED: "That dish does not suit this order",
  DIET_BLOCKED: "That dish does not suit this order",
  BUDGET_EXCEEDED: "That goes over the limit set for this order",
};

export async function addToGroup(code: string, rules: Rules, input: z.infer<typeof groupItemInput>) {
  const { group, host, isOpen } = await find(code);
  if (!isOpen) throw closed();
  const line = { id: randomUUID(), by: input.name, dishId: input.dish_id, name: "", quantity: input.quantity };
  try {
    const cart = await changeCartBy(host, rules, group.restaurantId, input.dish_id, input.quantity);
    line.name = cart.items.find((i) => i.dish_id === input.dish_id)!.name;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    throw new AppError(error.status, error.code, FOR_FRIENDS[error.code] ?? error.message);
  }
  const saved = await GroupOrder.updateOne(
    { _id: code, open: true, [`items.${GROUP_LINES - 1}`]: { $exists: false } },
    { $push: { items: line } },
  );
  if (saved.modifiedCount !== 1) {
    // Take it out again: ordered or full in the meantime.
    await changeCartBy(host, rules, group.restaurantId, input.dish_id, -input.quantity).catch(() => {});
    if ((await GroupOrder.exists({ _id: code, open: true })) !== null) {
      throw new AppError(409, "GROUP_FULL", "This group order has no room for more");
    }
    throw closed();
  }
  // Only the friend who added a line learns its id, so only they can remove it.
  return { item_id: line.id };
}

export async function removeFromGroup(code: string, rules: Rules, itemId: string): Promise<void> {
  const { group, host, isOpen } = await find(code);
  if (!isOpen) throw closed();
  const before = await GroupOrder.findOneAndUpdate(
    { _id: code, open: true, "items.id": itemId },
    { $pull: { items: { id: itemId } } },
    { returnDocument: "before" },
  ).lean();
  const line = before?.items.find((i) => i.id === itemId);
  if (!line) throw new AppError(404, "ITEM_NOT_FOUND", "That dish is no longer in the group order");
  await changeCartBy(host, rules, group.restaurantId, line.dishId, -line.quantity);
}
