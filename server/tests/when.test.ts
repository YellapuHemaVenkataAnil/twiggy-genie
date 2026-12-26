import { describe, expect, it } from "vitest";
import { backupLlm, toMessages, withBackup } from "../src/genie/backup-llm.js";
import { mentionsTime, readWhen } from "../src/genie/when.js";

const now = new Date("2026-12-26T15:00:00+05:30");
it.each([
  ["a dosa at 8 pm", "2026-12-26T20:00"],
  ["deliver it by 8:30pm please", "2026-12-26T20:30"],
  ["order for 21:15", "2026-12-26T21:15"],
  ["breakfast at 9 am", "2026-12-27T09:00"],
  ["tomorrow 1 pm", "2026-12-27T13:00"],
  ["kal raat 8 baje bhej do", "2026-12-27T20:00"],
  ["aaj shaam 7 baje", "2026-12-26T19:00"],
  ["today at 10 am", "2026-12-26T10:00"], // already past, so it will be refused
  ["12 am", "2026-12-27T00:00"],
  ["after 2 hours", "2026-12-26T17:00"],
  ["send it as soon as possible", "now"],
  ["something that arrives in 30 minutes", undefined],
  ["within 2 hours", undefined],
  ["8 baje", undefined],
  ["friday 8 pm", undefined],
  ["2 dosas under 300", undefined],
  ["make it two", undefined],
])("reads the time in %j", (text, when) => expect(readWhen(text, now)).toBe(when));

it("keeps the chosen day when only the hour changes", () => {
  const chosen = "2026-12-28T20:00+05:30";
  expect(readWhen("make it 9 pm", now, chosen)).toBe("2026-12-28T21:00");
  expect(readWhen("today 9 pm instead", now, chosen)).toBe("2026-12-26T21:00");
});

it("knows when a message is not about time", () => {
  expect(mentionsTime("friday 8 pm")).toBe(true);
  expect(mentionsTime("two dosas under 300")).toBe(false);
});

describe("backup model", () => {
  const request = {
    system: "Be Genie",
    contents: [
      { role: "user", parts: [{ text: "a dosa" }] },
      { role: "model", parts: [{ functionCall: { name: "search_restaurants", args: { dish_query: "dosa" } } }] },
      { role: "user", parts: [{ functionResponse: { name: "search_restaurants", response: { total_matches: 1 } } }] },
    ],
    tools: [{ name: "add_to_cart", description: "Add", parametersJsonSchema: { type: "object" } }],
    onText: () => {},
  };
  const answer = (message: object) =>
    (async () => Response.json({ choices: [{ message }], usage: { prompt_tokens: 7, completion_tokens: 3 } })) as unknown as typeof fetch;

  it("matches each tool result to its call", () => {
    const [, , call, result] = toMessages(request.system, request.contents) as any[];
    expect(call.tool_calls[0].function).toEqual({ name: "search_restaurants", arguments: '{"dish_query":"dosa"}' });
    expect(result).toEqual({ role: "tool", tool_call_id: call.tool_calls[0].id, content: '{"total_matches":1}' });
  });

  it("turns its tool calls into ones the agent understands", async () => {
    const llm = backupLlm(
      { url: "https://x/v1/", key: "k", model: "m" },
      answer({ content: null, tool_calls: [{ id: "a", type: "function", function: { name: "add_to_cart", arguments: '{"dish_id":"D1"}' } }] }),
    );
    const reply = await llm.generate(request);
    expect(reply.parts[0]!.functionCall).toMatchObject({ name: "add_to_cart", args: { dish_id: "D1" } });
    expect(reply).toMatchObject({ model: "m", inputTokens: 7, outputTokens: 3 });
  });

  it("steps in only when nothing has been shown yet", async () => {
    const backup = backupLlm({ url: "https://x", key: "k", model: "m" }, answer({ content: "Hello" }));
    const quota = { generate: async () => { throw new Error("429"); } };
    expect((await withBackup(quota, backup).generate(request)).model).toBe("m");
    const halfway = { generate: async (r: any) => { r.onText("I have"); throw new Error("503"); } };
    await expect(withBackup(halfway, backup).generate(request)).rejects.toThrow("503");
  });
});
