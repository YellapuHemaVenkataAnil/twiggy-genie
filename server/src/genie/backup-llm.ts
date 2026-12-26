/**
 * A second model provider, for when every Gemini model is out of quota. Any
 * service with an OpenAI-style chat endpoint works; the default is Groq.
 */
import type { Content, Part } from "@google/genai";
import type { Llm } from "./llm.js";

export interface BackupOptions {
  url: string;
  key: string;
  model: string;
}

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

const TIMEOUT_MS = 20_000;
// Gemini checks a signature on its own calls. This value, from its docs, marks a call made by another model.
const FOREIGN_CALL = "skip_thought_signature_validator";

export function toMessages(system: string, contents: Content[]): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: system }];
  let count = 0;
  let waiting: string[] = [];
  for (const { role, parts = [] } of contents) {
    const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
    if (role === "model") {
      const calls = parts.flatMap((p) => (p.functionCall ? [p.functionCall] : []));
      // Ids are made up here, since not every model gives one. Results come back in the same order.
      const tool_calls = calls.map((call): ToolCall => ({
        id: `call_${++count}`,
        type: "function",
        function: { name: call.name ?? "", arguments: JSON.stringify(call.args ?? {}) },
      }));
      waiting = tool_calls.map((c) => c.id);
      if (text || tool_calls.length > 0) {
        messages.push({ role: "assistant", content: text || null, ...(tool_calls.length > 0 && { tool_calls }) });
      }
      continue;
    }
    for (const { functionResponse } of parts) {
      const id = functionResponse && waiting.shift();
      if (id) messages.push({ role: "tool", tool_call_id: id, content: JSON.stringify(functionResponse.response ?? {}) });
    }
    if (text) messages.push({ role: "user", content: text });
  }
  return messages;
}

export function backupLlm({ url, key, model }: BackupOptions, fetcher: typeof fetch = fetch): Llm {
  return {
    async generate({ system, contents, tools, onText }) {
      const response = await fetcher(`${url.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: toMessages(system, contents),
          ...(tools.length > 0 && {
            tools: tools.map((t) => ({
              type: "function",
              function: { name: t.name, description: t.description, parameters: t.parametersJsonSchema },
            })),
          }),
        }),
      });
      if (!response.ok) throw new Error(`${model} answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
      const body = (await response.json()) as {
        choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const message = body.choices?.[0]?.message;
      const parts: Part[] = [];
      if (message?.content) parts.push({ text: message.content });
      for (const { id, function: fn } of message?.tool_calls ?? []) {
        const args = JSON.parse(fn.arguments || "{}") as Record<string, unknown>;
        parts.push({ functionCall: { id, name: fn.name, args }, thoughtSignature: FOREIGN_CALL });
      }
      if (parts.length === 0) throw new Error(`${model} returned an empty reply`);
      if (message?.content) onText(message.content);
      return {
        parts,
        model,
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
      };
    },
  };
}

/** Uses the backup only if the first provider failed before the customer saw any text. */
export function withBackup(first: Llm, backup: Llm): Llm {
  return {
    async generate(request) {
      let shown = false;
      try {
        return await first.generate({
          ...request,
          onText: (delta) => {
            shown = true;
            request.onText(delta);
          },
        });
      } catch (error) {
        if (shown) throw error;
        return backup.generate(request);
      }
    },
  };
}
