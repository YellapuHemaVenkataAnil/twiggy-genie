// Local MongoDB for development: no Docker or Atlas needed. Data persists in .data/.
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { MongoMemoryReplSet } from "mongodb-memory-server";

const dbPath = fileURLToPath(new URL("../../../.data/mongo", import.meta.url));
await mkdir(dbPath, { recursive: true });

// A replica set, because order placement uses transactions.
const replSet = await MongoMemoryReplSet.create({
  replSet: { name: "rs0", count: 1, storageEngine: "wiredTiger" },
  instanceOpts: [{ port: 27018, dbPath }],
});
console.log("MongoDB ready on 127.0.0.1:27018 (Ctrl+C to stop)");

process.once("SIGINT", async () => {
  await replSet.stop({ doCleanup: false });
  process.exit(0);
});
