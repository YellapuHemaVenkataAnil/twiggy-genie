import jwt from "jsonwebtoken";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importCatalog } from "../src/commerce/import.js";
import { Dish, Restaurant, User } from "../src/commerce/models.js";
import type { Config } from "../src/config.js";
import { createApp } from "../src/http/app.js";

const config: Config = {
  NODE_ENV: "test",
  PORT: 0,
  MONGODB_URI: "unused",
  JWT_SECRET: "test-secret-that-is-at-least-32-characters",
};

let db: MongoMemoryReplSet;
let api: ReturnType<typeof request>;

beforeAll(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(db.getUri());
  await User.init();
  await importCatalog();
  api = request(createApp(config));
});

afterAll(async () => {
  await mongoose.disconnect();
  await db.stop();
});

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe("dataset import", () => {
  it("loads every record, and rerunning changes nothing", async () => {
    await Dish.updateOne({ _id: "D0001" }, { available: false });
    expect(await importCatalog()).toEqual({ restaurants: 120, dishes: 3000 });
    expect((await Dish.findById("D0001"))?.available).toBe(false);
    expect(await Restaurant.countDocuments({ isOpen: false })).toBe(9);
    await Dish.updateOne({ _id: "D0001" }, { available: true });
  });
});

describe("POST /api/eval/token", () => {
  const body = { diet: "veg", allergens: ["peanuts"], city: "Bengaluru", budget: 500 };

  it("returns only a token, for a fresh user with that profile", async () => {
    const first = await api.post("/api/eval/token").send(body).expect(200);
    const second = await api.post("/api/eval/token").send(body).expect(200);
    expect(Object.keys(first.body)).toEqual(["token"]);

    const me = await api.get("/api/profile").set(bearer(first.body.token)).expect(200);
    expect(me.body).toMatchObject({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const other = await api.get("/api/profile").set(bearer(second.body.token)).expect(200);
    expect(other.body.id).not.toBe(me.body.id);
  });

  it.each(["jain", "eggetarian", "nonveg"])("accepts diet %s", async (diet) => {
    await api.post("/api/eval/token").send({ ...body, diet }).expect(200);
  });

  it.each([
    ["unknown diet", { ...body, diet: "vegan" }],
    ["unsupported city", { ...body, city: "Kolkata" }],
    ["negative budget", { ...body, budget: -1 }],
    ["allergens not a list", { ...body, allergens: "peanut" }],
    ["empty body", {}],
  ])("rejects %s", async (_name, bad) => {
    const res = await api.post("/api/eval/token").send(bad).expect(400);
    expect(res.body.error.code).toBe("INVALID_INPUT");
  });

  it("rejects malformed JSON without leaking details", async () => {
    const res = await api
      .post("/api/eval/token")
      .set("Content-Type", "application/json")
      .send("{oops")
      .expect(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});

describe("accounts", () => {
  const account = {
    email: "Asha@example.com",
    password: "correct horse battery",
    diet: "jain",
    allergens: ["gluten"],
    city: "Mumbai",
    budget: 600,
  };

  it("registers, logs in and never returns the password hash", async () => {
    const created = await api.post("/api/auth/register").send(account).expect(201);
    expect(JSON.stringify(created.body)).not.toContain("$2");
    const login = await api
      .post("/api/auth/login")
      .send({ email: "asha@example.com", password: account.password })
      .expect(200);
    expect(login.body.profile.id).toBe(created.body.profile.id);
  });

  it("refuses a duplicate email", async () => {
    const res = await api.post("/api/auth/register").send(account).expect(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const wrong = await api
      .post("/api/auth/login")
      .send({ email: account.email, password: "nope-nope-nope" })
      .expect(401);
    const unknown = await api
      .post("/api/auth/login")
      .send({ email: "nobody@example.com", password: "nope-nope-nope" })
      .expect(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("updates only the caller's profile and moves the location with the city", async () => {
    const mine = await api.post("/api/eval/token").send({ diet: "veg", city: "Pune" });
    const theirs = await api.post("/api/eval/token").send({ diet: "veg", city: "Pune" });

    const before = await api.get("/api/profile").set(bearer(mine.body.token));
    const after = await api
      .patch("/api/profile")
      .set(bearer(mine.body.token))
      .send({ city: "Delhi", allergens: ["milk"] })
      .expect(200);
    expect(after.body).toMatchObject({ city: "Delhi", allergens: ["dairy"] });
    expect(after.body.location).not.toEqual(before.body.location);

    const untouched = await api.get("/api/profile").set(bearer(theirs.body.token));
    expect(untouched.body.city).toBe("Pune");

    await api
      .patch("/api/profile")
      .set(bearer(mine.body.token))
      .send({ isEval: false })
      .expect(400);
  });

  it("rejects missing, forged, unsigned and expired tokens", async () => {
    const id = new mongoose.Types.ObjectId().toString();
    const bad = [
      undefined,
      "not-a-token",
      jwt.sign({ sub: id }, "some-other-secret-some-other-secret"),
      jwt.sign({ sub: id }, "", { algorithm: "none" }),
      jwt.sign({ sub: id, exp: 1 }, config.JWT_SECRET),
      jwt.sign({ sub: id }, config.JWT_SECRET), // valid signature, no such user
    ];
    for (const token of bad) {
      const req = api.get("/api/profile");
      await (token ? req.set(bearer(token)) : req).expect(401);
    }
  });
});
