import mongoose from "mongoose";
import { importCatalog } from "../commerce/import.js";
import { loadConfig } from "../config.js";

await mongoose.connect(loadConfig().MONGODB_URI);
try {
  console.log("Imported:", await importCatalog());
} finally {
  await mongoose.disconnect();
}
