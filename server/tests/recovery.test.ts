import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { User } from "../src/commerce/models.js";
import { bearer, startTestApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
let api: (typeof app)["api"];

beforeAll(async () => {
  // Production trusts the hosting proxy's client address, which lets a test pose as many clients.
  app = await startTestApp(undefined, { NODE_ENV: "production" });
  api = app.api;
});

afterAll(() => app.stop());

// A fresh client address each time, so only the last test meets the rate limit.
let client = 0;
const post = (path: string) => api.post(path).set("X-Forwarded-For", `10.0.0.${++client}`);

const profile = { diet: "veg", city: "Bengaluru" };
const register = async (email: string) =>
  (await post("/api/auth/register").send({ ...profile, email, password: "first-password" }).expect(201)).body;
const login = (email: string, password: string) => post("/api/auth/login").send({ email, password });
const recover = (email: string, recovery_code: string, password = "second-password") =>
  post("/api/auth/recover").send({ email, recovery_code, password });

describe("password recovery", () => {
  it("resets the password once, replaces the code and ends earlier sessions", async () => {
    const account = await register("asha@example.com");
    expect(account.recovery_code).toMatch(/^([2-9A-HJ-NP-Z]{4}-){3}[2-9A-HJ-NP-Z]{4}$/);
    const stored = await User.findOne({ email: "asha@example.com" }).lean();
    expect(JSON.stringify(stored)).not.toContain(account.recovery_code.replaceAll("-", ""));

    const typed = ` ${account.recovery_code.toLowerCase().replaceAll("-", " ")} `;
    const reset = (await recover("Asha@Example.com", typed).expect(200)).body;
    expect(reset.recovery_code).not.toBe(account.recovery_code);

    await api.get("/api/profile").set(bearer(account.token)).expect(401);
    await api.get("/api/profile").set(bearer(reset.token)).expect(200);
    await login("asha@example.com", "first-password").expect(401);
    const session = (await login("asha@example.com", "second-password").expect(200)).body;
    await api.get("/api/profile").set(bearer(session.token)).expect(200);

    await recover("asha@example.com", account.recovery_code).expect(400);
  });

  it("answers a wrong code and an unknown email the same way", async () => {
    const account = await register("ravi@example.com");
    const wrongCode = await recover("ravi@example.com", "AAAA-AAAA-AAAA-AAAA").expect(400);
    const unknown = await recover("nobody@example.com", account.recovery_code).expect(400);
    expect(wrongCode.body).toEqual(unknown.body);
    await login("ravi@example.com", "first-password").expect(200);
  });

  it("applies the password rules on reset", async () => {
    const account = await register("mina@example.com");
    await recover("mina@example.com", account.recovery_code, "short").expect(400);
  });

  it("gives a new code only to someone who knows the password", async () => {
    const account = await register("kiran@example.com");
    const ask = (password: string) =>
      post("/api/profile/recovery-code").set(bearer(account.token)).send({ password });
    await ask("wrong-password").expect(403);
    const next = (await ask("first-password").expect(200)).body.recovery_code;
    await recover("kiran@example.com", account.recovery_code).expect(400);
    await recover("kiran@example.com", next).expect(200);
  });

  it("never lets the shared demo account be recovered", async () => {
    const demo = await register("demo@twiggy.example");
    expect(demo.recovery_code).toBeUndefined();
    await post("/api/profile/recovery-code")
      .set(bearer(demo.token))
      .send({ password: "first-password" })
      .expect(403);
    await recover("demo@twiggy.example", "AAAA-AAAA-AAAA-AAAA").expect(400);
  });

  it("rate limits guesses", async () => {
    const guess = () =>
      api.post("/api/auth/recover").send({ email: "x@example.com", recovery_code: "x", password: "long-enough" });
    let status = 0;
    for (let i = 0; i < 11; i++) status = (await guess()).status;
    expect(status).toBe(429);
  });
});
