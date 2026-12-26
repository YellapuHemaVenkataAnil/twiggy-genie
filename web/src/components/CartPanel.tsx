import { useState } from "react";
import { api } from "../api";
import type { Cart, Order, Preview } from "../types";
import { GroupPanel } from "./GroupPanel";
import { PreviewCard } from "./PreviewCard";

interface Props {
  cart?: Cart;
  onChange: () => void;
  onOrdered: (order: Order) => void;
}

export function CartPanel({ cart, onChange, onOrdered }: Props) {
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Undefined until the customer touches the time, so one set in chat is kept. */
  const [later, setLater] = useState<string>();

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
      onChange();
    }
  }

  const setQuantity = (dish_id: string, quantity: number) => {
    setPreview(undefined);
    run(() => api("PUT", "/cart/items", { dish_id, quantity }));
  };

  // The customer's own click on this preview is the approval, including any flags it lists.
  const answer = (message: string) => {
    if (!preview || !message.startsWith("Yes")) return setPreview(undefined);
    run(async () => {
      const flags = Object.fromEntries(preview.requires.map((flag) => [flag, true]));
      try {
        onOrdered(await api<Order>("POST", "/orders", { confirmation_id: preview.confirmation_id, ...flags }));
      } finally {
        setPreview(undefined);
      }
    });
  };

  return (
    <div className="space-y-3 p-4">
      <h2 className="font-bold">Your cart</h2>
      {!cart?.items.length ? (
        <p className="text-sm text-stone-500">Nothing here yet.</p>
      ) : (
        <>
          <p className="text-sm text-stone-600">{cart.restaurant_name} · about {cart.eta_minutes} min</p>
          <ul className="space-y-2">
            {cart.items.map((item) => (
              <li key={item.dish_id} className="card !p-3 text-sm">
                <div className="flex justify-between gap-2">
                  <span>{item.name}</span>
                  <span className="font-semibold">₹{item.price * item.quantity}</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <button className="btn-quiet" disabled={busy} aria-label={`One less ${item.name}`} onClick={() => setQuantity(item.dish_id, item.quantity - 1)}>−</button>
                  <span aria-label="Quantity">{item.quantity}</span>
                  <button className="btn-quiet" disabled={busy} aria-label={`One more ${item.name}`} onClick={() => setQuantity(item.dish_id, item.quantity + 1)}>+</button>
                  <button className="ml-auto text-xs text-red-700 underline" disabled={busy} onClick={() => setQuantity(item.dish_id, 0)}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
          <p className="flex justify-between text-lg font-bold">
            <span>Total</span>
            <span>₹{cart.total}</span>
          </p>
          {cart.max_total !== null && <p className="text-xs text-stone-500">Your limit for this order: ₹{cart.max_total}</p>}
          {cart.problems.map((p) => <p key={p.message} className="text-sm text-red-700">⛔ {p.message}</p>)}
          {!preview && cart.warnings.map((w) => <p key={w} className="text-sm text-amber-700">⚠ {w}</p>)}
          {preview ? (
            <PreviewCard preview={preview} onAnswer={answer} />
          ) : (
            <>
              <label className="block text-xs text-stone-600">
                Deliver at (Indian time). Empty means as soon as possible.
                <input
                  type="datetime-local"
                  className="field mt-1"
                  value={later ?? cart.deliver_at?.slice(0, 16) ?? ""}
                  onChange={(e) => setLater(e.target.value)}
                />
              </label>
              <button
                className="btn w-full"
                disabled={busy || cart.problems.length > 0}
                onClick={() =>
                  run(async () => {
                    const time = later === undefined ? {} : { deliver_at: later || "now" };
                    setPreview(await api<Preview>("POST", "/orders/preview", time));
                    setLater(undefined);
                  })
                }
              >
                Preview order
              </button>
              <button className="btn-quiet w-full" disabled={busy} onClick={() => run(() => api("DELETE", "/cart"))}>
                Empty cart
              </button>
            </>
          )}
        </>
      )}
      <GroupPanel hasItems={Boolean(cart?.items.length)} onChange={onChange} />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
