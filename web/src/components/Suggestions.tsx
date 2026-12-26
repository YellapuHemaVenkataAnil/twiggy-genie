import { useEffect, useState } from "react";
import { api } from "../api";
import { foodIcon } from "../food";
import { DietMark } from "./SearchResults";

interface Idea {
  dish_id: string;
  dish: string;
  restaurant_name: string;
  price: number;
  veg_type: string;
  eta_minutes: number;
}

/** Ideas for this time of day and weather. All of them can be ordered by this customer now. */
export function Suggestions({ onPick }: { onPick: (message: string) => void }) {
  const [found, setFound] = useState<{ moment: string; ideas: Idea[] }>();
  useEffect(() => {
    api<typeof found>("GET", "/suggestions").then(setFound).catch(() => {});
    // eslint-disable-next-line
  }, []);
  if (!found?.ideas.length) return null;
  return (
    <div className="mt-6">
      <p className="text-sm font-medium text-stone-600">Good for {found.moment}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {found.ideas.map((idea) => (
          <button
            key={idea.dish_id}
            className="card !p-3 text-left text-sm hover:border-orange-400"
            onClick={() => onPick(`${idea.dish} from ${idea.restaurant_name}`)}
          >
            <span className="font-semibold">
              <span aria-hidden>{foodIcon(idea.dish)}</span> {idea.dish} <DietMark type={idea.veg_type} />
            </span>
            <span className="block text-xs text-stone-500">{idea.restaurant_name}</span>
            <span className="block text-xs text-stone-500">from ₹{idea.price} · {idea.eta_minutes} min</span>
          </button>
        ))}
      </div>
    </div>
  );
}
