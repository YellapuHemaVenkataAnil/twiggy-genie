import { useState, type FormEvent } from "react";
import { api, token } from "../api";
import { ProfileFields, readProfileForm } from "./ProfileFields";

export function AuthPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [signingUp, setSigningUp] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials = { email: form.get("email"), password: form.get("password") };
    setBusy(true);
    setError("");
    try {
      const result = await api<{ token: string }>(
        "POST",
        signingUp ? "/auth/register" : "/auth/login",
        signingUp ? { ...credentials, ...readProfileForm(form) } : credentials,
      );
      token.set(result.token);
      onSignedIn();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-4">
      <h1 className="text-3xl font-bold">🧞 Twiggy Genie</h1>
      <p className="mt-1 mb-6 text-stone-600">Order food by saying what you want.</p>
      <form onSubmit={submit} className="card space-y-3">
        <label className="block text-sm font-medium">
          Email
          <input className="field mt-1" name="email" type="email" required autoComplete="email" />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            className="field mt-1"
            name="password"
            type="password"
            required
            minLength={signingUp ? 8 : undefined}
            autoComplete={signingUp ? "new-password" : "current-password"}
          />
        </label>
        {signingUp && <ProfileFields />}
        {error && <p role="alert" className="text-sm whitespace-pre-line text-red-700">{error}</p>}
        <button className="btn w-full" disabled={busy}>
          {busy ? "Please wait…" : signingUp ? "Create account" : "Log in"}
        </button>
      </form>
      <button className="mt-4 text-sm text-orange-700 underline" onClick={() => setSigningUp(!signingUp)}>
        {signingUp ? "I already have an account" : "Create an account"}
      </button>
    </main>
  );
}
