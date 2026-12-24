import { useState, type FormEvent } from "react";
import { api, token } from "../api";
import { ProfileFields, readProfileForm } from "./ProfileFields";
import { RecoveryCode } from "./RecoveryCode";

type Mode = "login" | "signup" | "forgot";

const ACTION: Record<Mode, string> = { login: "Log in", signup: "Create account", forgot: "Reset password" };

export function AuthPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");

  const go = (next: Mode) => {
    setMode(next);
    setError("");
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = form.get("email");
    const password = form.get("password");
    const [path, body] = {
      login: ["/auth/login", { email, password }],
      signup: ["/auth/register", mode === "signup" && { email, password, ...readProfileForm(form) }],
      forgot: ["/auth/recover", { email, password, recovery_code: form.get("recovery_code") }],
    }[mode] as [string, unknown];
    setBusy(true);
    setError("");
    try {
      const result = await api<{ token: string; recovery_code?: string }>("POST", path, body);
      token.set(result.token);
      if (result.recovery_code) setCode(result.recovery_code);
      else onSignedIn();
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
      {code ? (
        <RecoveryCode code={code} onDone={onSignedIn} />
      ) : (
        <>
          <form onSubmit={submit} className="card space-y-3" key={mode}>
            <label className="block text-sm font-medium">
              Email
              <input className="field mt-1" name="email" type="email" required autoComplete="email" />
            </label>
            {mode === "forgot" && (
              <label className="block text-sm font-medium">
                Recovery code
                <input className="field mt-1 font-mono" name="recovery_code" required autoComplete="off" />
              </label>
            )}
            <label className="block text-sm font-medium">
              {mode === "forgot" ? "New password" : "Password"}
              <input
                className="field mt-1"
                name="password"
                type="password"
                required
                minLength={mode === "login" ? undefined : 8}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
              />
            </label>
            {mode === "signup" && <ProfileFields />}
            {error && <p role="alert" className="text-sm whitespace-pre-line text-red-700">{error}</p>}
            <button className="btn w-full" disabled={busy}>
              {busy ? "Please wait…" : ACTION[mode]}
            </button>
          </form>
          <div className="mt-4 flex justify-between text-sm text-orange-700">
            <button className="underline" onClick={() => go(mode === "login" ? "signup" : "login")}>
              {mode === "login" ? "Create an account" : "Back to log in"}
            </button>
            {mode === "login" && (
              <button className="underline" onClick={() => go("forgot")}>
                Forgot password?
              </button>
            )}
          </div>
        </>
      )}
    </main>
  );
}
