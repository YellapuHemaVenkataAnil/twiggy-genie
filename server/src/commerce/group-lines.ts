/** Keeps the record of what friends added in step with the cart the host changes. */
import type { Types } from "mongoose";
import { GroupOrder } from "./models.js";

export type Quantities = Map<string, number>;

export const quantitiesOf = (items: readonly { dishId: string; quantity: number }[]): Quantities =>
  new Map(items.map((i) => [i.dishId, i.quantity]));

/**
 * After the host lowers a dish, friends' newest portions go first and the host's
 * own go last. Otherwise a friend removing their dish later would take portions
 * that are no longer theirs. Each write is conditional, so a friend removing a
 * line at the same moment is not counted twice.
 */
export async function trimGroupLines(hostId: Types.ObjectId, before: Quantities, after: Quantities): Promise<void> {
  const lowered = [...before].filter(([dishId, quantity]) => quantity > (after.get(dishId) ?? 0));
  if (lowered.length === 0) return;
  const group = await GroupOrder.findOne({ hostId, open: true }).lean();
  if (!group) return;

  for (const [dishId, quantity] of lowered) {
    let drop = quantity - (after.get(dishId) ?? 0);
    for (const line of group.items.filter((i) => i.dishId === dishId).reverse()) {
      if (drop === 0) break;
      const take = Math.min(drop, line.quantity);
      const same = { _id: group._id, items: { $elemMatch: { id: line.id, quantity: line.quantity } } };
      const result = await GroupOrder.updateOne(
        same,
        take === line.quantity ? { $pull: { items: { id: line.id } } } : { $inc: { "items.$.quantity": -take } },
      );
      if (result.modifiedCount === 1) drop -= take;
    }
  }
}
