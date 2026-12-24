import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { User } from "../src/commerce/models.js";
import { bearer, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
const inbox: { to: string; code: string }[] = [];

beforeAll(async () => {
  // Production trusts the hosting proxy's client address, which lets a test pose as many clients.
  app = await startTestApp(undefined, { NODE_ENV: "production" }, async (to, _subject, text) => {
    inbox.push({ to, code: text.match(/\d{6}/)![0] });
  });
});
afterAll(() => app.stop());
beforeEach(() => {
  inbox.length = 0;
});

// A fresh client address each time, so only the last test meets the rate limit.
let client = 0;
const post = (path: string) => app.api.post(path).set("X-Forwarded-For", `10.0.0.${++client}`);

const register = async (email: string) =>
  (await post("/api/auth/register").send({ diet: "veg", city: "Bengaluru", email, password: "first-password" }).expect(201))
    .body;
const login = (email: string, password: string) => post("/api/auth/login").send({ email, password });
const reset = (email: string, code: string) =>
  post("/api/auth/reset").send({ email, code, password: "second-password" });

/** The email is sent after the response, so wait briefly for it. */
async function forgot(email: string) {
  const before = inbox.length;
  const res = await post("/api/auth/forgot").send({ email }).expect(202);
  for (let i = 0; i < 40 && inbox.length === before; i++) await new Promise((r) => setTimeout(r, 25));
  return { body: res.body, mail: inbox[before] };
}
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");
/** Lets a test ask again without waiting a minute. */
const aMinuteLater = (email: string) => User.updateOne({ email }, { "reset.sentAt": new Date(0) });

describe("password reset by email", () => {
  it("sets a new password with the emailed code, once, and ends earlier sessions", async () => {
    const account = await register("asha@example.com");
    const { mail } = await forgot("Asha@Example.com");
    expect(mail!.to).toBe("asha@example.com");
    const stored = await User.findOne({ email: "asha@example.com" }).lean();
    expect(JSON.stringify(stored)).not.toContain(mail!.code);

    const session = (await reset("asha@example.com", mail!.code).expect(200)).body;
    await app.api.get("/api/profile").set(bearer(account.token)).expect(401);
    await app.api.get("/api/profile").set(bearer(session.token)).expect(200);
    await login("asha@example.com", "first-password").expect(401);
    await login("asha@example.com", "second-password").expect(200);
    await reset("asha@example.com", mail!.code).expect(400);
  });

  it("answers the same for an unknown address and sends nothing", async () => {
    await register("ravi@example.com");
    const known = await forgot("ravi@example.com");
    const unknown = await forgot("nobody@example.com");
    expect(unknown.body).toEqual(known.body);
    expect(unknown.mail).toBeUndefined();
  });

  it("locks a code after five wrong tries", async () => {
    await register("mina@example.com");
    const { mail } = await forgot("mina@example.com");
    for (let i = 0; i < 5; i++) await reset("mina@example.com", wrong(mail!.code)).expect(400);
    await reset("mina@example.com", mail!.code).expect(400);
    await login("mina@example.com", "first-password").expect(200);
  });

  it("refuses an expired code", async () => {
    await register("tara@example.com");
    const { mail } = await forgot("tara@example.com");
    await User.updateOne({ email: "tara@example.com" }, { "reset.expiresAt": new Date(Date.now() - 1) });
    await reset("tara@example.com", mail!.code).expect(400);
  });

  it("sends one code a minute and five a day", async () => {
    await register("kiran@example.com");
    expect((await forgot("kiran@example.com")).mail).toBeDefined();
    expect((await forgot("kiran@example.com")).mail).toBeUndefined();
    for (let i = 0; i < 4; i++) {
      await aMinuteLater("kiran@example.com");
      expect((await forgot("kiran@example.com")).mail).toBeDefined();
    }
    await aMinuteLater("kiran@example.com");
    expect((await forgot("kiran@example.com")).mail).toBeUndefined();
  });

  it("never resets the shared demo account", async () => {
    await register("demo@twiggy.example");
    expect((await forgot("demo@twiggy.example")).mail).toBeUndefined();
  });

  it("rate limits requests from one client", async () => {
    let status = 0;
    for (let i = 0; i < 11; i++) {
      status = (await app.api.post("/api/auth/reset").send({ email: "x@example.com", code: "1", password: "long-enough" }))
        .status;
    }
    expect(status).toBe(429);
  });
});
