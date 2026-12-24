/** Genie reaches the catalogue only through /mcp, as any outside assistant would. */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export interface ToolOutcome {
  ok: boolean;
  data: Record<string, any>;
}

export async function openTools(url: string, token: string) {
  const client = new Client({ name: "genie", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return {
    list: async () => (await client.listTools()).tools,
    async call(name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
      const result = await client.callTool({ name, arguments: args });
      if (!result.isError) return { ok: true, data: result.structuredContent as Record<string, any> };
      const text = (result.content as { text?: string }[])[0]?.text ?? "";
      try {
        return { ok: false, data: JSON.parse(text) };
      } catch {
        return { ok: false, data: { error: { code: "INVALID_INPUT", message: text } } };
      }
    },
    close: () => client.close(),
  };
}

export type Tools = Awaited<ReturnType<typeof openTools>>;
