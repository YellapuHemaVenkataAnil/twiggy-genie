/** The only file that knows which model vendor is used. */
import { GoogleGenAI, type Content, type FunctionDeclaration, type Part } from "@google/genai";

export interface LlmRequest {
  system: string;
  contents: Content[];
  tools: FunctionDeclaration[];
  onText: (delta: string) => void;
}

export interface LlmReply {
  parts: Part[];
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface Llm {
  generate(request: LlmRequest): Promise<LlmReply>;
}

const TIMEOUT_MS = 20_000;

/** Remembers which models are out of quota, so a customer does not wait on them again. */
export function createCooldown(now: () => number = Date.now) {
  const until = new Map<string, number>();
  return {
    /** Usable models first. Resting ones stay at the end, as a last resort. */
    order(models: readonly string[]): string[] {
      const resting = (model: string) => (until.get(model) ?? 0) > now();
      return [...models.filter((m) => !resting(m)), ...models.filter(resting)];
    },
    /** Returns true when the failure was a quota limit. */
    failed(model: string, message: string): boolean {
      if (!/\b429\b|RESOURCE_EXHAUSTED/.test(message)) return false;
      // A daily quota will not come back soon; a per-minute one will.
      until.set(model, now() + (/PerDay/.test(message) ? 60 * 60_000 : 60_000));
      return true;
    },
  };
}

/** Tries each model in turn. Stops retrying once text has reached the user. */
export function geminiLlm(apiKey: string, models: string[]): Llm {
  const ai = new GoogleGenAI({ apiKey });
  const cooldown = createCooldown();

  return {
    async generate({ system, contents, tools, onText }) {
      let failure: unknown;
      // Two rounds, so a single overloaded moment does not fail the turn.
      const ordered = cooldown.order(models);
      for (const model of [...ordered, ...ordered]) {
        let streamed = false;
        try {
          const stream = await ai.models.generateContentStream({
            model,
            contents,
            config: {
              systemInstruction: system,
              // With no tools the model has to answer in words.
              ...(tools.length > 0 && { tools: [{ functionDeclarations: tools }] }),
              temperature: 0.2,
              abortSignal: AbortSignal.timeout(TIMEOUT_MS),
            },
          });

          const parts: Part[] = [];
          let inputTokens = 0;
          let outputTokens = 0;
          for await (const chunk of stream) {
            for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
              parts.push(part);
              if (part.text && !part.thought) {
                streamed = true;
                onText(part.text);
              }
            }
            const usage = chunk.usageMetadata;
            if (usage) {
              inputTokens = usage.promptTokenCount ?? inputTokens;
              outputTokens = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
            }
          }
          if (parts.length === 0) throw new Error(`${model} returned an empty reply`);
          return { parts, model, inputTokens, outputTokens };
        } catch (error) {
          failure = error;
          console.error(`Model ${model} failed:`, (error as Error).message.slice(0, 300));
          const outOfQuota = cooldown.failed(model, (error as Error).message);
          if (streamed) break;
          // A quota limit is per model, so the next one can be tried at once.
          if (!outOfQuota) await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
      throw failure;
    },
  };
}
