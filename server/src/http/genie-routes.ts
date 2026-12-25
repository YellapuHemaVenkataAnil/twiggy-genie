import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { currentUser } from "../auth/tokens.js";
import { AppError } from "../errors.js";
import { describeMoment, periodAt, type WeatherSource } from "../commerce/moment.js";
import { runTurn, type TurnEvent } from "../genie/agent.js";
import type { Llm } from "../genie/llm.js";
import { Conversation, Message } from "../genie/models.js";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
const chatInput = z.object({
  message: z.string().trim().min(1).max(1000),
  conversation_id: objectId.optional(),
});

export interface GenieDeps {
  llm?: Llm;
  mcpUrl: () => string;
  weather?: WeatherSource;
}

export function genieRoutes(auth: RequestHandler, limit: RequestHandler, deps: GenieDeps): Router {
  const router = Router();

  // Replies as Server-Sent Events: text as it is written, and every tool call.
  router.post("/chat", limit, auth, async (req, res) => {
    const { message, conversation_id } = chatInput.parse(req.body);
    const { llm } = deps;
    if (!llm) throw new AppError(503, "GENIE_UNAVAILABLE", "Genie is not configured on this server");

    const send = (event: TurnEvent | { type: string; [key: string]: unknown }) => {
      // The turn carries on if the browser leaves, so the record stays complete.
      if (res.destroyed) return;
      if (!res.headersSent) {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "X-Accel-Buffering": "no",
        });
      }
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      const user = currentUser(req);
      const result = await runTurn({
        user,
        moment: describeMoment(user.city, periodAt(new Date()), await deps.weather?.(user.city)),
        token: req.headers.authorization!.split(/\s+/)[1]!,
        mcpUrl: deps.mcpUrl(),
        llm,
        message,
        conversationId: conversation_id,
        emit: send,
      });
      send({
        type: "done",
        latency_ms: result.latencyMs,
        input_tokens: result.inputTokens,
        output_tokens: result.outputTokens,
        models: result.models,
      });
    } catch (error) {
      // Before the first event, the normal error handler can still set a status.
      if (!res.headersSent) throw error;
      console.error("Genie turn failed:", error);
      send({
        type: "error",
        message: error instanceof AppError ? error.message : "Genie could not finish. Please try again.",
      });
    }
    res.end();
  });

  router.get("/conversations", auth, async (req, res) => {
    const list = await Conversation.find({ userId: currentUser(req)._id }).sort({ updatedAt: -1 }).limit(30);
    res.json(list.map((c) => ({ conversation_id: c.id, title: c.title })));
  });

  router.get("/conversations/:id", auth, async (req, res) => {
    const id = objectId.safeParse(req.params.id);
    const userId = currentUser(req)._id;
    if (!id.success || !(await Conversation.exists({ _id: id.data, userId }))) {
      throw new AppError(404, "CONVERSATION_NOT_FOUND", "No such conversation");
    }
    const messages = await Message.find({ conversationId: id.data, userId }).sort({ createdAt: 1 }).limit(100);
    res.json(
      messages.map((m) => ({
        text: m.text,
        reply: m.reply,
        tool_calls: m.toolCalls,
        preview: m.preview,
      })),
    );
  });

  return router;
}
