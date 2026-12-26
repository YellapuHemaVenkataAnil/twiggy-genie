import type { Profile } from "../types";
import { DIETS } from "./ProfileFields";

/** What every search and order is checked against, always in sight. */
export function ProfileTags({ profile }: { profile: Profile }) {
  const allergies = [...profile.allergens, ...profile.unverifiedAllergens];
  const tag = "shrink-0 rounded-full px-2 py-0.5 font-medium";
  return (
    <ul className="flex gap-1.5 overflow-x-auto text-xs whitespace-nowrap" aria-label="Your profile">
      <li className={`${tag} bg-green-100 text-green-900`}>{DIETS[profile.diet as keyof typeof DIETS] ?? profile.diet}</li>
      {allergies.map((a) => (
        <li key={a} className={`${tag} bg-red-100 text-red-900`}>No {a.replace("_", " ")}</li>
      ))}
      <li className={`${tag} bg-stone-100 text-stone-700`}>{profile.city}</li>
      <li className={`${tag} bg-stone-100 text-stone-700`}>Budget ₹{profile.budget}</li>
    </ul>
  );
}
