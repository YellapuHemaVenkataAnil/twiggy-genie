import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Rules } from "./commerce/delivery.js";

const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ENFORCE_OPEN_HOURS: z.stringbool().default(false),
  ORDER_STEP_SECONDS: z.coerce.number().positive().default(20),
});

export type Config = z.infer<typeof schema>;

export function rulesFrom(config: Config): Rules {
  return {
    enforceOpenHours: config.ENFORCE_OPEN_HOURS,
    orderStepSeconds: config.ORDER_STEP_SECONDS,
  };
}

export function loadConfig(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n  ${problems.join("\n  ")}`);
  }
  return parsed.data;
}
