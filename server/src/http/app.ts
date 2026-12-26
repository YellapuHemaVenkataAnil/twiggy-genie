import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import mongoose from "mongoose";
import { z, ZodError } from "zod";
import { currentUser, EVAL_TTL, requireAuth, SESSION_TTL, signToken } from "../auth/tokens.js";
import { forgotInput, resetInput, resetPassword, sendResetCode } from "../commerce/password-reset.js";
import {
  createEvalUser,
  evalProfileInput,
  loginInput,
  profileUpdateInput,
  publicProfile,
  registerInput,
  registerUser,
  updateProfile,
  verifyLogin,
} from "../commerce/users.js";
import { cityWeather } from "../commerce/moment.js";
import { geminiModels, rulesFrom, type Config } from "../config.js";
import { AppError } from "../errors.js";
import { backupLlm, withBackup } from "../genie/backup-llm.js";
import { geminiLlm } from "../genie/llm.js";
import { brevoMailer, type Mailer } from "../mail.js";
import { mcpRoute } from "../mcp/route.js";
import { commerceRoutes } from "./commerce-routes.js";
import { genieRoutes, type GenieDeps } from "./genie-routes.js";

function genieDefaults(config: Config): GenieDeps {
  const gemini = config.GEMINI_API_KEY ? geminiLlm(config.GEMINI_API_KEY, geminiModels(config)) : undefined;
  const backup = config.BACKUP_LLM_KEY
    ? backupLlm({ url: config.BACKUP_LLM_URL, key: config.BACKUP_LLM_KEY, model: config.BACKUP_LLM_MODEL })
    : undefined;
  return {
    llm: gemini && backup ? withBackup(gemini, backup) : (gemini ?? backup),
    mcpUrl: () => `http://127.0.0.1:${config.PORT}/mcp`,
  };
}

const isLoopback = (ip = "") => ip === "::1" || ip.endsWith("127.0.0.1");

const perMinute = (limit: number, skipLoopback = false) =>
  rateLimit({
    // Genie calls /mcp over loopback for every customer, so those are not one client.
    skip: (req) => skipLoopback && isLoopback(req.ip),
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests, try again shortly" } },
  });

const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof AppError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
  } else if (error instanceof ZodError) {
    res.status(400).json({ error: { code: "INVALID_INPUT", message: z.prettifyError(error) } });
  } else if ((error as { type?: string }).type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "INVALID_JSON", message: "Body is not valid JSON" } });
  } else if ((error as { type?: string }).type === "entity.too.large") {
    res.status(413).json({ error: { code: "TOO_LARGE", message: "Body is too large" } });
  } else {
    console.error(error);
    res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong" } });
  }
};

const mailerFrom = ({ BREVO_API_KEY, MAIL_FROM }: Config): Mailer | undefined =>
  BREVO_API_KEY && MAIL_FROM ? brevoMailer(BREVO_API_KEY, MAIL_FROM) : undefined;

export function createApp(
  config: Config,
  genie: GenieDeps = genieDefaults(config),
  mailer: Mailer | undefined = mailerFrom(config),
) {
  const app = express();
  // Behind one hosting proxy in production, so rate limits see the real client IP.
  if (config.NODE_ENV === "production") app.set("trust proxy", 1);
  app.use(helmet());
  app.use(express.json({ limit: "32kb" }));

  const auth = requireAuth(config.JWT_SECRET);
  const session = (user: Parameters<typeof signToken>[0]) => signToken(user, config.JWT_SECRET, SESSION_TTL);

  app.get("/health", (_req, res) => {
    const up = mongoose.connection.readyState === mongoose.ConnectionStates.connected;
    res.status(up ? 200 : 503).json({ status: up ? "ok" : "degraded" });
  });

  // Required contract: the path, request fields and response shape are fixed by the brief.
  app.post("/api/eval/token", perMinute(60), async (req, res) => {
    const user = await createEvalUser(evalProfileInput.parse(req.body));
    res.json({ token: signToken(user, config.JWT_SECRET, EVAL_TTL) });
  });

  const credentialLimit = perMinute(10);

  app.post("/api/auth/register", credentialLimit, async (req, res) => {
    const user = await registerUser(registerInput.parse(req.body));
    res.status(201).json({ token: session(user), profile: publicProfile(user) });
  });

  app.post("/api/auth/login", credentialLimit, async (req, res) => {
    const user = await verifyLogin(loginInput.parse(req.body));
    res.json({ token: session(user), profile: publicProfile(user) });
  });

  app.post("/api/auth/forgot", credentialLimit, (req, res) => {
    const { email } = forgotInput.parse(req.body);
    if (!mailer) throw new AppError(503, "MAIL_NOT_CONFIGURED", "Password reset by email is not set up yet");
    // Answered at once and the same for every address, so it does not reveal who has an account.
    res.status(202).json({ sent: true });
    sendResetCode(email, config.JWT_SECRET, mailer).catch((error) =>
      console.error("Reset email failed:", (error as Error).message),
    );
  });

  app.post("/api/auth/reset", credentialLimit, async (req, res) => {
    const user = await resetPassword(resetInput.parse(req.body), config.JWT_SECRET);
    res.json({ token: session(user), profile: publicProfile(user) });
  });

  app.get("/api/profile", auth, (req, res) => {
    res.json(publicProfile(currentUser(req)));
  });

  app.patch("/api/profile", auth, async (req, res) => {
    const changes = profileUpdateInput.parse(req.body);
    res.json(publicProfile(await updateProfile(currentUser(req), changes)));
  });

  const rules = rulesFrom(config);
  const weather = config.WEATHER ? cityWeather() : undefined;
  app.use("/api", commerceRoutes(auth, rules, { weather, limits: { read: perMinute(240), write: perMinute(60) } }));
  app.all("/mcp", perMinute(600, true), mcpRoute(config.JWT_SECRET, rules));
  app.use("/api", genieRoutes(auth, perMinute(30), { weather, ...genie }));

  // The built web app, served from the same origin as the API and /mcp.
  const webDir = fileURLToPath(new URL("../../../web/dist/", import.meta.url));
  if (existsSync(webDir)) app.use(express.static(webDir));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "No such route" } });
  });
  app.use(handleError);
  return app;
}
