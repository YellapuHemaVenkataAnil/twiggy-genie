import { useEffect, useState } from "react";
import { api } from "../api";
import type { Order } from "../types";
import { OrderTracker } from "./OrderTracker";

export function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>();
  const [error, setError] = useState("");

  useEffect(() => {
    api<Order[]>("GET", "/orders").then(setOrders).catch((p) => setError(p.message));
  }, []);

  return (
    <div className="h-full overflow-y-auto p-4">
      <div className="mx-auto max-w-2xl space-y-3">
        <h2 className="text-xl font-bold">Your orders</h2>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {!orders && !error && <p className="animate-pulse text-sm">Loading…</p>}
        {orders?.length === 0 && <p className="text-sm text-stone-500">No orders yet.</p>}
        {orders?.slice(0, 10).map((order) => <OrderTracker key={order.order_id} orderId={order.order_id} />)}
      </div>
    </div>
  );
}
