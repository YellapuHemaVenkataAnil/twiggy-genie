import { useState, type FormEvent } from "react";
import { api } from "../api";
import type { Profile } from "../types";
import { ProfileFields, readProfileForm } from "./ProfileFields";
import { RecoveryCode } from "./RecoveryCode";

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
      {profile.email && <NewRecoveryCode />}
    </div>
  );
}

function NewRecoveryCode() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    setError("");
    try {
      setCode((await api<{ recovery_code: string }>("POST", "/profile/recovery-code", { password })).recovery_code);
    } catch (problem) {
      setError((problem as Error).message);
    }
  }

  return (
    <div className="mx-auto mt-4 max-w-lg">
      {code ? (
        <RecoveryCode code={code} onDone={() => setCode("")} />
      ) : (
        <form onSubmit={generate} className="card space-y-3">
          <h2 className="text-lg font-bold">Recovery code</h2>
          <p className="text-sm text-stone-600">
            Lost it, or never had one? Create a new one. Any earlier code stops working.
          </p>
          <label className="block text-sm font-medium">
            Current password
            <input className="field mt-1" name="password" type="password" required autoComplete="current-password" />
          </label>
          <button className="btn">Create new code</button>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </form>
      )}
    </div>
  );
}
