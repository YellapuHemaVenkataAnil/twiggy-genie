/**
 * Test-mode payments. No money moves and no card or bank details are accepted.
 * Paying happens after an order exists, so it cannot be used to get round the
 * confirmation. It is not an MCP tool: no assistant can pay for a customer.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError } from "../errors.js";
import { Order } from "./models.js";
import { publicOrder, trackOrder } from "./orders.js";
import type { UserDoc } from "./users.js";

export const payInput = z.strictObject({ method: z.enum(["UPI", "CARD"]) });

export async function payOrder(user: UserDoc, orderId: string, { method }: z.infer<typeof payInput>) {
  const order = await trackOrder(user, orderId); // 404 unless it is this customer's
  // One conditional write: a double click pays once, and a cancelled order never.
  const paid = await Order.findOneAndUpdate(
    {
      _id: orderId,
      userId: user._id,
      status: { $nin: ["CANCELLED", "DELIVERED"] },
      "payment.status": { $ne: "PAID" },
    },
    { payment: { status: "PAID", method, reference: `TEST-${randomUUID().slice(0, 8).toUpperCase()}` } },
    { returnDocument: "after" },
  );
  if (paid) return publicOrder(paid);
  const now = await trackOrder(user, order.order_id);
  if (now.payment.status === "PAID") return now;
  throw new AppError(409, "CANNOT_PAY", `An order that is ${now.status} cannot be paid online`);
}
