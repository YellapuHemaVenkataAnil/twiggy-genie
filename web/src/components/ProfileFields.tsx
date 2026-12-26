import type { Profile } from "../types";

export const DIETS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish", "fish"];

export function readProfileForm(form: FormData) {
  const others = String(form.get("other") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const address = String(form.get("address") ?? "").trim();
  return {
    diet: form.get("diet"),
    city: form.get("city"),
    budget: Number(form.get("budget")),
    allergens: [...form.getAll("allergen").map(String), ...others],
    ...(address && { address }),
  };
}

export function ProfileFields({ profile }: { profile?: Profile }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-medium">
          Diet
          <select className="field mt-1" name="diet" defaultValue={profile?.diet ?? "veg"}>
            {Object.entries(DIETS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          City
          <select className="field mt-1" name="city" defaultValue={profile?.city ?? "Bengaluru"}>
            {CITIES.map((city) => <option key={city}>{city}</option>)}
          </select>
        </label>
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Allergies</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {ALLERGENS.map((a) => (
            <label key={a} className="flex items-center gap-1">
              <input type="checkbox" name="allergen" value={a} defaultChecked={profile?.allergens.includes(a)} />
              {a.replace("_", " ")}
            </label>
          ))}
        </div>
        <input
          className="field mt-2"
          name="other"
          placeholder="Other allergies, comma separated"
          aria-label="Other allergies"
          defaultValue={profile?.unverifiedAllergens.join(", ")}
        />
      </fieldset>
      <label className="block text-sm font-medium">
        Usual budget per order (₹)
        <input className="field mt-1" name="budget" type="number" min={1} required defaultValue={profile?.budget ?? 500} />
      </label>
      <label className="block text-sm font-medium">
        Delivery address
        <input className="field mt-1" name="address" minLength={3} placeholder="Flat, street, area" defaultValue={profile?.address} />
      </label>
    </>
  );
}
