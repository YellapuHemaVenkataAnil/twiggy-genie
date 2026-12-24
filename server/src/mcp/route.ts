/** Streamable HTTP endpoint. Stateless: any instance can serve any request. */
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import type { RequestHandler } from "express";
import { authenticate } from "../auth/tokens.js";
import { availableDishNames } from "../commerce/catalog.js";
import type { Rules } from "../commerce/delivery.js";
import type { UserDoc } from "../commerce/users.js";
import { AppError } from "../errors.js";
import { buildMcpServer } from "./server.js";

export function mcpRoute(secret: string, rules: Rules): RequestHandler {
  const handler = toNodeHandler(
    createMcpHandler(
      async (ctx) => {
        const user = ctx.authInfo?.extra?.user as UserDoc | undefined;
        if (!user) throw new AppError(401, "UNAUTHORIZED", "Missing or invalid bearer token");
        return buildMcpServer(user, rules, await availableDishNames(user, rules));
      },
      { onerror: (error) => console.error("MCP:", error.message) },
    ),
  );

  return async (req, res) => {
    let user: UserDoc;
    try {
      user = await authenticate(req.headers.authorization, secret);
    } catch (error) {
      res.set("WWW-Authenticate", 'Bearer realm="twiggy"');
      throw error;
    }
    const auth: AuthInfo = { token: "", clientId: user.id as string, scopes: [], extra: { user } };
    await handler(Object.assign(req, { auth }), res, req.body);
  };
}
