import { foodIcon } from "../food";
import type { ToolCall } from "../types";

/** Dishes from the last search, straight from the tool result. */
export function SearchResults({ calls, onAdd }: { calls: ToolCall[]; onAdd: (dishId: string) => void }) {
  const search = calls.findLast((c) => c.name === "search_restaurants" && c.ok);
  const restaurants: any[] = search?.data.restaurants?.slice(0, 3) ?? [];
  if (restaurants.length === 0) return null;
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {restaurants.map((r) => (
        <div key={r.restaurant_id} className="card w-60 shrink-0 !p-3 text-xs">
          <h4 className="text-sm font-semibold">{r.name}</h4>
          <p className="text-stone-500">{r.cuisine} · ★ {r.rating} · {r.eta_minutes} min</p>
          {r.dishes.slice(0, 2).map((d: any) => (
            <div key={d.dish_id} className="mt-2 flex items-center justify-between gap-2">
              <span>
                <DietMark type={d.veg_type} /> <span aria-hidden>{foodIcon(d.name)}</span> {d.name}
                <span className="block text-stone-500">₹{d.price} · spice {d.spice_level}/5</span>
              </span>
              <button className="btn-quiet !px-2 !py-1 !text-xs" onClick={() => onAdd(d.dish_id)}>Add</button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function DietMark({ type }: { type: string }) {
  const colour = type === "veg" ? "text-green-700" : type === "egg" ? "text-amber-600" : "text-red-700";
  return <span className={colour} title={type} aria-label={type}>●</span>;
}
