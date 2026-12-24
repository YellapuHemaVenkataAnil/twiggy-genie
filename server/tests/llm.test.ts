import { expect, it } from "vitest";
import { createCooldown } from "../src/genie/llm.js";

it("rests a model that is out of quota, longer for a daily limit", () => {
  let time = 0;
  const cooldown = createCooldown(() => time);
  const models = ["a", "b", "c"];

  expect(cooldown.failed("a", '{"code":429,"quotaId":"RequestsPerDayPerModel"}')).toBe(true);
  expect(cooldown.failed("b", '{"code":429,"quotaId":"RequestsPerMinutePerModel"}')).toBe(true);
  expect(cooldown.failed("c", "503 UNAVAILABLE")).toBe(false);
  expect(cooldown.order(models)).toEqual(["c", "a", "b"]);

  time = 61_000;
  expect(cooldown.order(models)).toEqual(["b", "c", "a"]);
  time = 61 * 60_000;
  expect(cooldown.order(models)).toEqual(models);
});
