import type { ToolCall } from "../types";

const STEP: Record<string, string> = {
  search_restaurants: "Search restaurants",
  get_menu: "Read the menu",
  add_to_cart: "Update the cart",
  view_cart: "Look at the cart",
  preview_order: "Prepare the preview",
  place_order: "Place the order",
  track_order: "Check the order",
  cancel_order: "Cancel the order",
};

function summary(call: ToolCall): string {
  if (call.ok === undefined) return "running…";
  if (!call.ok) return call.data?.error?.message ?? "failed";
  const data = call.data;
  switch (call.name) {
    case "search_restaurants":
      return `${data.total_matches} restaurants match`;
    case "get_menu":
      return `${data.dishes.length} dishes at ${data.name}`;
    case "add_to_cart":
    case "view_cart":
      return `cart total ₹${data.total}`;
    case "preview_order":
      return `preview ₹${data.total}`;
    default:
      return String(data.status ?? "done").toLowerCase();
  }
}

export function ToolTrace({ calls }: { calls: ToolCall[] }) {
  if (calls.length === 0) return null;
  return (
    <ul className="space-y-1" aria-label="Tool calls">
      {calls.map((call, i) => (
        <li key={call.id ?? i}>
          <details className="rounded-lg border border-stone-200 bg-stone-100 px-3 py-1.5 text-xs">
            <summary className="cursor-pointer">
              <span aria-hidden>{call.ok === undefined ? "⏳" : call.ok ? "✅" : "⛔"} </span>
              <span className="font-semibold">{STEP[call.name] ?? call.name}</span>
              <span className="text-stone-600"> · {summary(call)}</span>
              <code className="ml-2 text-[10px] text-stone-500">{call.name}</code>
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap">
              {JSON.stringify({ input: call.args, output: call.data }, null, 2)}
            </pre>
          </details>
        </li>
      ))}
    </ul>
  );
}
