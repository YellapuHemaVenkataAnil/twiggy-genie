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

/** Tries each model in turn. Stops retrying once text has reached the user. */
export function geminiLlm(apiKey: string, models: string[]): Llm {
  const ai = new GoogleGenAI({ apiKey });

  return {
    async generate({ system, contents, tools, onText }) {
      let failure: unknown;
      // Two rounds, so a single overloaded moment does not fail the turn.
      for (const model of [...models, ...models]) {
        let streamed = false;
        try {
          const stream = await ai.models.generateContentStream({
            model,
            contents,
            config: {
              systemInstruction: system,
              tools: [{ functionDeclarations: tools }],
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
          if (streamed) break;
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
      throw failure;
    },
  };
}
