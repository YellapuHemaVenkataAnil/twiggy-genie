import { timeLabel } from "../time";
import type { Preview } from "../types";

interface Props {
  preview: Preview;
  /** Set only while this preview can still be answered. */
  onAnswer?: (message: string) => void;
}

export function PreviewCard({ preview, onAnswer }: Props) {
  return (
    <div className="card border-orange-300 text-sm">
      <h3 className="font-semibold">Order preview · {preview.restaurant_name}</h3>
      <ul className="mt-2 space-y-1">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="flex justify-between gap-3">
            <span>{item.quantity} × {item.name}</span>
            <span>₹{item.price * item.quantity}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex justify-between border-t border-stone-200 pt-2 text-base font-bold">
        <span>Total</span>
        <span>₹{preview.total}</span>
      </p>
      <p className="text-stone-600">
        {preview.deliver_at ? <b>{timeLabel(preview.deliver_at)}</b> : `About ${preview.eta_minutes} min`} to{" "}
        {preview.delivery_address}
      </p>
      {preview.checks && (
        <ul className="mt-2 text-xs text-green-800" aria-label="Checked by Twiggy">
          {preview.checks.map((check) => <li key={check}>✓ {check}</li>)}
        </ul>
      )}
      {preview.warnings.map((warning) => (
        <p key={warning} className="mt-1 text-amber-700">⚠ {warning}</p>
      ))}
      {onAnswer && (
        <div className="mt-3 flex gap-2">
          <button className="btn" onClick={() => onAnswer("Yes, place the order")}>Yes, place the order</button>
          <button className="btn-quiet" onClick={() => onAnswer("No, don't place it")}>Not now</button>
        </div>
      )}
    </div>
  );
}
