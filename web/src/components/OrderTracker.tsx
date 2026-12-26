import { useEffect, useState } from "react";
import { api, stream } from "../api";
import { timeLabel } from "../time";
import type { Order } from "../types";
import { Payment } from "./Payment";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const label = (status: string) => status.replaceAll("_", " ").toLowerCase();

/** One order, updated by the server as it moves. */
export function OrderTracker({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    stream("GET", `/orders/${orderId}/events`, undefined, setOrder, abort.signal).catch((problem) => {
      if (!abort.signal.aborted) setError((problem as Error).message);
    });
    return () => abort.abort();
  }, [orderId]);

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!order) return <p className="card animate-pulse text-sm">Loading order…</p>;

  const cancelled = order.status === "CANCELLED";
  const reached = STEPS.indexOf(order.status);

  async function cancel() {
    try {
      setOrder(await api<Order>("POST", `/orders/${orderId}/cancel`));
    } catch (problem) {
      setError((problem as Error).message);
    }
  }

  return (
    <div className="card text-sm">
      <div className="flex justify-between gap-2 font-semibold">
        <span>{order.restaurant_name}</span>
        <span>₹{order.total}</span>
      </div>
      <p className="text-stone-600">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
      {order.scheduled_for && !cancelled && order.status !== "DELIVERED" && (
        <p className="mt-1 font-semibold text-orange-700">Scheduled for {timeLabel(order.scheduled_for)}</p>
      )}
      {cancelled ? (
        <p className="mt-2 font-semibold text-red-700">Cancelled</p>
      ) : (
        <ol className="mt-3 grid grid-cols-5 gap-1" aria-label="Order progress">
          {STEPS.map((step, i) => (
            <li key={step} aria-current={step === order.status ? "step" : undefined}>
              <div className={`h-1.5 rounded ${i <= reached ? "bg-green-600" : "bg-stone-200"}`} />
              <span className={`mt-1 block text-[11px] capitalize ${step === order.status ? "font-bold" : "text-stone-500"}`}>
                {label(step)}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-2 flex items-center justify-between text-stone-500">
        <span>
          {new Date(order.placed_at).toLocaleString()}
          {!order.scheduled_for && ` · estimate ${order.eta_minutes} min`}
        </span>
        {order.can_cancel && (
          <button className="btn-quiet" onClick={cancel}>Cancel order</button>
        )}
      </div>
      <Payment order={order} onPaid={setOrder} />
    </div>
  );
}
