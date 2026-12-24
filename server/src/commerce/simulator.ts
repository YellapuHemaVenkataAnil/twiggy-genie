/** Moves orders along the lifecycle. State lives in the database, so restarts lose nothing. */
import type { Rules } from "./delivery.js";
import { Order } from "./models.js";
import { NEXT_STATUS, type OrderStatus } from "./status.js";

/** Advances every due order by one step and returns how many moved. */
export async function advanceOrders(rules: Rules, now = new Date()): Promise<number> {
  const due = await Order.find({ nextTransitionAt: { $lte: now } }).limit(200).lean();
  let moved = 0;
  for (const order of due) {
    const next = NEXT_STATUS[order.status as OrderStatus];
    if (!next) continue;
    // Matching on the old status means a cancelled order is never revived.
    const result = await Order.updateOne(
      { _id: order._id, status: order.status },
      {
        $set: {
          status: next,
          nextTransitionAt: NEXT_STATUS[next]
            ? new Date(now.getTime() + rules.orderStepSeconds * 1000)
            : null,
        },
        $push: { history: { status: next, at: now } },
      },
    );
    moved += result.modifiedCount;
  }
  return moved;
}

export function startSimulator(rules: Rules): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await advanceOrders(rules);
    } catch (error) {
      console.error("Order simulator failed", error);
    } finally {
      running = false;
    }
  }, 2000);
  return () => clearInterval(timer);
}
