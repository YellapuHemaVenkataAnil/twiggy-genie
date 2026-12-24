import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { importCatalog } from "../src/commerce/import.js";
import { initModels } from "../src/commerce/models.js";
import type { Config } from "../src/config.js";
import { createApp } from "../src/http/app.js";

export const config: Config = {
  NODE_ENV: "test",
  PORT: 0,
  MONGODB_URI: "unused",
  JWT_SECRET: "test-secret-that-is-at-least-32-characters",
  ENFORCE_OPEN_HOURS: false,
  ORDER_STEP_SECONDS: 20,
};

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** A real replica set with the dataset loaded, and the app on top of it. */
export async function startTestApp() {
  const db = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(db.getUri());
  await initModels();
  await importCatalog();
  const app = createApp(config);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    api: request(app),
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async stop() {
      server.closeAllConnections();
      server.close();
      await mongoose.disconnect();
      await db.stop();
    },
  };
}
