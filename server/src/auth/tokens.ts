import type { Request, RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { User } from "../commerce/models.js";
import type { UserDoc } from "../commerce/users.js";
import { AppError } from "../errors.js";

export const SESSION_TTL = "7d";
/** Graders' tokens must outlast the period the app has to stay up (31 Jan). */
export const EVAL_TTL = "60d";

export function signToken(userId: string, secret: string, expiresIn: typeof SESSION_TTL | typeof EVAL_TTL) {
  return jwt.sign({}, secret, { algorithm: "HS256", subject: userId, expiresIn });
}

const unauthorized = () => new AppError(401, "UNAUTHORIZED", "Missing or invalid bearer token");

/** The only way a request gets a user identity. Used by REST and by /mcp. */
export async function authenticate(header: string | undefined, secret: string): Promise<UserDoc> {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) throw unauthorized();

  let subject: unknown;
  try {
    subject = (jwt.verify(token, secret, { algorithms: ["HS256"] }) as jwt.JwtPayload).sub;
  } catch {
    throw unauthorized();
  }
  if (typeof subject !== "string") throw unauthorized();

  const user = await User.findById(subject);
  if (!user) throw unauthorized();
  return user;
}

const users = new WeakMap<Request, UserDoc>();

export function requireAuth(secret: string): RequestHandler {
  return async (req, _res, next) => {
    users.set(req, await authenticate(req.headers.authorization, secret));
    next();
  };
}

export function currentUser(req: Request): UserDoc {
  const user = users.get(req);
  if (!user) throw unauthorized();
  return user;
}
