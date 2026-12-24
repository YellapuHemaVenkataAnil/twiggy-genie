import mongoose from "mongoose";
import { importCatalog } from "./commerce/import.js";
import { Dish, initModels } from "./commerce/models.js";
import { startSimulator } from "./commerce/simulator.js";
import { loadConfig, rulesFrom } from "./config.js";
import { Conversation, Message } from "./genie/models.js";
import { createApp } from "./http/app.js";

const config = loadConfig();
await mongoose.connect(config.MONGODB_URI);
await initModels();
await Promise.all([Conversation.init(), Message.init()]);

// A fresh deployment loads itself; an already seeded database is left alone.
if ((await Dish.estimatedDocumentCount()) === 0) {
  console.log("Empty catalogue, importing dataset:", await importCatalog());
}

startSimulator(rulesFrom(config));

createApp(config).listen(config.PORT, (error) => {
  if (error) throw error;
  console.log(`Twiggy listening on port ${config.PORT}`);
});
