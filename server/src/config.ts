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
  // City weather from free services, for suggestions. Without it they use the time of day only.
  WEATHER: z.stringbool().default(true),
  // Without a key the API and MCP server still run; only Genie's chat is unavailable.
  GEMINI_API_KEY: z.string().optional(),
  // Email for password reset codes. Without both, "forgot password" is unavailable.
  BREVO_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
  // A second provider, used only when every Gemini model fails. Any OpenAI-style chat API.
  BACKUP_LLM_KEY: z.string().optional(),
  BACKUP_LLM_URL: z.url().default("https://api.groq.com/openai/v1"),
  BACKUP_LLM_MODEL: z.string().default("openai/gpt-oss-120b"),
  // Comma separated, tried in order. Each model has its own free quota.
  GEMINI_FALLBACK_MODEL: z.string().default("gemini-3.1-flash-lite,gemini-3-flash-preview"),
});

export type Config = z.infer<typeof schema>;

export function geminiModels(config: Config): string[] {
  return [config.GEMINI_MODEL, ...config.GEMINI_FALLBACK_MODEL.split(",")].map((m) => m.trim()).filter(Boolean);
}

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
