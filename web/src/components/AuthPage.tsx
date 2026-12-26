import { useState, type FormEvent } from "react";
import { api, token } from "../api";
import { Logo } from "./Logo";
import { ProfileFields, readProfileForm } from "./ProfileFields";

// "forgot" asks for the email, "reset" for the code sent to it.
type Mode = "login" | "signup" | "forgot" | "reset";

const ACTION: Record<Mode, string> = { login: "Log in", signup: "Create account", forgot: "Email me a code", reset: "Set new password" };

// Every visitor gets their own customer, so nobody shares a cart.
const DEMO = { diet: "veg", allergens: ["peanuts"], city: "Bengaluru", budget: 500 };

const POINTS = [
  ["🛡️", "Safe for you", "Every dish is checked against your diet and allergies, by code and not only by the AI."],
  ["✋", "Nothing without your yes", "You see the dishes, total and address before any order is placed."],
  ["🎤", "Type or talk", "English or Hinglish: “300 ke andar kuch teekha mangwa do”."],
] as const;

export function AuthPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");

  const go = (next: Mode) => {
    setMode(next);
    setError("");
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get("password");
    const [path, body] = {
      login: ["/auth/login", { email, password }],
      signup: ["/auth/register", mode === "signup" && { email, password, ...readProfileForm(form) }],
      forgot: ["/auth/forgot", { email }],
      reset: ["/auth/reset", { email, password, code: form.get("code") }],
    }[mode] as [string, unknown];
    setBusy(true);
    setError("");
    try {
      const result = await api<{ token: string }>("POST", path, body);
      if (mode === "forgot") {
        go("reset");
      } else {
        token.set(result.token);
        onSignedIn();
      }
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function tryDemo() {
    setBusy(true);
    setError("");
    try {
      const demo = await api<{ token: string }>("POST", "/eval/token", DEMO);
      token.set(demo.token);
      onSignedIn();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-5xl content-center gap-8 p-4 md:grid-cols-2 md:items-center md:gap-12">
      <section>
        <h1 className="flex items-center gap-3 text-3xl font-bold"><Logo className="size-10" /> Twiggy Genie</h1>
        <p className="mt-2 text-lg text-stone-600">Order food by saying what you want.</p>
        <ul className="mt-5 space-y-3 text-sm">
          {POINTS.map(([icon, title, text]) => (
            <li key={title} className="flex gap-3">
              <span aria-hidden className="text-xl">{icon}</span>
              <span><b className="block">{title}</b><span className="text-stone-600">{text}</span></span>
            </li>
          ))}
        </ul>
        <button className="btn mt-6 w-full !py-3 md:w-auto" disabled={busy} onClick={tryDemo}>Try the demo, no sign-up</button>
        <p className="mt-2 text-xs text-stone-500">
          Opens a new test customer just for you: vegetarian, peanut allergy, Bengaluru, budget ₹500.
        </p>
      </section>
      <section>
      <form onSubmit={submit} className="card space-y-3" key={mode}>
        {mode === "reset" && (
          <p role="status" className="text-sm text-stone-600">
            If {email} has an account, a 6-digit code is on its way. It works for 10 minutes. Check spam too.
          </p>
        )}
        <label className="block text-sm font-medium">
          Email
          <input
            className="field mt-1"
            type="email"
            required
            autoComplete="email"
            value={email}
            readOnly={mode === "reset"}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {mode === "reset" && (
          <label className="block text-sm font-medium">
            Code from the email
            <input className="field mt-1 font-mono" name="code" required inputMode="numeric" autoComplete="one-time-code" />
          </label>
        )}
        {mode !== "forgot" && (
          <label className="block text-sm font-medium">
            {mode === "reset" ? "New password" : "Password"}
            <input
              className="field mt-1"
              name="password"
              type="password"
              required
              minLength={mode === "login" ? undefined : 8}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />
          </label>
        )}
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
      </section>
    </main>
  );
}
