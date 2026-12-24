import mongoose from "mongoose";
import { importCatalog } from "./commerce/import.js";
import { Dish, Restaurant, User } from "./commerce/models.js";
import { loadConfig } from "./config.js";
import { createApp } from "./http/app.js";

const config = loadConfig();
await mongoose.connect(config.MONGODB_URI);
await Promise.all([User.init(), Restaurant.init(), Dish.init()]);

// A fresh deployment loads itself; an already seeded database is left alone.
if ((await Dish.estimatedDocumentCount()) === 0) {
  console.log("Empty catalogue, importing dataset:", await importCatalog());
}

createApp(config).listen(config.PORT, (error) => {
  if (error) throw error;
  console.log(`Twiggy listening on port ${config.PORT}`);
});
