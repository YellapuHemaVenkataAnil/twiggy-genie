import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { foodIcon } from "../food";
import { Logo } from "./Logo";
import { DietMark } from "./SearchResults";

interface Dish {
  dish_id: string;
  name: string;
  price: number;
  veg_type: string;
  spice_level: number;
  allergens: string[];
}
interface Group {
  restaurant_name: string;
  open: boolean;
  items: { by: string; name: string; quantity: number }[];
  menu: Dish[];
}
interface Mine {
  id: string;
  label: string;
}

const saved = <T,>(key: string, otherwise: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") as T;
  } catch {
    return otherwise;
  }
};

/** What a friend sees after opening a group link. No account needed. */
export function GroupPage({ code }: { code: string }) {
  const path = `/groups/${encodeURIComponent(code)}`;
  const mineKey = `twiggy.group.${code}`;
  const [group, setGroup] = useState<Group>();
  const [name, setName] = useState(() => saved("twiggy.name", ""));
  const [mine, setMine] = useState<Mine[]>(() => saved(mineKey, []));
  const [message, setMessage] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api<Group>("GET", path)
        .then(setGroup)
        .catch((problem) => {
          if (problem instanceof ApiError && problem.status === 404) setMissing(true);
        }),
    [path],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const keep = (list: Mine[]) => {
    setMine(list);
    localStorage.setItem(mineKey, JSON.stringify(list));
  };

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    await work().catch((problem) => setMessage(problem.message));
    await load();
    setBusy(false);
  }

  const add = (dish: Dish) => {
    if (!name.trim()) return setMessage("Write your name first, so your friend knows who added it.");
    localStorage.setItem("twiggy.name", JSON.stringify(name.trim()));
    run(async () => {
      const { item_id } = await api<{ item_id: string }>("POST", `${path}/items`, {
        name: name.trim(),
        dish_id: dish.dish_id,
        quantity: 1,
      });
      keep([...mine, { id: item_id, label: dish.name }]);
      setMessage(`Added ${dish.name}.`);
    });
  };
  const remove = (item: Mine) =>
    run(async () => {
      await api("DELETE", `${path}/items/${item.id}`).catch((problem) => {
        // Already gone, so there is nothing left to remove here either.
        if (!(problem instanceof ApiError && problem.status === 404)) throw problem;
      });
      keep(mine.filter((m) => m.id !== item.id));
    });

  if (missing) return <p className="p-8 text-center">That group link is not valid.</p>;
  if (!group) return <p className="p-8 text-center text-stone-500">Loading…</p>;
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-4">
      <h1 className="flex items-center gap-2 text-xl font-bold"><Logo /> Group order from {group.restaurant_name}</h1>
      {!group.open ? (
        <p className="card">This group order is closed. Ask your friend for a new link if you still want something.</p>
      ) : (
        <>
          <p className="text-sm text-stone-600">
            Pick what you want. Your friend sees it at once and places the order. The menu shows only dishes that suit
            their order, so check the allergens listed for yourself.
          </p>
          <label className="block text-sm font-medium">
            Your name
            <input className="field mt-1" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
          </label>
        </>
      )}
      {message && <p role="status" className="rounded-lg bg-orange-50 p-2 text-sm">{message}</p>}
      {group.items.length > 0 && (
        <section className="card text-sm">
          <h2 className="font-semibold">Added so far</h2>
          <ul className="mt-1 space-y-1">
            {group.items.map((item, i) => (
              <li key={i}><b>{item.by}</b>: {item.quantity} × {item.name}</li>
            ))}
          </ul>
          {group.open && mine.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-stone-200 pt-2">
              {mine.map((item) => (
                <button key={item.id} className="btn-quiet !text-xs" disabled={busy} onClick={() => remove(item)}>
                  Remove my {item.label}
                </button>
              ))}
            </div>
          )}
        </section>
      )}
      {group.open && (
        <ul className="space-y-2">
          {group.menu.map((dish) => (
            <li key={dish.dish_id} className="card flex items-center justify-between gap-3 !p-3 text-sm">
              <span>
                <DietMark type={dish.veg_type} /> <span aria-hidden>{foodIcon(dish.name)}</span> {dish.name}
                <span className="block text-xs text-stone-500">
                  ₹{dish.price} · spice {dish.spice_level}/5 ·{" "}
                  {dish.allergens.length ? `contains ${dish.allergens.join(", ").replace(/_/g, " ")}` : "no listed allergens"}
                </span>
              </span>
              <button className="btn-quiet" disabled={busy} aria-label={`Add ${dish.name}`} onClick={() => add(dish)}>Add</button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
