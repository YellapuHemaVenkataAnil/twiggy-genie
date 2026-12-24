import { useState, type FormEvent } from "react";
import { api } from "../api";
import type { Profile } from "../types";
import { ProfileFields, readProfileForm } from "./ProfileFields";

export function ProfilePage({ profile, onSaved }: { profile: Profile; onSaved: (p: Profile) => void }) {
  const [message, setMessage] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const changes = readProfileForm(new FormData(event.currentTarget));
    // An address left as it was must not follow the customer to a new city.
    if (changes.address === profile.address && changes.city !== profile.city) delete changes.address;
    try {
      onSaved(await api<Profile>("PATCH", "/profile", changes));
      setMessage("Saved");
    } catch (problem) {
      setMessage((problem as Error).message);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-4">
      <form onSubmit={save} className="card mx-auto max-w-lg space-y-3" key={JSON.stringify(profile)}>
        <h2 className="text-xl font-bold">Profile</h2>
        {profile.email && <p className="text-sm text-stone-500">{profile.email}</p>}
        <ProfileFields profile={profile} />
        <button className="btn">Save</button>
        {message && <p role="status" className="text-sm">{message}</p>}
      </form>
    </div>
  );
}
