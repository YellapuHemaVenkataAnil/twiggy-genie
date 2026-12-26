import { useState } from "react";
import { api } from "../api";
import type { Order } from "../types";

/** Test-mode payment. It never asks for card or bank details, because none are needed. */
export function Payment({ order, onPaid }: { order: Order; onPaid: (order: Order) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { status, method, reference } = order.payment;

  if (status === "PAID") return <p className="mt-2 text-green-800">✓ Paid by {method === "UPI" ? "UPI" : "card"} (test) · {reference}</p>;
  if (status === "REFUNDED") return <p className="mt-2 text-stone-600">Refunded (test) · {reference}</p>;
  if (order.status === "CANCELLED") return null;
  if (order.status === "DELIVERED") return <p className="mt-2 text-stone-600">Paid in cash on delivery</p>;

  async function pay(by: "UPI" | "CARD") {
    setBusy(true);
    setError("");
    try {
      onPaid(await api<Order>("POST", `/orders/${order.order_id}/pay`, { method: by }));
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 border-t border-stone-200 pt-2">
      {open ? (
        <>
          <p className="text-xs text-stone-600">Test mode: no money moves, and no card or bank details are needed.</p>
          <div className="mt-2 flex gap-2">
            <button className="btn" disabled={busy} onClick={() => pay("UPI")}>Test UPI · ₹{order.total}</button>
            <button className="btn-quiet" disabled={busy} onClick={() => pay("CARD")}>Test card</button>
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between">
          <span className="text-stone-600">Cash on delivery</span>
          <button className="btn-quiet" onClick={() => setOpen(true)}>Pay online (test)</button>
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
    </div>
  );
}
