import { useCallback, useEffect, useState } from "react";
import { api } from "../api";

interface Group {
  code: string;
  restaurant_name: string;
  items: { by: string; name: string; quantity: number }[];
}

/** The host's side of a group order: make a link, share it, and see who added what. */
export function GroupPanel({ hasItems, onChange }: { hasItems: boolean; onChange: () => void }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    () => api<{ group: Group | null }>("GET", "/group").then((r) => setGroup(r.group)).catch(() => {}),
    [],
  );
  useEffect(() => {
    load();
  }, [load, hasItems]);
  // Friends' dishes appear while the link is open.
  useEffect(() => {
    if (!group) return;
    const timer = setInterval(() => {
      load();
      onChange();
    }, 5000);
    return () => clearInterval(timer);
  }, [group?.code, load, onChange]);

  const run = (method: string) =>
    api(method, "/group")
      .then(() => setError(""))
      .catch((problem) => setError(problem.message))
      .then(load);

  if (!group) {
    if (!hasItems) return null;
    return (
      <div>
        <button className="btn-quiet w-full" onClick={() => run("POST")}>👥 Order with friends</button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    );
  }

  const link = `${location.origin}/?group=${group.code}`;
  const copy = () =>
    navigator.clipboard.writeText(link).then(
      () => setCopied(true),
      () => setError("Copy the link from the box"),
    );
  return (
    <div className="card space-y-2 !p-3 text-sm">
      <h3 className="font-semibold">Group order · {group.restaurant_name}</h3>
      <p className="text-xs text-stone-500">Friends can add dishes that suit your profile. Only you can order.</p>
      <input className="field !text-xs" readOnly value={link} aria-label="Group link" onFocus={(e) => e.target.select()} />
      <div className="flex gap-2">
        <button className="btn flex-1" onClick={copy}>{copied ? "Copied" : "Copy link"}</button>
        <button className="btn-quiet" onClick={() => run("DELETE")}>Close link</button>
      </div>
      <ul className="space-y-1">
        {group.items.map((item, i) => (
          <li key={i}><b>{item.by}</b> added {item.quantity} × {item.name}</li>
        ))}
      </ul>
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  );
}
